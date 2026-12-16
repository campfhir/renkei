/**
 * why: best-effort, and never throws. The posture `webex/sent-ledger.ts`
 * states and `agent-run-failed.ts` repeats: the thing already happened.
 * An agent that filed a ticket has filed it whether or not we managed to
 * record that, so a failed write here is a WARN and the run carries on.
 * Notification is reach, never the record; the record is the run itself.
 *
 * invariant: preferences are applied at write time. A category somebody
 * switched off produces no row at all, rather than a row the reader
 * hides. So the table stays small, which is what makes a 14-day window
 * generous rather than a storage problem, and turning a category on is
 * not retroactive. The preferences page has to say so, or it reads as a
 * bug the first time somebody flips a switch and yesterday stays empty.
 *
 * why: preferences are read once per run, beside the org settings, rather
 * than per tool call. A foreach loop over forty issues should not be
 * forty cache lookups and, on a cold cache, forty queries.
 *
 * why: the row and the push are two different promises. The
 * `agent_notifications` row is what the poll-based UI (the toast pile,
 * the nav badge, the notifications page) reads, and it only updates while
 * a tab is open and running. `@renkei/notifications`' `sendPush` wakes a
 * device with nothing open, iOS chief among them, where a suspended tab
 * cannot poll at all. Both come from this one write, and the push is
 * fired without being awaited: a slow or unreachable push service must
 * never add its latency to a run's step.
 *
 * why: batches are one row per run, tallied. An act whose descriptor says
 * `coalesce: 'run'` (see `act-tally.ts`) is already a batch, and a loop
 * over thirteen senders starting thirteen of them is one piece of news,
 * not thirteen. The first call writes the row, sends the push and the
 * email/WebEx copy; every later call with the same headline in the same
 * run re-headlines that row with a count ("×13") and sends nothing. The
 * feed's `since` poll never re-fetches an updated row, which is the
 * point: nothing new arrives, the existing card is simply right the next
 * time it is read.
 */

import { randomUUID } from 'node:crypto';
import { agentAttrsFor, getDataStore } from '@renkei/db';
import { resolveAct } from '@renkei/tool-outcomes';
import {
  effectiveDelivery,
  getNotificationPrefs,
  wantsAct,
  type NotificationPrefs,
} from '@renkei/user-prefs';
import { loadKeyring } from '@renkei/crypto';
import { sendPush } from '@renkei/notifications';
import { logger } from './logger';
import type { McpClient, McpToolInfo } from './mcp-client';
import { createRunTally, talliedHeadline } from './act-tally';

/**
 * why: owner alerts by email and WebEx (approval and question cards, run
 * outcomes, individual acts) go through the run's own MCP tools rather
 * than a bespoke Graph/WebEx client, so org read-only mode, redaction and
 * scope-gated registration all apply for free. An unconnected or
 * under-scoped channel just isn't in `toolsByName`, so it degrades to a
 * note, never a failed run.
 */
export interface DelivererToolCallRecord {
  tool: string;
  argsPreview: string;
  resultPreview: string;
  isError: boolean;
  durationMs: number;
}

const PREVIEW_CHARS = 4_000;
function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [truncated]` : text;
}
function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content
    .flatMap((block) => (typeof block.text === 'string' ? [block.text] : []))
    .join('\n');
}

/**
 * invariant: a run's token is minted with exactly the tools its steps name
 * plus these (migration 096), so an owner notification can go out even
 * from a run whose steps never touch mail or WebEx.
 */
export const NOTIFIER_TOOLS = ['outlook_send_mail', 'webex_note_to_self'] as const;

export function notificationDeliverer(mcp: McpClient, toolsByName: Map<string, McpToolInfo>) {
  const toolCalls: DelivererToolCallRecord[] = [];
  const notes: string[] = [];
  const deliver = async (
    channel: string,
    tool: string,
    args: Record<string, unknown>
  ): Promise<void> => {
    if (!toolsByName.has(tool)) {
      notes.push(`${channel} skipped — the "${tool}" skill is not connected.`);
      return;
    }
    const startedAt = Date.now();
    let result: Awaited<ReturnType<McpClient['callTool']>>;
    try {
      result = await mcp.callTool(tool, args);
    } catch (error) {
      result = {
        content: [
          {
            type: 'text',
            text: `The tool could not be reached: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
        meta: {},
      };
    }
    toolCalls.push({
      tool,
      argsPreview: clip(JSON.stringify(args), PREVIEW_CHARS),
      resultPreview: clip(textOf(result), PREVIEW_CHARS),
      isError: result.isError,
      durationMs: Date.now() - startedAt,
    });
    if (result.isError) notes.push(`${channel} could not be delivered.`);
  };
  const deliverOwnerNotifications = async (input: {
    email: boolean;
    webex: boolean;
    heading: string;
    body: string;
    ownerEmail: string | undefined;
  }): Promise<void> => {
    if (input.email) {
      if (!input.ownerEmail) {
        notes.push('Email skipped — no email address is recorded for you.');
      } else {
        await deliver('Email', NOTIFIER_TOOLS[0], {
          to: [input.ownerEmail],
          subject: input.heading,
          body: input.body,
        });
      }
    }
    if (input.webex) {
      await deliver('WebEx note', NOTIFIER_TOOLS[1], {
        markdown: `**${input.heading}**\n\n${input.body}`,
      });
    }
  };
  return { toolCalls, notes, deliverOwnerNotifications };
}

