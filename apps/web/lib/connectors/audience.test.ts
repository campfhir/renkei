/**
 * The audience resolver's contract: no rules means nothing restricted; a
 * rule admits a person by any one role they hold; and every failure —
 * settings unreadable, roles unreadable — closes the restricted
 * connectors rather than opening them.
 */

jest.mock('@renkei/settings', () => ({ getOrgSettings: jest.fn() }));
const ofPerson = jest.fn();
jest.mock('@renkei/db', () => ({ getDataStore: () => ({ roles: { ofPerson } }) }));

import { allowedKeys, resolveAudience, resolveAudienceAllows, restrictedKeys } from './audience';

const { getOrgSettings } = jest.requireMock<{ getOrgSettings: jest.Mock }>('@renkei/settings');
const holds = (...roleIds: string[]) =>
  ofPerson.mockResolvedValue(roleIds.map((roleId) => ({ subject: 's', roleId, fromIdp: false })));

function rules(connectorAudiences: Record<string, string[]>) {
  getOrgSettings.mockResolvedValue({ ok: true, val: { connectorAudiences } });
}

beforeEach(() => {
  getOrgSettings.mockReset();
  ofPerson.mockReset();
});

describe('pure pieces', () => {
  it('treats an empty list as everyone, not a rule', () => {
    expect(restrictedKeys({ zoom: ['a'], jira: [] })).toEqual(['zoom']);
  });

  it('admits on any one matching value', () => {
    expect(allowedKeys({ zoom: ['a', 'b'], onbase: ['c'] }, ['b'])).toEqual(['zoom']);
  });
});

describe('resolveAudience', () => {
  it('restricts nothing when no rule names a role', async () => {
    rules({ zoom: [] });
    const resolution = await resolveAudience('s');
    expect(resolution).toEqual({ restrictedConnectors: [], allowedConnectors: [] });
    // No rules, so the person’s roles are not even read.
    expect(ofPerson).not.toHaveBeenCalled();
  });

  it('admits a person who holds a role the rule names', async () => {
    rules({ zoom: ['svc-desk'], 'atlassian-bitbucket': ['eng'] });
    holds('svc-desk');
    const resolution = await resolveAudience('s');
    expect(resolution.restrictedConnectors.sort()).toEqual(['atlassian-bitbucket', 'zoom']);
    expect(resolution.allowedConnectors).toEqual(['zoom']);
  });

  it('closes every restricted connector when the person’s roles cannot be read', async () => {
    rules({ zoom: ['svc-desk'] });
    ofPerson.mockRejectedValue(new Error('no database'));
    const resolution = await resolveAudience('s');
    expect(resolution).toEqual({ restrictedConnectors: ['zoom'], allowedConnectors: [] });
  });

  it('closes every connector when the rules cannot be read', async () => {
    // Fail closed all the way: with the rules unknown, no connector can be
    // assumed unrestricted.
    getOrgSettings.mockResolvedValue({ ok: false, err: 'DB_ERROR' });
    const resolution = await resolveAudience('s');
    expect(resolution.allowedConnectors).toEqual([]);
    expect(resolution.restrictedConnectors).toContain('zoom');
    expect(resolution.restrictedConnectors).toContain('jira');
  });

  it('answers the page the same way it answers the projection', async () => {
    rules({ zoom: ['svc-desk'] });
    holds('other');
    const allows = await resolveAudienceAllows('s');
    expect(allows('zoom')).toBe(false);
    expect(allows('jira')).toBe(true);
  });
});
