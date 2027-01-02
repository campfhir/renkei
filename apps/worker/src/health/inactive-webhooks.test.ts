jest.mock('../logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { err, ok } from '@campfhir/safe-functions/helpers';
import { useTestDataStore } from '@renkei/db/testing';
import type { WebexWebhook, WebexWebhooksClient } from '@renkei/connector-webex';
import type { AuthedFetch } from '@renkei/delegate-client';
import { dueForStop, sweepInactiveWebhooks } from './inactive-webhooks';

const DAY = 24 * 60 * 60_000;
const NOW = new Date('2026-12-01T12:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

const db = useTestDataStore();

async function person(subject: string, seenDaysAgo: number): Promise<void> {
  await db.store.identities.upsert({
    subject,
    email: `${subject}@example.test`,
    displayName: null,
    idpGroups: [],
  });
  await db.store.identities.markSeen(subject, ago(seenDaysAgo));
}

const auth: AuthedFetch = Object.assign(async () => new Response(null, { status: 503 }), {
  grantKey: 'webex:acct-gone',
});
const hook = (id: string, targetUrl: string): WebexWebhook => ({
  id,
  name: null,
  targetUrl,
  resource: 'messages',
  event: 'created',
  secret: null,
  status: 'active',
});

/** WebEx as it answers for one person: their webhook and someone else's. */
function webexClient(deleted: string[], reachable: boolean, theirs: string): WebexWebhooksClient {
  return {
    listWebhooks: async () =>
      reachable
        ? ok([hook('theirs', theirs), hook('other', 'https://elsewhere.example.test/hook')])
        : err('WEBEX_API_ERROR' as const),
    deleteWebhook: async (id) => {
      deleted.push(id);
      return ok(undefined);
    },
    createWebhook: async () => err('WEBEX_API_ERROR' as const),
  };
}

describe('whose webhooks stop', () => {
  it('is someone last seen more than thirty days ago, and nobody sooner or never seen', () => {
    const seen = [
      { subject: 'gone', lastSeenAt: ago(31) },
      { subject: 'recent', lastSeenAt: ago(29) },
      { subject: 'unknown', lastSeenAt: null },
    ];
    expect(dueForStop(seen, new Set(), NOW)).toEqual(['gone']);
  });

  it('leaves out someone stopped already', () => {
    const seen = [{ subject: 'gone', lastSeenAt: ago(90) }];
    expect(dueForStop(seen, new Set(['gone']), NOW)).toEqual([]);
  });
});

describe('the sweep', () => {
  it('stops the long gone and leaves the rest', async () => {
    await person('gone', 45);
    await person('recent', 3);
    await sweepInactiveWebhooks(NOW);
    expect(await db.store.identities.webhooksStoppedSubjects()).toEqual(['gone']);
  });

  it('lets them start again at the next sign-in', async () => {
    await person('gone', 45);
    await sweepInactiveWebhooks(NOW);
    await db.store.identities.markSeen('gone', NOW);
    expect(await db.store.identities.webhooksStopped('gone')).toBe(false);
    await sweepInactiveWebhooks(NOW);
    expect(await db.store.identities.webhooksStopped('gone')).toBe(false);
  });

  describe('a WebEx webhook, which does not expire', () => {
    const TARGET = 'https://renkei.example.test/api/webhooks/webex/user/acct-gone';
    const access = async () => ({ auth, subject: 'gone', personEmail: null });

    beforeEach(async () => {
      process.env.PUBLIC_BASE_URL = 'https://renkei.example.test';
      await person('gone', 45);
      await db.store.providerGrants.upsertSealed('webex', {
        accountId: 'acct-gone',
        clientId: 'webex-client',
        displayName: 'gone',
        subject: 'gone',
        encryptedAccessToken: 'v1.a.b.c',
        encryptedRefreshToken: 'v1.a.b.c',
        keepStoredRefreshToken: false,
        expiresAt: new Date('2030-01-01T00:00:00.000Z'),
        requestedScopes: ['spark:all'],
        grantedScopes: null,
        metadata: { allSpaces: true, allSpacesSecret: 's' },
      });
    });

    it('is deleted at WebEx where the grant opens: theirs, and nobody else’s', async () => {
      const deleted: string[] = [];
      await sweepInactiveWebhooks(NOW, {
        resolveWebex: access,
        makeWebexClient: () => webexClient(deleted, true, TARGET),
      });
      expect(deleted).toEqual(['theirs']);
      expect(await db.store.identities.webhooksStopped('gone')).toBe(true);
    });

    it('is still stopped when WebEx cannot be reached for them: the door refuses it', async () => {
      const deleted: string[] = [];
      await sweepInactiveWebhooks(NOW, {
        resolveWebex: access,
        makeWebexClient: () => webexClient(deleted, false, TARGET),
      });
      expect(deleted).toEqual([]);
      expect(await db.store.identities.webhooksStopped('gone')).toBe(true);
      await sweepInactiveWebhooks(NOW, { resolveWebex: async () => null });
      expect(await db.store.identities.webhooksStopped('gone')).toBe(true);
    });
  });
});