export interface NotifierContext {
  /**
   * invariant: the run's owner, who reads the notification.
   */
  subject: string;
  agentId: string;
  agentName: string;
  runId: string;
  prefs: NotificationPrefs;
  /**
   * invariant: absent on the paths that build a notifier without an active
   * MCP session (a run that never got that far). Those never call
   * `.act()`, the only method that needs them, so absence there is inert
   * rather than a bug.
   */
  mcp?: McpClient;
  toolsByName?: Map<string, McpToolInfo>;
  ownerEmail: string | undefined;
}

export interface Notifier {
  /**
   * invariant: `kind` is the registration stamp.
   */
  act(
    tool: string,
    kind: 'read' | 'act' | null,
    meta: Record<string, unknown>,
    stepId: string | null
  ): Promise<void>;
  runStarted(): Promise<void>;
  runFinished(status: 'succeeded' | 'failed', error: string | null): Promise<void>;
}

/**
 * why: every caller of the exported `writeNotificationRow` has these
 * fields without necessarily having a full `NotifierContext` (prefs, an
 * MCP session). A card raised while pausing a run, for instance, has the
 * run's identity but no reason to carry those.
 */
type NotificationRowContext = Pick<NotifierContext, 'subject' | 'agentId' | 'agentName' | 'runId'>;

/**
 * invariant: the one place a failed write is swallowed, which is why the
 * notifier never throws. Resolves whether the row exists, which only the
 * tally cares about: a repeat must not try to re-headline a row that was
 * never written.
 */
