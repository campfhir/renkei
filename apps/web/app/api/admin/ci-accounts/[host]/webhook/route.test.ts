/**
 * Registering a Bitbucket workspace's webhook from the Targets page, on
 * the memory store: who may, what it needs first, which workspace's
 * account does it, and the secret — each workspace's own, made here when
 * its account has none and kept only once Bitbucket has taken the webhook.
 */

jest.mock('@/lib/access', () => ({ checkAccess: jest.fn(), ROLE_OPERATOR: 'renkei-operator' }));
jest.mock('@/lib/ci/workspace-webhook', () => ({
  readWorkspaceWebhook: jest.fn(),
  registerWorkspaceWebhook: jest.fn(),
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { loadKeyring } from '@renkei/crypto';
import { invalidateConnectorConfigCache, setConnectorConfig } from '@renkei/connector-config';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { readAccounts, saveBitbucketAccount } from '@/lib/ci/accounts';
import { GET, POST } from './route';

const { checkAccess: mockAccess } = jest.requireMock<{ checkAccess: jest.Mock }>('@/lib/access');
const { readWorkspaceWebhook: mockRead, registerWorkspaceWebhook: mockRegister } =
  jest.requireMock<{ readWorkspaceWebhook: jest.Mock; registerWorkspaceWebhook: jest.Mock }>(
    '@/lib/ci/workspace-webhook'
  );

function call(handler: typeof GET, workspace: string | null = 'acme', host = 'bitbucket') {
  const query = workspace === null ? '' : `?workspace=${workspace}`;
  const request = new NextRequest(
    `http://localhost/api/admin/ci-accounts/${host}/webhook${query}`,
    { method: handler === GET ? 'GET' : 'POST' }
  );
  return handler(request, { params: Promise.resolve({ host }) });
}

/** The Bitbucket connector people connect through: deliveries are taken only while it is on. */
async function connector(enabled: boolean) {
  const key = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!key.ok) throw new Error('no keyring');
  await setConnectorConfig(
    'atlassian-bitbucket',
    { enabled, settings: { clientId: 'consumer' }, secrets: { clientSecret: 'cs' } },
    key.val
  );
  invalidateConnectorConfigCache();
}

const secretOf = async (workspace: string) => {
  const accounts = await readAccounts();
  if (!accounts.ok) throw new Error(accounts.error);
  return accounts.value.bitbucket.find((account) => account.workspace === workspace)?.webhookSecret;
};

beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
});
beforeEach(async () => {
  jest.clearAllMocks();
  registerDataStore(createMemoryDataStore());
  invalidateConnectorConfigCache();
  mockAccess.mockResolvedValue({ subject: 'ada', roles: ['renkei-operator'] });
  mockRegister.mockResolvedValue({ ok: true, created: true });
  await connector(true);
  await saveBitbucketAccount({ workspace: 'acme', auth: 'oauth', clientId: 'AcmeKey', token: 'a' });
  await saveBitbucketAccount({ workspace: 'labs', auth: 'oauth', clientId: 'LabsKey', token: 'l' });
});
afterEach(() => resetDataStore());

it('is an operator’s, and Bitbucket’s only', async () => {
  mockAccess.mockResolvedValue(null);
  expect((await call(POST)).status).toBe(401);
  mockAccess.mockResolvedValue({ subject: 'ada', roles: ['renkei-operator'] });
  expect((await call(POST, 'acme', 'github')).status).toBe(404);
  expect(mockRegister).not.toHaveBeenCalled();
});

it('reads where the named workspace stands, with that workspace’s account', async () => {
  mockRead.mockResolvedValue({ workspace: 'labs', status: 'missing' });
  expect(await (await call(GET, 'labs')).json()).toEqual({
    webhook: { workspace: 'labs', status: 'missing' },
  });
  expect(mockRead).toHaveBeenCalledWith(
    expect.objectContaining({ workspace: 'labs', clientId: 'LabsKey' }),
    expect.any(String)
  );
});

it('asks which workspace, and for an account saved for it', async () => {
  expect((await call(GET, null)).status).toBe(400);
  expect((await call(POST, null)).status).toBe(400);
  const response = await call(POST, 'elsewhere');
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    error: 'Save a Bitbucket service account for workspace elsewhere first.',
  });
  expect(mockRegister).not.toHaveBeenCalled();
});

it('makes each workspace a secret of its own and keeps it with that workspace’s account', async () => {
  mockRead.mockResolvedValue({ workspace: 'acme', status: 'registered' });
  const response = await call(POST, 'acme');
  // Read back after registering: what Bitbucket now has.
  expect(await response.json()).toEqual({ webhook: { workspace: 'acme', status: 'registered' } });
  expect((await call(POST, 'labs')).status).toBe(200);

  const [acme, labs] = mockRegister.mock.calls.map((args) => args[2]);
  expect(acme).toMatch(/^[0-9a-f]{64}$/);
  expect(labs).toMatch(/^[0-9a-f]{64}$/);
  expect(acme).not.toBe(labs);
  expect(mockRegister.mock.calls.map((args) => args[0].workspace)).toEqual(['acme', 'labs']);
  expect(await secretOf('acme')).toBe(acme);
  expect(await secretOf('labs')).toBe(labs);
});

it('registers again with the secret the workspace already has', async () => {
  await call(POST, 'acme');
  await call(POST, 'acme');
  const [first, second] = mockRegister.mock.calls.map((args) => args[2]);
  expect(second).toBe(first);
  expect(await secretOf('acme')).toBe(first);
});

it('keeps no secret when Bitbucket refuses the webhook', async () => {
  mockRegister.mockResolvedValue({ ok: false, error: 'Only a workspace owner can.' });
  const response = await call(POST, 'acme');
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'Only a workspace owner can.' });
  expect(await secretOf('acme')).toBe('');
});

it('asks for a switched-on Bitbucket connector first', async () => {
  await connector(false);
  expect((await call(POST, 'acme')).status).toBe(409);
  expect(mockRegister).not.toHaveBeenCalled();
});
