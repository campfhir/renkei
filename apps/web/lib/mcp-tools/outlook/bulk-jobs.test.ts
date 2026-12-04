/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The bulk mail job pair's contracts: the submit tool takes EXACTLY one
 * selection mode, writes the row + queue message as an atomic-feeling pair
 * (an enqueue failure fails the row rather than leaving a zombie), and the
 * status tool's lookup is scoped by subject — a foreign job id reads as
 * nonexistent. Rows live in a memory data store.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
const enqueueMock = jest.fn();
jest.mock('@renkei/queue', () => ({
  webhookEventsQueue: () => ({ producer: { enqueue: enqueueMock } }),
}));
jest.mock('@renkei/connector-microsoft', () => ({
  ...jest.requireActual('@renkei/connector-microsoft/src/mail-flag'),
  BATCH_CHUNK_SIZE: 20,
}));

import {
  createMemoryDataStore,
  registerDataStore,
  resetDataStore,
  type NewMailBulkJob,
  type TableRows,
} from '@renkei/db';
import type { McpServer } from '@modelcontextprotocol/server';
import type { MCPToolContext } from '../common';
import type { GraphAuth } from '../graph/graph-auth';
import { ACT_META_KEY } from '@renkei/tool-outcomes';
import { bulkJobLabel, registerBulkJobTools } from './bulk-jobs';
import { authedFetch } from '@renkei/delegate-client';

type ToolResult = {
  content: { type: string; text?: string }[];
  isError?: boolean;
  _meta?: Record<string, unknown>;
};
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;

let store: ReturnType<typeof createMemoryDataStore>;
let inserted: NewMailBulkJob[] = [];

/** A memory store holding these job rows, recording what the tool created. */
async function withJobs(rows: NonNullable<TableRows['mail_bulk_jobs']> = []): Promise<void> {
  store = createMemoryDataStore();
  await store.seed({ mail_bulk_jobs: rows });
  inserted = [];
  registerDataStore({
    ...store,
    mailBulkJobs: {
      ...store.mailBulkJobs,
      create: (job) => {
        inserted.push(job);
        return store.mailBulkJobs.create(job);
      },
    },
  });
}

function stubAuth(): GraphAuth {
  return {
    resolve: async () => ({
      auth: authedFetch(async () => new Response('{}'), 'microsoft:acct-1'),
      upn: 'user@example.com',
      accountId: 'acct-1',
    }),
  } as unknown as GraphAuth;
}

function tools(): Map<string, ToolHandler> {
  const registered = new Map<string, ToolHandler>();
  const server = {
    registerTool: (name: string, _config: unknown, handler: ToolHandler) => {
      registered.set(name, handler);
    },
  } as unknown as McpServer;
  const context = {
    accountId: 'acct-1',
    subject: 'user-1',
    siteUrl: '',
    apiBaseUrl: '',
    maxJqlResults: 100,
  } as unknown as MCPToolContext;
  registerBulkJobTools(server, context, stubAuth());
  return registered;
}

const textOf = (result: ToolResult): string => result.content[0]?.text ?? '';

beforeEach(async () => {
  jest.clearAllMocks();
  await withJobs();
  enqueueMock.mockResolvedValue({ ok: true, val: undefined });
});

afterAll(() => {
  resetDataStore();
});

