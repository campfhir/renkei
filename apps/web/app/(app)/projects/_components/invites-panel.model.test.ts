import {
  canInvite,
  initInvites,
  inviteBody,
  invitesReducer,
  roleNames,
  rowOffers,
  type Invite,
  type InvitesAction,
} from './invites-panel.model';

const invite = (id: string, email: string, more: Partial<Invite> = {}): Invite => ({
  id,
  email,
  role: 'contributor',
  roleIds: [],
  expiresAt: '2030-01-08T00:00:00.000Z',
  expired: false,
  ...more,
});
const ROLES = [
  { id: 'r-guest', name: 'Guest' },
  { id: 'r-staff', name: 'Staff' },
];
const JO = invite('1', 'jo@vendor.test', { role: 'follower' });
const SAM = invite('2', 'sam@agency.test', { expired: true });
const after = (...actions: InvitesAction[]) =>
  actions.reduce(
    invitesReducer,
    invitesReducer(initInvites(), {
      type: 'loaded',
      mayInvite: true,
      roles: ROLES,
      invites: [JO, SAM],
    })
  );

describe('a project’s invites', () => {
  it('the dialog opens on a contributor, and Invite waits for an address', () => {
    const opened = after({ type: 'formOpened' });
    expect(opened.form).toMatchObject({ email: '', role: 'contributor' });
    expect(canInvite(opened)).toBe(false);
    expect(canInvite(invitesReducer(opened, { type: 'emailChanged', email: 'priya@' }))).toBe(
      false
    );
    expect(
      canInvite(invitesReducer(opened, { type: 'emailChanged', email: 'priya@partner.test' }))
    ).toBe(true);
  });

  it('Invite sends the address, trimmed, and the role chosen', () => {
    const state = after(
      { type: 'formOpened' },
      { type: 'emailChanged', email: '  priya@partner.test ' },
      { type: 'roleChosen', role: 'stakeholder' }
    );
    expect(inviteBody(state.form!)).toEqual({
      email: 'priya@partner.test',
      role: 'stakeholder',
      roleIds: [],
    });
  });

  it('Invite sends the organization’s roles chosen for the person', () => {
    const state = after(
      { type: 'formOpened' },
      { type: 'emailChanged', email: 'priya@partner.test' },
      { type: 'rolesChosen', roleIds: ['r-guest'] }
    );
    expect(inviteBody(state.form!).roleIds).toEqual(['r-guest']);
    expect(roleNames(invite('9', 'x@y.test', { roleIds: ['r-staff', 'gone'] }), ROLES)).toEqual([
      'Staff',
    ]);
  });

  it('nothing is offered until the server says the person may invite', () => {
    expect(initInvites().allowed).toBe(false);
    expect(after().allowed).toBe(true);
    const refused = invitesReducer(initInvites(), {
      type: 'loaded',
      mayInvite: false,
      roles: [],
      invites: [],
    });
    expect(refused.allowed).toBe(false);
  });
});

