/**
 * The Targets page's data: targets with the runners that fit them on each
 * host, runners in no target, what each host could be read for; saving a
 * target, its problems named; and the service accounts' secrets kept
 * write-only.
 */

jest.mock('./runners', () => ({ readBitbucketRunners: jest.fn(), readGithubRunners: jest.fn() }));

import { randomBytes } from 'node:crypto';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { invalidateConnectorConfigCache, setConnectorConfig } from '@renkei/connector-config';
import { loadKeyring } from '@renkei/crypto';
import { readBitbucketRunners, readGithubRunners } from './runners';
import {
  accountsView,
  bitbucketWebhookSecretFor,
  readAccounts,
  removeBitbucketAccount,
  saveBitbucketAccount,
  saveBitbucketWebhookSecret,
  saveGithubAccount,
} from './accounts';
import {
  createTarget,
  parseTargetPayload,
  targetsPage,
  updateTarget,
  type TargetPayload,
} from './targets';

const KEY = '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----';

beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
});
beforeEach(() => {
  jest.clearAllMocks();
  registerDataStore(createMemoryDataStore());
  invalidateConnectorConfigCache();
  jest.mocked(readBitbucketRunners).mockResolvedValue({
    ok: true,
    readAt: '2026-11-18T10:00:00.000Z',
    runners: [
      {
        host: 'bitbucket',
        id: '{1}',
        name: 'app-01',
        labels: ['self.hosted', 'linux', 'onprem-app'],
        status: 'online',
        busy: false,
      },
      {
        host: 'bitbucket',
        id: '{2}',
        name: 'dmz-01',
        labels: ['self.hosted', 'linux', 'dmz'],
        status: 'offline',
        busy: false,
      },
    ],
  });
  jest.mocked(readGithubRunners).mockResolvedValue({
    ok: false,
    error: 'The GitHub App is not installed on acme; install it there first.',
  });
});
afterEach(() => resetDataStore());

const payload = (body: unknown): TargetPayload => {
  const parsed = parseTargetPayload(body);
  if ('error' in parsed) throw new Error(parsed.problems.join());
  return parsed;
};

describe('the service accounts', () => {
  it('are kept with their secrets write-only, and a blank secret keeps the stored one', async () => {
    expect(
      await saveBitbucketAccount({ workspace: 'acme', auth: 'bearer', token: 'secret-token' })
    ).toEqual({ ok: true, value: true });
    expect(await saveGithubAccount({ org: 'acme', appId: '42', privateKey: KEY })).toEqual({
      ok: true,
      value: true,
    });
    expect(await saveGithubAccount({ org: 'acme-labs', appId: '42', privateKey: '' })).toEqual({
      ok: true,
      value: true,
    });
    expect(await accountsView()).toEqual({
      ok: true,
      value: {
        bitbucket: [{ workspace: 'acme', auth: 'bearer', email: '', clientId: '', hasToken: true }],
        github: { org: 'acme-labs', appId: '42', hasKey: true },
      },
    });
  });

  it('names what is missing', async () => {
    expect(
      await saveBitbucketAccount({ workspace: 'acme', auth: 'basic', email: 'nope', token: 't' })
    ).toEqual({
      ok: false,
      error: 'A bot account signs in with its email.',
    });
    expect(
      await saveGithubAccount({ org: 'acme', appId: '42', privateKey: 'pasted half a key' })
    ).toEqual({
      ok: false,
      error: 'Paste the whole private key file, from -----BEGIN to -----END.',
    });
  });
});