describe('outlook_start_bulk_mail_job', () => {
  it('rejects both-or-neither selection modes', async () => {
    const submit = tools().get('outlook_start_bulk_mail_job')!;
    const neither = await submit({ action: 'markRead' });
    expect(neither.isError).toBe(true);
    expect(textOf(neither)).toContain('exactly one');

    const both = await submit({
      action: 'markRead',
      messageIds: ['m1'],
      filters: { isRead: false },
    });
    expect(both.isError).toBe(true);
    expect(inserted).toHaveLength(0);
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it('writes the row and enqueues a bare jobId pointer with a per-mailbox ordering key', async () => {
    const submit = tools().get('outlook_start_bulk_mail_job')!;
    const result = await submit({ action: 'archive', messageIds: ['m1', 'm2'] });

    expect(result.isError).toBeUndefined();
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      subject: 'user-1',
      accountId: 'acct-1',
      action: 'archive',
      selection: { messageIds: ['m1', 'm2'] },
    });
    const jobId = String(inserted[0].id);
    expect((await store.mailBulkJobs.getOwned(jobId, 'user-1'))?.status).toBe('queued');
    expect(textOf(result)).toContain(jobId);
    expect(enqueueMock).toHaveBeenCalledWith({
      source: 'mailjobs',
      type: 'bulk-action',
      payload: { jobId },
      orderingKey: 'mailjob:acct-1',
    });
  });

  it('fails the row instead of leaving a zombie when the enqueue fails', async () => {
    enqueueMock.mockResolvedValue({ ok: false, err: { message: 'queue down' } });
    const submit = tools().get('outlook_start_bulk_mail_job')!;
    const result = await submit({ action: 'markRead', messageIds: ['m1'] });

    expect(result.isError).toBe(true);
    expect(inserted).toHaveLength(1);
    const job = await store.mailBulkJobs.getOwned(inserted[0].id, 'user-1');
    expect(job).toMatchObject({ status: 'failed', lastError: 'could not enqueue the job' });
  });

  it('tells the owner what was queued, not that mail was sent', async () => {
    // The notification feed reads this receipt. A job marks, flags, files
    // or archives — "sending" was the wording before, and it was wrong on
    // every one of the five actions.
    const submit = tools().get('outlook_start_bulk_mail_job')!;
    const archive = await submit({
      action: 'archive',
      filters: { folder: 'inbox', from: 'no-reply@example.com', isRead: true },
    });
    expect(archive._meta?.[ACT_META_KEY]).toEqual({
      label: 'Started archiving a batch of email',
    });

    const unread = await submit({ action: 'markRead', isRead: false, messageIds: ['m1'] });
    expect(unread._meta?.[ACT_META_KEY]).toEqual({
      label: 'Started marking a batch of email unread',
    });
  });

  it('words every action, without the selection in the sentence', () => {
    expect(bulkJobLabel('markRead', { isRead: true })).toBe(
      'Started marking a batch of email read'
    );
    expect(bulkJobLabel('flag', {})).toBe('Started flagging a batch of email');
    expect(bulkJobLabel('categorize', {})).toBe('Started categorising a batch of email');
    expect(bulkJobLabel('move', { destinationFolder: 'x' })).toBe(
      'Started filing a batch of email'
    );
    expect(bulkJobLabel('archive', {})).toBe('Started archiving a batch of email');
    for (const action of ['markRead', 'flag', 'categorize', 'move', 'archive']) {
      expect(bulkJobLabel(action, {})).not.toMatch(/send/i);
    }
  });

  it('validates per-action parameters before any I/O', async () => {
    const submit = tools().get('outlook_start_bulk_mail_job')!;
    const move = await submit({ action: 'move', messageIds: ['m1'] });
    expect(move.isError).toBe(true);
    expect(textOf(move)).toContain('destinationFolder');

    const categorize = await submit({ action: 'categorize', messageIds: ['m1'] });
    expect(categorize.isError).toBe(true);
    expect(inserted).toHaveLength(0);
  });

  it('keeps a flag job’s follow-up dates on the row for the worker', async () => {
    const submit = tools().get('outlook_start_bulk_mail_job')!;
    const result = await submit({
      action: 'flag',
      messageIds: ['m1', 'm2'],
      dueDate: '2026-12-10',
      timezone: 'America/Chicago',
      reminderAt: '2026-12-10T09:00:00-06:00',
    });

    expect(result.isError).toBeUndefined();
    expect(inserted[0].params).toEqual({
      flagStatus: 'flagged',
      dueDate: '2026-12-10',
      timezone: 'America/Chicago',
      reminderAt: '2026-12-10T09:00:00-06:00',
    });
  });

  it('refuses a flag job whose follow-up makes no sense, before anything is queued', async () => {
    const submit = tools().get('outlook_start_bulk_mail_job')!;
    const clearing = await submit({
      action: 'flag',
      flagStatus: 'notFlagged',
      dueDate: '2026-12-10',
      messageIds: ['m1'],
    });
    const backwards = await submit({
      action: 'flag',
      startDate: '2026-12-11',
      dueDate: '2026-12-10',
      messageIds: ['m1'],
    });

    expect(clearing.isError).toBe(true);
    expect(textOf(backwards)).toContain('cannot be after');
    expect(inserted).toHaveLength(0);
    expect(enqueueMock).not.toHaveBeenCalled();
  });
});

describe('outlook_get_bulk_mail_job', () => {
  const JOB_ID = '7a6a5d51-0000-4000-8000-000000000001';

  it('scopes the lookup by subject — a foreign job reads as nonexistent', async () => {
    await withJobs([
      {
        id: JOB_ID,
        subject: 'someone-else',
        account_id: 'acct-9',
        action: 'markRead',
        selection: { messageIds: ['m1'] },
        status: 'succeeded',
        total: 3,
        succeeded: 3,
      },
    ]);
    const status = tools().get('outlook_get_bulk_mail_job')!;
    const result = await status({ jobId: JOB_ID });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('No such job.');
  });

  it('renders progress, failures, and a poll hint while running', async () => {
    await withJobs([
      {
        id: JOB_ID,
        subject: 'user-1',
        account_id: 'acct-1',
        action: 'archive',
        selection: { messageIds: [] },
        status: 'running',
        total: 100,
        succeeded: 40,
        failed: 2,
        failures: [{ id: 'm7', error: 'gone' }],
        started_at: new Date(),
      },
    ]);
    const status = tools().get('outlook_get_bulk_mail_job')!;
    const result = await status({ jobId: JOB_ID });

    const text = textOf(result);
    expect(text).toContain('running');
    expect(text).toContain('40 succeeded, 2 failed of 100');
    expect(text).toContain('m7: gone');
    expect(text).toContain('Poll again');
  });
});
