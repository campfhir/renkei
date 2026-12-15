/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Async Outlook bulk mail actions: the submit/status pair that replaced the
 * synchronous outlook_bulk_* act tools. A 100-message archive under Graph
 * throttling can run for minutes — past any request budget and past every
 * MCP client's patience — so the submit tool writes ONE mail_bulk_jobs row,
 * enqueues a bare { jobId } pointer (Decision #17: the web app is a queue
 * producer only), and returns immediately; apps/worker executes; the status
 * tool reads the row back.
 *
 * The status lookup is scoped by tenant_id AND subject — a job id alone
 * never reads another user's mailbox activity. Registration stays I/O-free
 * (the tool catalog re-runs registration through a collector): the database
 * and queue are touched only inside handler bodies.
 */

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getDataStore } from '@renkei/db';
import { webhookEventsQueue } from '@renkei/queue';
import { BATCH_CHUNK_SIZE, followUpPatch } from '@renkei/connector-microsoft';
import { actMeta } from '@renkei/tool-outcomes';
import type { MCPToolContext } from '../common';
import { callerFields } from '../common';
import type { GraphAuth } from '../graph/graph-auth';
import { logger } from '@/lib/logger';
import { FOLLOW_UP_DATES_HINT, followUpFields } from './follow-up';

const MAX_JOB_MESSAGES = 1_000;
const DEFAULT_JOB_MESSAGES = 500;

function textResult(value: string) {
  return { content: [{ type: 'text' as const, text: value }] };
}

function errText(value: string) {
  return { content: [{ type: 'text' as const, text: value }], isError: true };
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && !!entry)
    : [];
}

/**
 * What the owner is told the job DID, by action — the receipt label that
 * replaces the descriptor's generic "Started a bulk mail job".
 *
 * One tool, five acts, and the difference matters to the person reading
 * the feed: "archiving" is the news, "started a job" is not. The selection
 * (a sender, a folder) stays OUT of the sentence on purpose — a sweep over
 * thirteen senders is thirteen identical sentences the feed folds into one
 * tallied row, and a sender-per-headline would defeat that fold while
 * putting a model-chosen argument in a headline. The run record keeps the
 * arguments for anyone who wants them.
 */
export function bulkJobLabel(action: string, params: Record<string, unknown>): string {
  switch (action) {
    case 'markRead':
      return params.isRead === false
        ? 'Started marking a batch of email unread'
        : 'Started marking a batch of email read';
    case 'flag':
      return 'Started flagging a batch of email';
    case 'categorize':
      return 'Started categorising a batch of email';
    case 'move':
      return 'Started filing a batch of email';
    case 'archive':
      return 'Started archiving a batch of email';
    default:
      return 'Started a bulk mail job';
  }
}

/** A flag job's stored params as followUpPatch takes them; the worker reads the same keys. */
function flagParams(params: Record<string, unknown>) {
  return {
    status: str(params.flagStatus) || 'flagged',
    startDate: str(params.startDate),
    dueDate: str(params.dueDate),
    timezone: str(params.timezone),
    reminderAt: str(params.reminderAt),
  };
}

/** A rough happy-path ETA; throttling can stretch it well past this. */
function etaSecondsFor(count: number, twoPass: boolean): number {
  const chunks = Math.ceil(count / BATCH_CHUNK_SIZE) * (twoPass ? 2 : 1);
  return Math.ceil(chunks * 1.5 + 5);
}

const filtersSchema = z
  .object({
    folder: z
      .string()
      .describe('Folder id or well-known name (inbox, archive, …); omit for the whole mailbox')
      .optional(),
    isRead: z.boolean().describe('Only read (true) or unread (false) messages').optional(),
    flagStatus: z
      .enum(['flagged', 'complete', 'notFlagged'])
      .describe('Only messages with this follow-up flag state')
      .optional(),
    categories: z
      .array(z.string().min(1))
      .describe('Only messages carrying ALL of these categories')
      .optional(),
    hasAttachments: z.boolean().describe('Only messages with (or without) attachments').optional(),
    from: z.string().describe('Exact sender address').optional(),
    fromDomain: z
      .string()
      .describe(
        'Sender domain, e.g. "example.com" (subdomains such as mail.example.com match too; ' +
          'matched while selecting, not by Exchange)'
      )
      .optional(),
    to: z
      .string()
      .describe('Exact address on the To line (matched while selecting, not by Exchange)')
      .optional(),
    cc: z
      .string()
      .describe('Exact address on the Cc line (matched while selecting, not by Exchange)')
      .optional(),
    subjectContains: z
      .string()
      .describe('Substring match on the subject (matched while selecting)')
      .optional(),
    receivedAfter: z
      .string()
      .describe('ISO-8601 — only messages received on/after this time')
      .optional(),
    receivedBefore: z
      .string()
      .describe('ISO-8601 — only messages received before this time')
      .optional(),
    order: z
      .enum(['newest', 'oldest'])
      .describe(
        'Which end to take messages from when more match than maxMessages: newest (default) ' +
          'or oldest first'
      )
      .optional(),
    maxMessages: z
      .number()
      .int()
      .min(1)
      .max(MAX_JOB_MESSAGES)
      .describe(`How many matching messages the job may touch (default ${DEFAULT_JOB_MESSAGES})`)
      .optional(),
  })
  .describe(
    'Select messages by search instead of ids — the same filters as ' +
      'outlook_bulk_search_messages; the job resolves them server-side'
  );