describe('a Bitbucket account read as an OAuth consumer', () => {
  async function registerConnectorConsumer() {
    const key = loadKeyring('TOKEN_ENCRYPTION_KEY');
    if (!key.ok) throw new Error('no keyring');
    await setConnectorConfig(
      'atlassian-bitbucket',
      {
        enabled: true,
        settings: { clientId: 'ConnectorKey' },
        secrets: { clientSecret: 'connector-secret' },
      },
      key.val
    );
    invalidateConnectorConfigCache();
  }

  /** An account as it was stored when there was one, signing in with the connector's consumer. */
  async function storeTheOldAccount(settings: Record<string, unknown>, token?: string) {
    const key = loadKeyring('TOKEN_ENCRYPTION_KEY');
    if (!key.ok) throw new Error('no keyring');
    await setConnectorConfig(
      'ci-bitbucket',
      { enabled: true, settings, secrets: token ? { token } : {} },
      key.val
    );
    invalidateConnectorConfigCache();
  }

  it('no longer takes the Bitbucket connector’s consumer for a new account', async () => {
    await registerConnectorConsumer();
    expect(await saveBitbucketAccount({ workspace: 'acme', auth: 'connector' })).toEqual({
      ok: false,
      error:
        'Each workspace’s account brings its own credentials: an OAuth consumer’s key and secret, a workspace access token, or a bot account’s API token.',
    });
  });

  it('still reads an account saved with the connector’s consumer, until it is given its own', async () => {
    await registerConnectorConsumer();
    await storeTheOldAccount({ workspace: 'acme', auth: 'connector' });
    const view = await accountsView();
    expect(view.ok && view.value.bitbucket).toEqual([
      { workspace: 'acme', auth: 'connector', email: '', clientId: 'ConnectorKey', hasToken: true },
    ]);
    const accounts = await readAccounts();
    expect(accounts.ok && accounts.value.bitbucket).toMatchObject([
      { clientId: 'ConnectorKey', token: 'connector-secret' },
    ]);

    await saveBitbucketAccount({
      workspace: 'acme',
      auth: 'oauth',
      clientId: 'OwnKey123',
      token: 'own-secret',
    });
    const after = await readAccounts();
    expect(after.ok && after.value.bitbucket).toMatchObject([
      { workspace: 'acme', auth: 'oauth', clientId: 'OwnKey123', token: 'own-secret' },
    ]);
  });

  it('reads the one account from before there was a list, and keeps it when a second is added', async () => {
    await storeTheOldAccount({ workspace: 'acme', auth: 'bearer' }, 'old-token');
    await saveBitbucketAccount({ workspace: 'labs', auth: 'bearer', token: 'labs-token' });
    const accounts = await readAccounts();
    expect(accounts.ok && accounts.value.bitbucket).toMatchObject([
      { workspace: 'acme', auth: 'bearer', token: 'old-token' },
      { workspace: 'labs', auth: 'bearer', token: 'labs-token' },
    ]);
  });

  it('keeps a consumer of its own: the key shown, the secret write-only', async () => {
    expect(
      await saveBitbucketAccount({ workspace: 'acme', auth: 'oauth', clientId: '', token: 's' })
    ).toEqual({ ok: false, error: 'The key is the one on the OAuth consumer’s settings.' });
    expect(
      await saveBitbucketAccount({
        workspace: 'acme',
        auth: 'oauth',
        clientId: 'OwnKey123',
        token: 'own-secret',
      })
    ).toEqual({ ok: true, value: true });
    // A blank secret keeps the stored one.
    expect(
      await saveBitbucketAccount({ workspace: 'acme', auth: 'oauth', clientId: 'OtherKey456' })
    ).toEqual({ ok: true, value: true });
    const view = await accountsView();
    expect(view.ok && view.value.bitbucket).toEqual([
      { workspace: 'acme', auth: 'oauth', email: '', clientId: 'OtherKey456', hasToken: true },
    ]);
    const accounts = await readAccounts();
    expect(accounts.ok && accounts.value.bitbucket[0].token).toBe('own-secret');
  });

  it('does not take a token stored for another way of signing in as the consumer’s secret', async () => {
    await saveBitbucketAccount({ workspace: 'acme', auth: 'bearer', token: 'access-token' });
    expect(
      await saveBitbucketAccount({ workspace: 'acme', auth: 'oauth', clientId: 'OwnKey123' })
    ).toEqual({ ok: false, error: 'Paste the consumer’s secret.' });
  });
});

describe('a Bitbucket account for each workspace', () => {
  const own = (workspace: string, clientId: string, token: string) =>
    saveBitbucketAccount({ workspace, auth: 'oauth', clientId, token });

  it('keeps each workspace’s credentials apart, in the order they were added', async () => {
    await own('acme', 'AcmeKey', 'acme-secret');
    await own('labs', 'LabsKey', 'labs-secret');
    const accounts = await readAccounts();
    expect(accounts.ok && accounts.value.bitbucket).toEqual([
      {
        workspace: 'acme',
        auth: 'oauth',
        email: '',
        clientId: 'AcmeKey',
        token: 'acme-secret',
        webhookSecret: '',
      },
      {
        workspace: 'labs',
        auth: 'oauth',
        email: '',
        clientId: 'LabsKey',
        token: 'labs-secret',
        webhookSecret: '',
      },
    ]);
  });

  it('saving a workspace already listed changes it, whatever case it is named in, and adds none', async () => {
    await own('acme', 'AcmeKey', 'acme-secret');
    await own('ACME', 'NewKey', 'new-secret');
    const accounts = await readAccounts();
    expect(accounts.ok && accounts.value.bitbucket).toMatchObject([
      { workspace: 'acme', clientId: 'NewKey', token: 'new-secret' },
    ]);
  });

  it('keeps each workspace’s webhook secret with it, through a change of credentials, and hands it to the receiving route', async () => {
    await own('acme', 'AcmeKey', 'acme-secret');
    await own('labs', 'LabsKey', 'labs-secret');
    expect(await saveBitbucketWebhookSecret('labs', 'labs-signing')).toEqual({
      ok: true,
      value: true,
    });
    await own('labs', 'LabsKey2', 'labs-secret-2');
    expect(await bitbucketWebhookSecretFor('Labs')).toEqual({ ok: true, value: 'labs-signing' });
    expect(await bitbucketWebhookSecretFor('acme')).toEqual({ ok: true, value: null });
    expect(await bitbucketWebhookSecretFor('elsewhere')).toEqual({ ok: true, value: null });
    expect(await saveBitbucketWebhookSecret('elsewhere', 's')).toEqual({
      ok: false,
      error: 'There is no account for workspace elsewhere.',
    });
  });

  it('forgets one workspace with its secrets and leaves the other as it was', async () => {
    await own('acme', 'AcmeKey', 'acme-secret');
    await own('labs', 'LabsKey', 'labs-secret');
    await saveBitbucketWebhookSecret('acme', 'acme-signing');
    expect(await removeBitbucketAccount('acme')).toEqual({ ok: true, value: true });
    const accounts = await readAccounts();
    expect(accounts.ok && accounts.value.bitbucket).toMatchObject([
      { workspace: 'labs', token: 'labs-secret' },
    ]);
    expect(await bitbucketWebhookSecretFor('acme')).toEqual({ ok: true, value: null });
    // Added again, it starts with nothing kept from before.
    await own('acme', 'AcmeKey', 'again');
    expect(await bitbucketWebhookSecretFor('acme')).toEqual({ ok: true, value: null });
  });
});

