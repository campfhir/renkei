/**
 * Registering the Bitbucket workspace webhook from the Targets page: who
 * may, what it needs first, and the secret — the connector's stored one
 * is used; with none stored, one is made and kept only once Bitbucket has
 * taken the webhook.
 */

jest.mock('@/lib/access', () => ({ checkAccess: jest.fn(), ROLE_OPERATOR: 'renkei-operator' }));
jest.mock('@/lib/ci/accounts', () => ({ readAccounts: jest.fn() }));
jest.mock('@/lib/ci/workspace-webhook', () => ({
  readWorkspaceWebhook: jest.fn(),
  registerWorkspaceWebhook: jest.fn(),
}));
jest.mock('@renkei/connector-config', () => ({
  getConnectorConfig: jest.fn(),
  setConnectorConfig: jest.fn(),
  invalidateConnectorConfigCache: jest.fn(),
}));
jest.mock('@renkei/crypto', () => ({ loadKeyring: () => ({ ok: true, val: {} }) }));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { NextRequest } from 'next/server';
import { GET, POST } from './route';

const { checkAccess: mockAccess } = jest.requireMock<{ checkAccess: jest.Mock }>('@/lib/access');
const { readAccounts: mockAccounts } = jest.requireMock<{ readAccounts: jest.Mock }>(
  '@/lib/ci/accounts'
);
const { readWorkspaceWebhook: mockRead, registerWorkspaceWebhook: mockRegister } =
  jest.requireMock<{ readWorkspaceWebhook: jest.Mock; registerWorkspaceWebhook: jest.Mock }>(
    '@/lib/ci/workspace-webhook'
  );
const { getConnectorConfig: mockGetConfig, setConnectorConfig: mockSetConfig } = jest.requireMock<{
  getConnectorConfig: jest.Mock;
  setConnectorConfig: jest.Mock;
}>('@renkei/connector-config');

const ACCOUNT = { workspace: 'acme', auth: 'bearer', email: '', clientId: '', token: 't' };

function call(handler: typeof GET, host = 'bitbucket') {
  const request = new NextRequest(`http://localhost/api/admin/ci-accounts/${host}/webhook`, {
    method: handler === GET ? 'GET' : 'POST',
  });
  return handler(request, { params: Promise.resolve({ host }) });
}

function connector(secrets: Record<string, string>, enabled = true) {
  mockGetConfig.mockResolvedValue({
    ok: true,
    val: { enabled, settings: { clientId: 'consumer' }, secrets },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAccess.mockResolvedValue({ subject: 'ada', roles: ['renkei-operator'] });
  mockAccounts.mockResolvedValue({ ok: true, value: { bitbucket: ACCOUNT, github: null } });
  mockRegister.mockResolvedValue({ ok: true, created: true });
  mockSetConfig.mockResolvedValue({ ok: true });
  connector({ clientSecret: 'cs', webhookSecret: 'stored-secret' });
});

it('is an operator’s, and Bitbucket’s only', async () => {
  mockAccess.mockResolvedValue(null);
  expect((await call(POST)).status).toBe(401);
  mockAccess.mockResolvedValue({ subject: 'ada', roles: ['renkei-operator'] });
  expect((await call(POST, 'github')).status).toBe(404);
  expect(mockRegister).not.toHaveBeenCalled();
});

it('reads where the workspace stands, or nothing with no service account', async () => {
  mockRead.mockResolvedValue({ workspace: 'acme', status: 'missing' });
  expect(await (await call(GET)).json()).toEqual({
    webhook: { workspace: 'acme', status: 'missing' },
  });
  mockAccounts.mockResolvedValue({ ok: true, value: { bitbucket: null, github: null } });
  expect(await (await call(GET)).json()).toEqual({ webhook: null });
});

it('registers with the connector’s stored webhook secret and leaves the connector alone', async () => {
  mockRead.mockResolvedValue({ workspace: 'acme', status: 'registered' });
  const response = await call(POST);
  // Read back after registering: what Bitbucket now has.
  expect(await response.json()).toEqual({ webhook: { workspace: 'acme', status: 'registered' } });
  expect(mockRegister).toHaveBeenCalledWith(ACCOUNT, expect.any(String), 'stored-secret');
  expect(mockSetConfig).not.toHaveBeenCalled();
});

it('makes a secret when none is stored, and keeps it beside the connector’s other settings', async () => {
  connector({ clientSecret: 'cs' });
  expect((await call(POST)).status).toBe(200);
  const made = mockRegister.mock.calls[0][2];
  expect(made).toMatch(/^[0-9a-f]{64}$/);
  expect(mockSetConfig).toHaveBeenCalledWith(
    'atlassian-bitbucket',
    {
      enabled: true,
      settings: { clientId: 'consumer' },
      secrets: { clientSecret: 'cs', webhookSecret: made },
    },
    expect.anything()
  );
});

it('keeps no secret when Bitbucket refuses the webhook', async () => {
  connector({ clientSecret: 'cs' });
  mockRegister.mockResolvedValue({ ok: false, error: 'Only a workspace owner can.' });
  const response = await call(POST);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'Only a workspace owner can.' });
  expect(mockSetConfig).not.toHaveBeenCalled();
});

it('asks for the service account and a switched-on connector first', async () => {
  connector({ clientSecret: 'cs' }, false);
  expect((await call(POST)).status).toBe(409);
  mockAccounts.mockResolvedValue({ ok: true, value: { bitbucket: null, github: null } });
  expect((await call(POST)).status).toBe(409);
  expect(mockRegister).not.toHaveBeenCalled();
});
