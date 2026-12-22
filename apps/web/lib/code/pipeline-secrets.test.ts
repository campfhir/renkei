/**
 * Saving the secrets a person typed on a chat's secrets card: only an
 * editor, outside read-only mode, with the host scope; every value goes to
 * the host as a secret; the audit entry and the answer to the card name
 * the secrets and hold no value.
 */

jest.mock('@/lib/chat/access', () => ({ resolveResourceAccess: jest.fn() }));
jest.mock('@/lib/chat/spaces', () => ({ getSpaceRow: jest.fn() }));
jest.mock('@renkei/settings', () => ({ getOrgSettings: jest.fn() }));
jest.mock('./access', () => ({ ...jest.requireActual('./access'), grantScopes: jest.fn() }));
jest.mock('./host-variables', () => ({
  ...jest.requireActual('./host-variables'),
  applyGithubVariables: jest.fn(),
  applyBitbucketVariables: jest.fn(),
}));
jest.mock('./github-browse', () => ({ githubAuthOf: jest.fn(() => 'github-auth') }));
jest.mock('./bitbucket-browse', () => ({ bitbucketAuthOf: jest.fn(() => 'bitbucket-auth') }));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));
jest.mock('@/lib/log-actor', () => ({ whoIs: jest.fn(async () => ({})) }));
// The space's owner was seen to read its repository (lib/ci/repository.test.ts says when not).
jest.mock('@/lib/ci/repository', () => ({ repositoryRefusal: jest.fn(async () => null) }));
jest.mock('@/lib/ci/environments', () => ({
  spaceEnvironments: jest.fn(async () => [
    { name: 'production', production: true, branches: ['main'] },
  ]),
}));

import { saveSecretsFromCard } from './pipeline-secrets';

const mocks = {
  access: jest.requireMock<{ resolveResourceAccess: jest.Mock }>('@/lib/chat/access'),
  spaces: jest.requireMock<{ getSpaceRow: jest.Mock }>('@/lib/chat/spaces'),
  settings: jest.requireMock<{ getOrgSettings: jest.Mock }>('@renkei/settings'),
  scopes: jest.requireMock<{ grantScopes: jest.Mock }>('./access'),
  host: jest.requireMock<{ applyGithubVariables: jest.Mock; applyBitbucketVariables: jest.Mock }>(
    './host-variables'
  ),
  audit: jest.requireMock<{ recordAuditEvent: jest.Mock }>('@/lib/audit-events'),
  repository: jest.requireMock<{ repositoryRefusal: jest.Mock }>('@/lib/ci/repository'),
};

const save = (extra: Partial<Parameters<typeof saveSecretsFromCard>[0]> = {}) =>
  saveSecretsFromCard({
    subject: 'ann',
    origin: 'https://r.example',
    spaceId: 'p1',
    secrets: { DEPLOY_TOKEN: 'hunter2-value' },
    ...extra,
  });

beforeEach(() => {
  jest.clearAllMocks();
  mocks.access.resolveResourceAccess.mockResolvedValue({ role: 'editor' });
  mocks.spaces.getSpaceRow.mockResolvedValue({
    id: 'p1',
    name: 'Site',
    kind: 'code',
    repo: { provider: 'github', fullName: 'acme/site', branch: 'main' },
  });
  mocks.settings.getOrgSettings.mockResolvedValue({ ok: true, val: { readOnly: false } });
  mocks.scopes.grantScopes.mockResolvedValue(['actions:configure']);
  mocks.host.applyGithubVariables.mockResolvedValue({
    ok: true,
    created: false,
    applied: { added: ['DEPLOY_TOKEN'], changed: [], removed: [], errors: [] },
  });
});

describe('saveSecretsFromCard', () => {
  it('writes every value to the host as a secret, and names them without a value', async () => {
    const saved = await save({ environment: 'Production' });
    expect(saved).toEqual({
      ok: true,
      saved: ['DEPLOY_TOKEN'],
      refused: [],
      text: 'Saved as secrets: DEPLOY_TOKEN.',
    });
    expect(mocks.host.applyGithubVariables).toHaveBeenCalledWith(
      'github-auth',
      'acme/site',
      { name: 'production', production: true },
      { set: [{ key: 'DEPLOY_TOKEN', value: 'hunter2-value', secured: true }], remove: [] }
    );
    expect(mocks.audit.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'code.variables.saved' })
    );
    expect(JSON.stringify(mocks.audit.recordAuditEvent.mock.calls)).not.toContain('hunter2');
  });

  it('refuses a viewer, read-only mode, a missing scope and an unknown environment before the host', async () => {
    mocks.access.resolveResourceAccess.mockResolvedValueOnce({ role: 'viewer' });
    expect(await save()).toMatchObject({ ok: false, error: expect.stringContaining('editors') });
    mocks.settings.getOrgSettings.mockResolvedValueOnce({ ok: true, val: { readOnly: true } });
    expect(await save()).toMatchObject({ ok: false, error: expect.stringContaining('read-only') });
    mocks.scopes.grantScopes.mockResolvedValueOnce(['actions']);
    expect(await save()).toMatchObject({ ok: false });
    expect(await save({ environment: 'moon' })).toMatchObject({
      ok: false,
      error: 'The space has no environment of that name.',
    });
    expect(mocks.host.applyGithubVariables).not.toHaveBeenCalled();
  });

  it('refuses a space the person cannot open', async () => {
    mocks.access.resolveResourceAccess.mockResolvedValueOnce(null);
    expect(await save()).toEqual({ ok: false, error: 'No such code space.' });
  });

  it('passes on what the host refused, by name', async () => {
    mocks.host.applyGithubVariables.mockResolvedValueOnce({
      ok: true,
      created: false,
      applied: { added: [], changed: [], removed: [], errors: ['DEPLOY_TOKEN: too long'] },
    });
    const saved = await save();
    expect(saved).toMatchObject({ ok: true, saved: [], text: expect.stringContaining('Refused') });
  });

  it('saves nothing for a repository the person was not seen to read', async () => {
    mocks.repository.repositoryRefusal.mockResolvedValueOnce('GitHub did not show you acme/site.');
    expect(await save()).toEqual({ ok: false, error: 'GitHub did not show you acme/site.' });
    expect(mocks.host.applyGithubVariables).not.toHaveBeenCalled();
  });
});