describe('the Targets page', () => {
  it('shows each target with the runners that fit, the runners in no target, and what each host said', async () => {
    await saveBitbucketAccount({ workspace: 'acme', auth: 'bearer', token: 't' });
    await saveGithubAccount({ org: 'acme', appId: '42', privateKey: KEY });
    await createTarget(
      payload({ name: 'onprem-app', labels: { bitbucket: 'self.hosted linux onprem-app' } }),
      'ada'
    );
    const page = await targetsPage();
    if ('error' in page) throw new Error(page.error);
    expect(page.targets).toMatchObject([{ name: 'onprem-app', total: 1, online: 1 }]);
    expect(page.targets[0].runners.bitbucket.map((r) => r.name)).toEqual(['app-01']);
    expect(page.loose.map((r) => r.name)).toEqual(['dmz-01']);
    expect(page.workspaces).toEqual([
      {
        workspace: 'acme',
        connected: true,
        readAt: '2026-11-18T10:00:00.000Z',
        error: null,
        count: 2,
      },
    ]);
    expect(page.hosts).toEqual({
      bitbucket: { connected: true, readAt: '2026-11-18T10:00:00.000Z', error: null, count: 2 },
      github: {
        connected: true,
        readAt: null,
        error: 'The GitHub App is not installed on acme; install it there first.',
        count: 0,
      },
    });
  });

  it('reads no host without an account', async () => {
    const page = await targetsPage();
    if ('error' in page) throw new Error(page.error);
    expect(page.hosts.bitbucket).toEqual({ connected: false, readAt: null, error: null, count: 0 });
    expect(readBitbucketRunners).not.toHaveBeenCalled();
  });
});

describe('saving a target', () => {
  it('names its problems, and refuses a taken name', async () => {
    expect(parseTargetPayload({ name: 'Onprem', labels: { github: 'linux onprem' } })).toEqual({
      error: 'The target cannot be saved yet.',
      problems: [
        'Name the target in lower case: letters, digits and -, like onprem-app.',
        'GitHub labels must include self-hosted, or the job goes to a hosted runner.',
      ],
    });
    const first = await createTarget(
      payload({ name: 'onprem-app', labels: { github: ['self-hosted', 'app'] } }),
      'ada'
    );
    expect(
      await createTarget(
        payload({ name: 'onprem-app', labels: { github: ['self-hosted', 'x'] } }),
        'ada'
      )
    ).toEqual({
      ok: false,
      error: 'taken',
    });
    if (!first.ok) throw new Error('not created');
    expect(
      await updateTarget(
        first.id,
        payload({ name: 'onprem-web', labels: { github: 'self-hosted web' } })
      )
    ).toEqual({ ok: true });
  });

  it('reads every workspace, and one that cannot be read does not hide the others’ runners', async () => {
    await saveBitbucketAccount({ workspace: 'acme', auth: 'bearer', token: 't' });
    await saveBitbucketAccount({ workspace: 'labs', auth: 'bearer', token: 'u' });
    const acme = await readBitbucketRunners(
      { workspace: 'acme', auth: 'bearer', email: '', clientId: '', token: 't', webhookSecret: '' },
      {}
    );
    jest
      .mocked(readBitbucketRunners)
      .mockImplementation(async (account) =>
        account.workspace === 'labs'
          ? { ok: false, error: 'Bitbucket did not accept the service account’s credentials.' }
          : acme
      );
    const page = await targetsPage();
    if ('error' in page) throw new Error(page.error);
    expect(page.workspaces.map((w) => [w.workspace, w.count, w.error])).toEqual([
      ['acme', 2, null],
      ['labs', 0, 'Bitbucket did not accept the service account’s credentials.'],
    ]);
    expect(page.hosts.bitbucket).toMatchObject({ connected: true, error: null, count: 2 });
    expect(page.loose.map((r) => r.name)).toContain('dmz-01');
  });
});
