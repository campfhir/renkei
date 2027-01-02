/**
 * @jest-environment node
 *
 * Stopping a person's webhooks: their WebEx webhook is deleted at WebEx
 * where their grant opens, and the stop is recorded either way, which is
 * what has a delivery refused at the door.
 */

jest.mock('@renkei/delegate-client', () => ({
  grantFetch: () => async () => new Response(null, { status: 503 }),
}));

import { err, ok } from '@campfhir/safe-functions/helpers';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import type { WebexWebhook, WebexWebhooksClient } from '@renkei/connector-webex';
import type { AuthedFetch } from '@renkei/delegate-client';
import { stopPersonWebhooks, type WebhookStopDeps } from './webhook-stops';

useTestDataStore();

const NOW = new Date('2030-01-01T00:00:00Z');
const ORIGIN = 'https://renkei.example.test';
const THEIRS = `${ORIGIN}/api/webhooks/webex/user/acct-bo`;

const auth: AuthedFetch = Object.assign(async () => new Response(null, { status: 503 }), {
  grantKey: 'webex:acct-bo',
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

function webex(
  deleted: string[],
  reachable = true,
  metadata: Record<string, unknown> = { allSpaces: true }
): WebhookStopDeps {
  return {
    webexAccess: async () => ({ accountId: 'acct-bo', auth, metadata }),
    makeWebexClient: () => webexClient(deleted, reachable, THEIRS),
  };
}

const stop = (deps: WebhookStopDeps) =>
  stopPersonWebhooks('bo', NOW, { record: true, origin: ORIGIN }, deps);

beforeEach(async () => {
  await getDataStore().identities.upsert({
    subject: 'bo',
    email: 'bo@example.test',
    displayName: 'Bo',
    idpGroups: [],
  });
});

describe("stopping a person's WebEx webhook", () => {
  it('deletes theirs at WebEx, and nobody else’s', async () => {
    const deleted: string[] = [];
    expect(await stop(webex(deleted))).toMatchObject({ webex: 1, leftAtWebex: false });
    expect(deleted).toEqual(['theirs']);
    expect(await getDataStore().identities.webhooksStopped('bo')).toBe(true);
  });

  it('where WebEx cannot be reached for them, says so and still records the stop', async () => {
    const deleted: string[] = [];
    expect(await stop(webex(deleted, false))).toMatchObject({ webex: 0, leftAtWebex: true });
    expect(deleted).toEqual([]);
    // The record is what has the door refuse what WebEx goes on sending.
    expect(await getDataStore().identities.webhooksStopped('bo')).toBe(true);
  });

  it('asks WebEx nothing for someone who never had one, or has no WebEx at all', async () => {
    const deleted: string[] = [];
    expect(await stop(webex(deleted, true, { allSpaces: false }))).toMatchObject({
      webex: 0,
      leftAtWebex: false,
    });
    expect(await stop({ webexAccess: async () => null })).toMatchObject({
      webex: 0,
      leftAtWebex: false,
    });
    expect(deleted).toEqual([]);
  });
});