export function registerBulkJobTools(
  server: McpServer,
  context: MCPToolContext,
  auth: GraphAuth
): void {
  server.registerTool(
    'outlook_start_bulk_mail_job',
    {
      title: 'Outlook · Act — Start a bulk mail job',
      description:
        'Act on up to 1000 messages as one ASYNC job — mark read/unread, flag, categorize, ' +
        'move, or archive (mark read + move). Returns a jobId immediately; poll ' +
        'outlook_get_bulk_mail_job for progress. Select by explicit messageIds (e.g. from ' +
        'outlook_bulk_search_messages) OR by filters the job resolves server-side — pass ' +
        'exactly one. A flag job can give every message the same follow-up dates and ' +
        `reminder: ${FOLLOW_UP_DATES_HINT} A job already accepted runs to completion even ` +
        'if the org later flips read-only.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        action: z
          .enum(['markRead', 'flag', 'categorize', 'move', 'archive'])
          .describe('What to do to every selected message'),
        messageIds: z
          .array(z.string().min(1))
          .min(1)
          .max(MAX_JOB_MESSAGES)
          .describe('Explicit message ids — mutually exclusive with filters')
          .optional(),
        filters: filtersSchema.optional(),
        isRead: z
          .boolean()
          .describe('markRead: true to mark read (default), false to mark unread')
          .optional(),
        flagStatus: z
          .enum(['flagged', 'complete', 'notFlagged'])
          .describe('flag: the follow-up flag state to set (default "flagged")')
          .optional(),
        ...followUpFields,
        add: z.array(z.string().min(1)).describe('categorize: categories to add').optional(),
        remove: z.array(z.string().min(1)).describe('categorize: categories to remove').optional(),
        replace: z
          .array(z.string())
          .describe('categorize: replace the whole set ([] clears all)')
          .optional(),
        destinationFolder: z
          .string()
          .describe(
            'move: where to file them (required); archive: default "archive" — a folder id ' +
              'or well-known name'
          )
          .optional(),
        markRead: z
          .boolean()
          .describe('archive: also mark them read first (default true)')
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      if (!context.subject) return errText('No signed-in identity on this request.');

      const messageIds = strings(args.messageIds);
      const hasIds = messageIds.length > 0;
      const filters =
        typeof args.filters === 'object' && args.filters !== null ? args.filters : null;
      if (hasIds === Boolean(filters)) {
        return errText('Provide exactly one of messageIds or filters.');
      }

      const action = str(args.action);
      const params: Record<string, unknown> = {};
      if (action === 'markRead') {
        params.isRead = args.isRead !== false;
      } else if (action === 'flag') {
        params.flagStatus = str(args.flagStatus) || 'flagged';
        for (const key of ['startDate', 'dueDate', 'timezone', 'reminderAt']) {
          if (str(args[key])) params[key] = str(args[key]);
        }
        // Refused here, while the person is still looking, not on every
        // message once the job runs.
        const followUp = followUpPatch(flagParams(params));
        if (!followUp.ok) return errText(followUp.error);
      } else if (action === 'categorize') {
        const add = strings(args.add);
        const remove = strings(args.remove);
        const replace = Array.isArray(args.replace) ? strings(args.replace) : null;
        if (!replace && add.length === 0 && remove.length === 0) {
          return errText('categorize needs add, remove, or replace.');
        }
        if (replace) params.replace = replace;
        if (add.length > 0) params.add = add;
        if (remove.length > 0) params.remove = remove;
      } else if (action === 'move') {
        if (!str(args.destinationFolder)) return errText('move needs destinationFolder.');
        params.destinationFolder = str(args.destinationFolder);
      } else if (action === 'archive') {
        params.destinationFolder = str(args.destinationFolder) || 'archive';
        params.markRead = args.markRead !== false;
      }

      const jobs = getDataStore().mailBulkJobs;

      const jobId = randomUUID();
      const selection = hasIds
        ? { messageIds }
        : {
            filters,
            maxMessages: Math.min(
              typeof filters?.maxMessages === 'number' ? filters.maxMessages : DEFAULT_JOB_MESSAGES,
              MAX_JOB_MESSAGES
            ),
          };
      await jobs.create({
        id: jobId,
        subject: context.subject,
        accountId: access.accountId,
        action,
        params,
        selection,
      });

      const enqueued = await webhookEventsQueue().producer.enqueue({
        source: 'mailjobs',
        type: 'bulk-action',
        payload: { jobId },
        // Jobs for one mailbox stay serial; different mailboxes run freely.
        orderingKey: `mailjob:${access.accountId}`,
      });
      if (!enqueued.ok) {
        // Don't leave a zombie 'queued' row nothing will ever pick up.
        await jobs.markFailed(jobId, 'could not enqueue the job');
        return errText('The job could not be queued — try again.');
      }

      const count = hasIds
        ? messageIds.length
        : typeof selection.maxMessages === 'number'
          ? selection.maxMessages
          : DEFAULT_JOB_MESSAGES;
      logger.info('{caller} queued bulk mail job {jobId} to {action} up to {count} message(s)', {
        component: 'mcp/tool',
        ...callerFields(context),
        jobId,
        action,
        count,
      });
      const eta = etaSecondsFor(count, action === 'archive' || action === 'categorize');
      return {
        ...textResult(
          `Accepted bulk ${action} job ${jobId}` +
            (hasIds
              ? ` over ${messageIds.length} messages.`
              : ' (selection resolves when it runs).') +
            ` Rough ETA ~${eta}s — longer if Outlook throttles.` +
            ` Poll outlook_get_bulk_mail_job with this jobId for progress.`
        ),
        // No `id`: the job id is a uuid, and a headline reads "PROJ-1234",
        // never "345bb9ca-…". The label is the whole receipt.
        _meta: actMeta({ label: bulkJobLabel(action, params) }),
      };
    }
  );

  server.registerTool(
    'outlook_get_bulk_mail_job',
    {
      title: 'Outlook · Read — Check a bulk mail job',
      description:
        'Progress and outcome of a job started by outlook_start_bulk_mail_job: status, ' +
        'succeeded/failed counts, and per-message failures (up to 20).',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        jobId: z.string().uuid().describe('The id outlook_start_bulk_mail_job returned'),
      }),
    },
    async (args: Record<string, any>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      if (!context.subject) return errText('No signed-in identity on this request.');
      const jobId = str(args.jobId);
      if (!jobId) return errText('jobId is required');

      // The subject is the security boundary: a job id alone must never
      // read someone else's mailbox activity. A foreign id is
      // indistinguishable from a nonexistent one.
      const job = await getDataStore().mailBulkJobs.getOwned(jobId, context.subject);
      if (!job) return errText('No such job.');

      const startedAt = job.startedAt ? job.startedAt.getTime() : null;
      const endedAt = job.finishedAt ? job.finishedAt.getTime() : null;
      const elapsedS =
        startedAt !== null ? Math.round(((endedAt ?? Date.now()) - startedAt) / 1000) : null;
      const lines = [
        `Job ${job.id} (${job.action}): ${job.status}.`,
        job.total !== null
          ? `Progress: ${job.succeeded} succeeded, ${job.failed} failed of ${job.total}.`
          : 'Selection not yet resolved.',
        ...(elapsedS !== null
          ? [`${job.status === 'running' ? 'Running' : 'Ran'} ${elapsedS}s.`]
          : []),
        ...(job.lastError ? [`Error: ${job.lastError}`] : []),
      ];
      const failures = Array.isArray(job.failures) ? job.failures : [];
      if (failures.length > 0) {
        lines.push('Failed messages:');
        for (const failure of failures) {
          if (typeof failure === 'object' && failure !== null && !Array.isArray(failure)) {
            lines.push(`  • ${str(failure.id)}: ${str(failure.error) || 'unknown error'}`);
          }
        }
      }
      if (job.status === 'queued' || job.status === 'running') {
        lines.push('Poll again in ~5s.');
      }
      return textResult(lines.join('\n'));
    }
  );
}
