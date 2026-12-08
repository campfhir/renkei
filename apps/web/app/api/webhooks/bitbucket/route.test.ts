/**
 * How a Bitbucket delivery proves itself to the webhook route: Bitbucket's
 * signature under the connector's webhook secret, and nothing else — the
 * secret carried in a header, as a webhook added by hand once did, is
 * refused. And which events are queued: the rest are acknowledged.
 */

const mockEnqueue = jest.fn();
jest.mock('@renkei/queue', () => ({
  webhookEventsQueue: () => ({ producer: { enqueue: mockEnqueue } }),
}));
jest.mock('@renkei/connector-config', () => ({ readConnectorConfigCached: jest.fn() }));
jest.mock('@renkei/crypto', () => ({ loadKeyring: () => ({ ok: true, val: {} }) }));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { resetInboundLimits } from '@/lib/inbound-rate-limit';
import { POST } from './route';

const { readConnectorConfigCached: mockReadConfig } = jest.requireMock<{
  readConnectorConfigCached: jest.Mock;
}>('@renkei/connector-config');

const SECRET = 'connector-webhook-secret';
const BODY = JSON.stringify({ repository: { full_name: 'acme/site' } });

function sign(body: string, secret: string): string {
  return 'sha256=' + createHmac('sha256', secret).update(body, 'utf8').digest('hex');
}

function deliver(headers: Record<string, string>): Promise<Response> {
  return POST(
    new NextRequest('http://localhost/api/webhooks/bitbucket', {
      method: 'POST',
      headers: { 'x-event-key': 'repo:commit_status_updated', ...headers },
      body: BODY,
    })
  );
}

beforeEach(() => {
  resetInboundLimits();
  mockEnqueue.mockReset().mockResolvedValue({ ok: true });
  mockReadConfig.mockReset().mockResolvedValue({
    ok: true,
    val: { enabled: true, settings: {}, secrets: { webhookSecret: SECRET } },
  });
});

it('queues a delivery Bitbucket signed with the connector’s secret', async () => {
  const response = await deliver({ 'x-hub-signature': sign(BODY, SECRET) });
  expect(response.status).toBe(200);
  expect(mockEnqueue).toHaveBeenCalledWith(
    expect.objectContaining({
      source: 'atlassian-bitbucket',
      type: 'repo:commit_status_updated',
      orderingKey: 'bitbucket/acme/site',
    })
  );
});

it('refuses a delivery signed with another secret', async () => {
  const response = await deliver({ 'x-hub-signature': sign(BODY, 'someone-elses') });
  expect(response.status).toBe(401);
  expect(mockEnqueue).not.toHaveBeenCalled();
});

it('refuses a hand-made webhook’s delivery carrying the secret itself, before reading the connector', async () => {
  const response = await deliver({ 'x-renkei-webhook-secret': SECRET });
  expect(response.status).toBe(401);
  expect(mockReadConfig).not.toHaveBeenCalled();
  expect(mockEnqueue).not.toHaveBeenCalled();
});

it('queues a build status as it first appears', async () => {
  const response = await deliver({
    'x-hub-signature': sign(BODY, SECRET),
    'x-event-key': 'repo:commit_status_created',
  });
  expect(response.status).toBe(200);
  expect(mockEnqueue).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'repo:commit_status_created' })
  );
});

it('refuses a signature of the wrong shape before reading the connector', async () => {
  const response = await deliver({ 'x-hub-signature': 'sha256=not-hex' });
  expect(response.status).toBe(401);
  expect(mockReadConfig).not.toHaveBeenCalled();
});

it('queues a pull request being opened or merged, so Events shows it arrived', async () => {
  for (const key of ['pullrequest:created', 'pullrequest:fulfilled']) {
    const response = await deliver({ 'x-hub-signature': sign(BODY, SECRET), 'x-event-key': key });
    expect(await response.json()).toEqual({ accepted: true });
    expect(mockEnqueue).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: 'atlassian-bitbucket', type: key })
    );
  }
});

it('acknowledges an event the webhook never asked for, without queueing it', async () => {
  const response = await deliver({
    'x-hub-signature': sign(BODY, SECRET),
    'x-event-key': 'issue:created',
  });
  expect(await response.json()).toEqual({ accepted: true, ignored: 'issue:created' });
  expect(mockEnqueue).not.toHaveBeenCalled();
});

describe('with an account for each workspace', () => {
  const ACME = 'acme-own-secret';
  const LABS = 'labs-own-secret';
  const LABS_BODY = JSON.stringify({ repository: { full_name: 'labs/api' } });

  const deliverBody = (body: string, secret: string) =>
    POST(
      new NextRequest('http://localhost/api/webhooks/bitbucket', {
        method: 'POST',
        headers: {
          'x-event-key': 'repo:commit_status_updated',
          'x-hub-signature': sign(body, secret),
        },
        body,
      })
    );

  beforeEach(() => {
    mockReadConfig.mockImplementation(async (connector: string) =>
      connector === 'ci-bitbucket'
        ? {
            ok: true,
            val: {
              enabled: true,
              settings: {
                accounts: [
                  { workspace: 'acme', auth: 'oauth', clientId: 'a' },
                  { workspace: 'labs', auth: 'oauth', clientId: 'b' },
                  { workspace: 'old', auth: 'bearer' },
                ],
              },
              secrets: { 'webhook:acme': ACME, 'webhook:labs': LABS },
            },
          }
        : { ok: true, val: { enabled: true, settings: {}, secrets: { webhookSecret: SECRET } } }
    );
  });

  it('queues each workspace’s delivery signed with that workspace’s own secret', async () => {
    expect((await deliverBody(BODY, ACME)).status).toBe(200);
    expect((await deliverBody(LABS_BODY, LABS)).status).toBe(200);
    expect(mockEnqueue).toHaveBeenCalledTimes(2);
  });

  it('refuses one workspace’s delivery signed with another’s secret, or with the connector’s', async () => {
    expect((await deliverBody(LABS_BODY, ACME)).status).toBe(401);
    expect((await deliverBody(BODY, SECRET)).status).toBe(401);
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it('still takes the connector’s secret for a workspace registered before it had its own', async () => {
    const body = JSON.stringify({ repository: { full_name: 'old/site' } });
    expect((await deliverBody(body, SECRET)).status).toBe(200);
  });
});
