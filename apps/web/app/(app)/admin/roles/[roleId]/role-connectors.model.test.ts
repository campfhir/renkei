import {
  init,
  offerLabel,
  offerOf,
  reducer,
  ticked,
  tickRequest,
  type ListedConnector,
  type RoleConnectorsAction,
} from './role-connectors.model';

const jira: ListedConnector = { capabilityKey: 'jira', label: 'Jira', roleIds: [] };
const zoom: ListedConnector = { capabilityKey: 'zoom', label: 'Zoom', roleIds: ['support'] };
const mail: ListedConnector = { capabilityKey: 'mail', label: 'Mail', roleIds: ['sales', 'ops'] };
const opened = init({ roleId: 'support', connectors: [jira, zoom, mail] });
const after = (...actions: RoleConnectorsAction[]) => actions.reduce(reducer, opened);

describe('the connectors on a role’s page', () => {
  it('a connector no role is named for is everyone’s, and its box is not ticked', () => {
    expect(offerOf(jira, 'support')).toBe('everyone');
    expect(ticked(opened, jira)).toBe(false);
    expect(offerLabel(jira, 'support')).toBe('Everyone');
  });

  it('a connector this role is named for is ticked, and says who else has it', () => {
    expect(ticked(opened, zoom)).toBe(true);
    expect(offerLabel(zoom, 'support')).toBe('Only this role');
    expect(offerLabel({ ...zoom, roleIds: ['support', 'ops'] }, 'support')).toBe('2 roles');
  });

  it('a connector only other roles are named for is closed to this one', () => {
    expect(offerOf(mail, 'support')).toBe('other-roles');
    expect(ticked(opened, mail)).toBe(false);
    expect(offerLabel(mail, 'support')).toBe('2 other roles');
    expect(offerLabel({ ...mail, roleIds: ['ops'] }, 'support')).toBe('Another role');
  });

  it('a press names the role for a connector, or takes it off one it is named for', () => {
    expect(tickRequest(opened, jira)).toEqual({
      url: '/api/admin/roles/support/connectors',
      body: { capabilityKey: 'jira', offered: true },
    });
    expect(tickRequest(opened, zoom).body).toEqual({ capabilityKey: 'zoom', offered: false });
  });

  it('a save shows what the server now holds: the last role off is everyone again', () => {
    const saved = after(
      { type: 'sent', capabilityKey: 'zoom' },
      { type: 'saved', capabilityKey: 'zoom', roleIds: [] }
    );
    expect(saved.sending).toBeNull();
    expect(offerLabel(saved.connectors[1]!, 'support')).toBe('Everyone');
    expect(saved.connectors[0]).toEqual(jira);
  });

  it('a refused tick leaves the boxes as they were and shows why', () => {
    const refused = after(
      { type: 'sent', capabilityKey: 'jira' },
      { type: 'failed', error: 'Unknown connector' }
    );
    expect(refused.connectors).toEqual(opened.connectors);
    expect(refused.error).toBe('Unknown connector');
    expect(after({ type: 'sent', capabilityKey: 'jira' }).error).toBeNull();
  });
});
