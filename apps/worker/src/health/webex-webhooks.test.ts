/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The sweep's contract, user-webhook edition: no stored public base URL
 * means no sweep (never register webhooks pointing somewhere wrong); each
 * opted-in grant is reconciled against its own per-user target with its
 * own per-grant secret; one grant's dead token doesn't stop the rest;
 * repairs are logged loudly, health is silent.
 */

jest.mock('@renkei/settings', () => ({ getPublicBaseUrl: jest.fn(), getOrgSettings: jest.fn() }));
jest.mock('../logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { ok } from '@campfhir/safe-functions/helpers';
import {
  createMemoryDataStore,
  registerDataStore,
  resetDataStore,
  toJson,
  type MemoryDataStore,
} from '@renkei/db';
import type { WebexWebhook, WebexWebhooksClient } from '@renkei/connector-webex';
import { sweepWebexWebhooks } from './webex-webhooks';
import { resetAwayReportsForTests } from './away';
import { logger } from '../logger';
import { authedFetch } from '@renkei/delegate-client';

/** A grant fetcher stand-in: the code under test only passes it through. */
const auth = authedFetch(async () => new Response(), 'webex:tenant-1:acct-1');

const { getPublicBaseUrl: mockGetPublicBaseUrl, getOrgSettings: mockGetOrgSettings } =
  jest.requireMock<{
    getPublicBaseUrl: jest.Mock;
    getOrgSettings: jest.Mock;
  }>('@renkei/settings');

interface GrantRow {
  provider_account_id: string;
  metadata: unknown;
  /** Whose grant it is; nobody's when left out. */
  subject?: string;
}

let store: MemoryDataStore;

/**
 * The opted-in grants, seeded into a memory store (plus one webex grant
 * that has not opted in, which the sweep must never touch). Returns the
 * accounts whose check time the sweep recorded, read back afterwards.
 */
function dbWithGrants(rows: GrantRow[]) {
  const seeded = [
    ...rows,
    { provider_account_id: 'acct-not-opted-in', metadata: { allSpacesSecret: 'nope' } },
  ];
  void store.seed({
    provider_grants: seeded.map((row) => ({
      provider: 'webex',
      provider_account_id: row.provider_account_id,
      client_id: 'client',
      display_name: row.provider_account_id,
      subject: 'subject' in row ? (row.subject ?? null) : null,
      encrypted_access_token: 'sealed-a',
      encrypted_refresh_token: 'sealed-r',
      expires_at: new Date('2030-01-01T00:00:00Z'),
      metadata: toJson(row.metadata),
    })),
  });
  const before = new Map(
    seeded.map((row) => [row.provider_account_id, checkedAtOf(row.metadata)] as const)
  );
  return {
    async recorded(): Promise<Array<{ provider_account_id: string }>> {
      const grants = await store.providerGrants.listWithMetadata('webex');
      return grants
        .filter((g) => checkedAtOf(g.metadata) !== before.get(g.accountId))
        .map((g) => ({ provider_account_id: g.accountId }));
    },
  };
}

function checkedAtOf(metadata: unknown): unknown {
  return typeof metadata === 'object' && metadata !== null
    ? Reflect.get(metadata, 'webhookHealthCheckedAt')
    : undefined;
}

function healthyHook(targetUrl: string, secret: string): WebexWebhook {
  return {
    id: 'hook-1',
    name: 'Renkei all spaces',
    targetUrl,
    resource: 'messages',
    event: 'created',
    secret,
    status: 'active',
    createdBy: null,
  } as unknown as WebexWebhook;
}

function stubClient(hooks: WebexWebhook[]) {
  const created: Array<Record<string, unknown>> = [];
  const client: WebexWebhooksClient = {
    listWebhooks: async () => ok(hooks),
    createWebhook: async (registration) => {
      created.push({ ...registration });
      return ok(healthyHook(String(registration.targetUrl), String(registration.secret)));
    },
    deleteWebhook: async () => ok(),
  };
  return { client, created };
}

beforeEach(() => {
  jest.clearAllMocks();
  store = createMemoryDataStore();
  registerDataStore(store);
  mockGetOrgSettings.mockResolvedValue({ ok: true, val: { webexWebhookHealthMinutes: 60 } });
});

afterEach(() => {
  resetDataStore();
});

describe('sweepWebexWebhooks', () => {
  const grant: GrantRow = {
    provider_account_id: 'acct-1',
    metadata: { allSpaces: true, allSpacesSecret: 'secret-1' },
  };
  const TARGET = 'https://renkei.example.com/api/webhooks/webex/user/acct-1';

  it('skips entirely with no public base URL — never a wrong-target registration', async () => {
    mockGetPublicBaseUrl.mockReturnValue(null);
    const resolveAccess = jest.fn();
    await sweepWebexWebhooks({ resolveAccess });
    expect(resolveAccess).not.toHaveBeenCalled();
  });

  it('reconciles an opted-in grant against its own per-user target', async () => {
    mockGetPublicBaseUrl.mockReturnValue('https://renkei.example.com');
    dbWithGrants([grant]);
    const { client, created } = stubClient([]);

    await sweepWebexWebhooks({
      makeClient: () => client,
      resolveAccess: async () => ({ auth, subject: 'subj-1', personEmail: null }),
    });

    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ targetUrl: TARGET, secret: 'secret-1' });
    // A repair is loud: events were being lost until now.
    expect(logger.warn).toHaveBeenCalled();
  });

  it('is silent when the registration is already healthy', async () => {
    mockGetPublicBaseUrl.mockReturnValue('https://renkei.example.com');
    dbWithGrants([grant]);
    const { client, created } = stubClient([healthyHook(TARGET, 'secret-1')]);

    await sweepWebexWebhooks({
      makeClient: () => client,
      resolveAccess: async () => ({ auth, subject: 'subj-1', personEmail: null }),
    });

    expect(created).toHaveLength(0);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('skips a grant whose token cannot be resolved without stopping the rest', async () => {
    mockGetPublicBaseUrl.mockReturnValue('https://renkei.example.com');
    dbWithGrants([{ ...grant, provider_account_id: 'acct-dead' }, grant]);
    const { client, created } = stubClient([]);

    await sweepWebexWebhooks({
      makeClient: () => client,
      resolveAccess: async (accountId) =>
        accountId === 'acct-dead' ? null : { auth, subject: 'subj-1', personEmail: null },
    });

    // The dead grant registered nothing; the live one still got repaired.
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ targetUrl: TARGET });
  });

  it('leaves alone a person who has not used Renkei for a week: their grant is not asked for, and nothing is logged about them but one line', async () => {
    mockGetPublicBaseUrl.mockReturnValue('https://renkei.example.com');
    resetAwayReportsForTests();
    const now = new Date('2026-12-01T12:00:00Z');
    await store.sessions.create({
      id: 'old-session',
      subject: 'subj-away',
      roles: [],
      expiresAt: new Date('2026-12-20T00:00:00Z'),
    });
    await store.sessions.touch('old-session', new Date('2026-11-20T12:00:00Z'));
    dbWithGrants([{ ...grant, provider_account_id: 'acct-away', subject: 'subj-away' }, grant]);
    const { client, created } = stubClient([]);
    const asked: string[] = [];

    await sweepWebexWebhooks({
      makeClient: () => client,
      now: () => now,
      resolveAccess: async (accountId) => {
        asked.push(accountId);
        return accountId === 'acct-away' ? null : { auth, subject: 'subj-1', personEmail: null };
      },
    });

    expect(asked).toEqual(['acct-1']);
    expect(created).toHaveLength(1);
    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('grant is unusable'),
      expect.anything()
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('have not used Renkei for 7 days'),
      expect.objectContaining({ count: 1, subjects: 'subj-away' })
    );
  });

  it('skips a grant checked more recently than the org due-time — no API call, no rewrite', async () => {
    mockGetPublicBaseUrl.mockReturnValue('https://renkei.example.com');
    mockGetOrgSettings.mockResolvedValue({ ok: true, val: { webexWebhookHealthMinutes: 60 } });
    const now = new Date('2026-01-01T01:00:00.000Z');
    const checkedRecently: GrantRow = {
      ...grant,
      metadata: {
        ...(grant.metadata as object),
        webhookHealthCheckedAt: '2026-01-01T00:30:00.000Z',
      },
    };
    const updates = dbWithGrants([checkedRecently]);
    const { client, created } = stubClient([]);
    const resolveAccess = jest.fn();

    await sweepWebexWebhooks({ makeClient: () => client, resolveAccess, now: () => now });

    expect(resolveAccess).not.toHaveBeenCalled();
    expect(created).toHaveLength(0);
    expect(await updates.recorded()).toHaveLength(0);
  });

  it('rechecks a grant once the org due-time has passed, then records the check', async () => {
    mockGetPublicBaseUrl.mockReturnValue('https://renkei.example.com');
    mockGetOrgSettings.mockResolvedValue({ ok: true, val: { webexWebhookHealthMinutes: 15 } });
    const now = new Date('2026-01-01T01:00:00.000Z');
    const staleCheck: GrantRow = {
      ...grant,
      metadata: {
        ...(grant.metadata as object),
        webhookHealthCheckedAt: '2026-01-01T00:30:00.000Z',
      },
    };
    const updates = dbWithGrants([staleCheck]);
    const { client, created } = stubClient([]);

    await sweepWebexWebhooks({
      makeClient: () => client,
      resolveAccess: async () => ({ auth, subject: 'subj-1', personEmail: null }),
      now: () => now,
    });

    expect(created).toHaveLength(1);
    expect(await updates.recorded()).toEqual([{ provider_account_id: 'acct-1' }]);
  });

  it('records the check time even when the API call fails, so a 429 backs off instead of retrying every wake', async () => {
    mockGetPublicBaseUrl.mockReturnValue('https://renkei.example.com');
    mockGetOrgSettings.mockResolvedValue({ ok: true, val: { webexWebhookHealthMinutes: 60 } });
    const updates = dbWithGrants([grant]);
    const client: WebexWebhooksClient = {
      listWebhooks: async () => ({
        ok: false,
        err: { type: 'WEBEX_API_ERROR', message: 'WebEx API 429' },
      }),
      createWebhook: async () => {
        throw new Error('should not be called');
      },
      deleteWebhook: async () => ok(),
    };

    await sweepWebexWebhooks({
      makeClient: () => client,
      resolveAccess: async () => ({ auth, subject: 'subj-1', personEmail: null }),
    });

    expect(await updates.recorded()).toEqual([{ provider_account_id: 'acct-1' }]);
    expect(logger.error).toHaveBeenCalled();
  });
});
