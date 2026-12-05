/**
 * How a Bitbucket delivery proves itself to the webhook route: Bitbucket's
 * own signature (a webhook Renkei registered, which has the secret) or the
 * shared secret in a header (one added by hand). Either is enough; neither
 * is a 401 and nothing is queued.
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

it('still queues a hand-made webhook’s delivery carrying the secret in its header', async () => {
  const response = await deliver({ 'x-renkei-webhook-secret': SECRET });
  expect(response.status).toBe(200);
  expect(mockEnqueue).toHaveBeenCalledTimes(1);
});

it('accepts the header secret beside a signature made with the webhook’s own, different secret', async () => {
  const response = await deliver({
    'x-hub-signature': sign(BODY, 'the-hooks-own-secret'),
    'x-renkei-webhook-secret': SECRET,
  });
  expect(response.status).toBe(200);
});

it('refuses a signature of the wrong shape before reading the connector', async () => {
  const response = await deliver({ 'x-hub-signature': 'sha256=not-hex' });
  expect(response.status).toBe(401);
  expect(mockReadConfig).not.toHaveBeenCalled();
});

it('acknowledges an event it does not queue', async () => {
  const response = await deliver({
    'x-hub-signature': sign(BODY, SECRET),
    'x-event-key': 'repo:push',
  });
  expect(await response.json()).toEqual({ accepted: true, ignored: 'repo:push' });
  expect(mockEnqueue).not.toHaveBeenCalled();
});