describe('every project’s invites, under Organization', () => {
  const PROJECTS = [{ id: 'p1', name: 'Website relaunch' }];
  const all = (...actions: InvitesAction[]) =>
    actions.reduce(
      invitesReducer,
      invitesReducer(initInvites(), {
        type: 'loaded',
        mayInvite: true,
        roles: ROLES,
        projects: PROJECTS,
        invites: [],
      })
    );

  it('Invite waits for a project as well as an address, and sends it', () => {
    const typed = all(
      { type: 'formOpened' },
      { type: 'emailChanged', email: 'priya@partner.test' }
    );
    expect(canInvite(typed)).toBe(false);
    const chosen = invitesReducer(typed, { type: 'projectChosen', projectId: 'p1' });
    expect(canInvite(chosen)).toBe(true);
    expect(inviteBody(chosen.form!)).toEqual({
      email: 'priya@partner.test',
      role: 'contributor',
      roleIds: [],
      projectId: 'p1',
    });
  });

  it('a made invite keeps the roles and projects to choose from', () => {
    const state = all(
      { type: 'formOpened' },
      {
        type: 'linkMade',
        invite: invite('3', 'priya@partner.test', { projectName: 'Website relaunch' }),
        link: 'https://renkei.test/invite/abc',
        delivered: true,
      }
    );
    expect(state.roles).toEqual(ROLES);
    expect(state.projects).toEqual(PROJECTS);
    expect(state.invites.map((listed) => listed.projectName)).toEqual(['Website relaunch']);
  });

  it('a made invite closes the dialog, heads the list and shows its link to copy', () => {
    const state = after(
      { type: 'formOpened' },
      { type: 'formSent' },
      {
        type: 'linkMade',
        invite: invite('3', 'priya@partner.test'),
        link: 'https://renkei.test/invite/abc',
        delivered: false,
      }
    );
    expect(state.form).toBeNull();
    expect(state.invites.map((listed) => listed.email)).toEqual([
      'priya@partner.test',
      'jo@vendor.test',
      'sam@agency.test',
    ]);
    expect(state.link).toMatchObject({
      email: 'priya@partner.test',
      link: 'https://renkei.test/invite/abc',
      delivered: false,
      copied: false,
    });
    expect(invitesReducer(state, { type: 'copied' }).link?.copied).toBe(true);
    expect(invitesReducer(state, { type: 'linkClosed' }).link).toBeNull();
  });

  it('a refused invite keeps what was typed and shows why', () => {
    const state = after(
      { type: 'formOpened' },
      { type: 'emailChanged', email: 'priya@partner.test' },
      { type: 'formSent' },
      { type: 'formFailed', error: 'Only the project manager invites people.' }
    );
    expect(state.form).toMatchObject({ email: 'priya@partner.test', busy: false });
    expect(state.form?.error).toBe('Only the project manager invites people.');
    expect(canInvite(state)).toBe(true);
  });

  it('nothing is sent twice at once', () => {
    const sending = after(
      { type: 'formOpened' },
      { type: 'emailChanged', email: 'priya@partner.test' },
      { type: 'formSent' }
    );
    expect(canInvite(sending)).toBe(false);
    const row = after({ type: 'rowSent', id: '1' });
    expect(rowOffers(row, JO)).toEqual({ newLink: false, revoke: false });
    expect(rowOffers(row, SAM)).toEqual({ newLink: false, revoke: false });
    expect(rowOffers(after(), SAM)).toEqual({ newLink: true, revoke: true });
  });

  it('a new link for an expired invite keeps its place, is no longer expired, and shows the link', () => {
    const state = after(
      { type: 'rowSent', id: '2' },
      {
        type: 'linkMade',
        invite: { ...SAM, expired: false, expiresAt: '2030-01-20T00:00:00.000Z' },
        link: 'https://renkei.test/invite/new',
        delivered: true,
      }
    );
    expect(state.invites.map((listed) => [listed.email, listed.expired])).toEqual([
      ['jo@vendor.test', false],
      ['sam@agency.test', false],
    ]);
    expect(state.link).toMatchObject({ link: 'https://renkei.test/invite/new', delivered: true });
    expect(state.busyId).toBeNull();
  });

  it('an ended invite leaves the list', () => {
    const state = after({ type: 'rowSent', id: '1' }, { type: 'ended', id: '1' });
    expect(state.invites.map((listed) => listed.id)).toEqual(['2']);
    expect(state.busyId).toBeNull();
  });

  it('an ending that was refused keeps the invite and shows why', () => {
    const state = after(
      { type: 'rowSent', id: '1' },
      { type: 'rowFailed', error: 'That invite is no longer open.' }
    );
    expect(state.invites).toHaveLength(2);
    expect(state.error).toBe('That invite is no longer open.');
    expect(rowOffers(state, JO).revoke).toBe(true);
  });
});