async function write(
  context: NotificationRowContext,
  row: {
    kind: string;
    category?: string | null;
    connector?: string | null;
    tool?: string | null;
    entity?: string | null;
    headline: string;
    refId?: string | null;
    refUrl?: string | null;
    stepId?: string | null;
  },
  id: string = randomUUID()
): Promise<boolean> {
  try {
    await getDataStore().notifications.insert({
      id,
      subject: context.subject,
      kind: row.kind,
      category: row.category ?? null,
      connector: row.connector ?? null,
      tool: row.tool ?? null,
      entity: row.entity ?? null,
      headline: row.headline,
      refId: row.refId ?? null,
      refUrl: row.refUrl ?? null,
      agentId: context.agentId,
      agentName: context.agentName,
      runId: context.runId,
      stepId: row.stepId ?? null,
      meta: null,
    });
  } catch (error) {
    logger.warn(
      'run {runId} of agent "{agent}" of {owner}: the {kind} notification "{headline}" was not recorded; the owner will not see it in the app: {error}',
      {
        component: 'worker-agents/notifications',
        ...(await agentOf(context)),
        runId: context.runId,
        kind: row.kind,
        headline: row.headline,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return false;
  }

  // why: fire-and-forget, deliberately not awaited. A push service's own
  // latency must never add to a step's. The row above is the record; this
  // is only reach.
  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (keyResult.ok) {
    // why: a question or approval card is already rendered inline on the run's
    // own page, and the person parked there doesn't need a banner repeating
    // it. `quiet` tells the service worker to skip the OS banner only when
    // that exact page is the one in front. An act (a ticket filed, a mail
    // sent) is news regardless of what's on screen, so it stays unquiet.
    const quiet = row.kind === 'question' || row.kind === 'approval';
    // why: resolved here, where it can be awaited. The push's own log lines are
    // written from a callback with no async context of its own.
    const agent = await agentOf(context);
    void sendPush(
      context.subject,
      keyResult.val,
      {
        title: row.headline,
        body: context.agentName || 'A bot',
        tag: context.runId && row.tool ? `${context.runId}:${row.tool}` : id,
        refUrl: row.refUrl ?? null,
        notificationId: id,
        ...(quiet && row.refUrl ? { appPath: row.refUrl } : {}),
        ...(quiet ? { quiet: true } : {}),
      },
      { log: (message, meta) => logger.warn(message, { ...agent, ...meta }) }
    );
  }
  return true;
}

function agentOf(context: NotificationRowContext) {
  return agentAttrsFor({
    agentId: context.agentId,
    agentName: context.agentName,
    ownerSubject: context.subject,
  });
}

/**
 * why: an approval or question card is not optional in the app. The run is
 * parked behind it, so the app row (and the push it triggers) always
 * fires the moment the card is raised. `raiseApprovalCard` and
 * `raiseQuestionCard` in engine.ts call this directly; only their
 * email/WebEx copy is gated on a preference.
 */
export async function writeNotificationRow(
  context: NotificationRowContext,
  row: {
    kind: string;
    headline: string;
    refId?: string | null;
    refUrl?: string | null;
    stepId?: string | null;
  }
): Promise<void> {
  await write(context, row);
}

/**
 * why: the tally's second write sends no push and resets no read_at. A
 * person who already saw "×3" is not woken for "×4". Same swallow as
 * `write`; the act happened either way.
 */
async function retally(context: NotifierContext, id: string, headline: string): Promise<void> {
  try {
    await getDataStore().notifications.setHeadline(id, headline);
  } catch (error) {
    logger.warn(
      'run {runId} of agent "{agent}" of {owner}: a notification\'s tally was not updated to "{headline}"; it still shows the earlier count: {error}',
      {
        component: 'worker-agents/notifications',
        ...(await agentOf(context)),
        runId: context.runId,
        headline,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}

export function createNotifier(context: NotifierContext): Notifier {
  const tally = createRunTally();
  return {
    async act(tool, kind, meta, stepId) {
      const resolved = resolveAct(tool, kind, meta);
      // invariant: null means the tool only read. Nothing to tell anyone.
      if (!resolved) return;

      const wantsApp = wantsAct(context.prefs, resolved.connector, resolved.category, 'app');
      const wantsEmail = wantsAct(context.prefs, resolved.connector, resolved.category, 'email');
      const wantsWebex = wantsAct(context.prefs, resolved.connector, resolved.category, 'webex');
      if (!wantsApp && !wantsEmail && !wantsWebex) return;

      const row = {
        kind: 'act',
        category: resolved.category,
        connector: resolved.connector,
        tool,
        entity: resolved.entity,
        headline: resolved.headline,
        refId: resolved.id,
        refUrl: resolved.url,
        stepId,
      };

      if (resolved.coalesce === 'run') {
        // invariant: keyed by headline as well as tool. A sweep that marks read
        // and then archives is two different sentences, and gets two rows.
        // Claimed even when App is off, so the email/WebEx copy below is also
        // once per run: the tally is the rule, the row is one of its outlets.
        const outcome = await tally.record(`${tool}\n${resolved.headline}`, randomUUID(), {
          insert: (id) => (wantsApp ? write(context, row, id) : Promise.resolve(false)),
          update: (id, count) => retally(context, id, talliedHeadline(resolved.headline, count)),
        });
        if (!outcome.first) return;
      } else if (wantsApp) {
        await write(context, row);
      }

      if ((wantsEmail || wantsWebex) && context.mcp && context.toolsByName) {
        const { deliverOwnerNotifications } = notificationDeliverer(
          context.mcp,
          context.toolsByName
        );
        await deliverOwnerNotifications({
          email: wantsEmail,
          webex: wantsWebex,
          heading: resolved.headline,
          body: `“${context.agentName}” — ${resolved.headline}.`,
          ownerEmail: context.ownerEmail,
        });
      }
    },

    async runStarted() {
      const wanted = effectiveDelivery(context.prefs, context.agentId, 'runStarted');
      if (!wanted.app && !wanted.email && !wanted.webex) return;
      const headline = `“${context.agentName}” started`;
      if (wanted.app) {
        await write(context, { kind: 'run_started', headline });
      }
      if ((wanted.email || wanted.webex) && context.mcp && context.toolsByName) {
        const { deliverOwnerNotifications } = notificationDeliverer(
          context.mcp,
          context.toolsByName
        );
        await deliverOwnerNotifications({
          email: wanted.email,
          webex: wanted.webex,
          heading: headline,
          body: `“${context.agentName}” started.`,
          ownerEmail: context.ownerEmail,
        });
      }
    },

    async runFinished(status, error) {
      // why: a failure's email/WebEx go out through the interactive worker's own
      // run.failed handler (apps/worker/src/handlers/agent-run-failed.ts),
      // fired from the queue event finalize.ts emits. So only the App channel
      // is applied here for a failure, to avoid a duplicate mail/note. A
      // successful run has no such queue event, so this is the only place its
      // email/WebEx can go out.
      const key = status === 'failed' ? 'runFailed' : 'runFinished';
      const wanted = effectiveDelivery(context.prefs, context.agentId, key);
      const headline =
        status === 'failed'
          ? `“${context.agentName}” failed${error ? `: ${error}` : ''}`
          : `“${context.agentName}” finished`;
      if (wanted.app) {
        await write(context, {
          kind: status === 'failed' ? 'run_failed' : 'run_finished',
          headline,
        });
      }
      if (
        status === 'succeeded' &&
        (wanted.email || wanted.webex) &&
        context.mcp &&
        context.toolsByName
      ) {
        const { deliverOwnerNotifications } = notificationDeliverer(
          context.mcp,
          context.toolsByName
        );
        await deliverOwnerNotifications({
          email: wanted.email,
          webex: wanted.webex,
          heading: headline,
          body: `“${context.agentName}” finished successfully.`,
          ownerEmail: context.ownerEmail,
        });
      }
    },
  };
}

export async function notifierFor(context: Omit<NotifierContext, 'prefs'>): Promise<Notifier> {
  const prefs = await getNotificationPrefs(context.subject);
  return createNotifier({ ...context, prefs });
}
