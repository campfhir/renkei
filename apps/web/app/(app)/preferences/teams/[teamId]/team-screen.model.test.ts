import {
  canInvite,
  canRename,
  canSaveContext,
  chatOpener,
  contextRequest,
  initTeam,
  inviteRequest,
  pickable,
  renameRequest,
  roomLeft,
  rowActions,
  teamReducer,
  type TeamAction,
  type TeamMember,
} from './team-screen.model';

const ann: TeamMember = {
  subject: 'ann',
  name: 'Ann',
  email: 'ann@x.test',
  role: 'leader',
  status: 'active',
};
const bob: TeamMember = {
  subject: 'bob',
  name: 'Bob',
  email: 'bob@x.test',
  role: 'member',
  status: 'active',
};
const cat: TeamMember = {
  subject: 'cat',
  name: 'Cat',
  email: 'cat@x.test',
  role: 'member',
  status: 'invited',
};
const people = [ann, bob, cat, { subject: 'dan', name: 'Dan', email: 'dan@x.test' }].map(
  (person) => ({
    subject: person.subject,
    displayName: person.name,
    email: person.email,
  })
);

const start = (as: { me?: string; canManage?: boolean } = {}) =>
  initTeam({
    id: 't-fin',
    name: 'Finance',
    me: as.me ?? 'ann',
    canManage: as.canManage ?? true,
    canLeave: true,
    members: [ann, bob, cat],
    people,
    context: '# Goals\nClose the books by day three.',
    contextMax: 100,
  });
const run = (actions: TeamAction[], from = start()) => actions.reduce(teamReducer, from);

describe('a team', () => {
  it('offers to ask only people who are not on it or already asked', () => {
    expect(pickable(start()).map((person) => person.subject)).toEqual(['dan']);
  });

  it('Invite is off until someone is chosen; the person asked joins the list as invited', () => {
    expect(canInvite(start())).toBe(false);
    const chosen = run([{ type: 'picked', subject: 'dan' }]);
    expect(canInvite(chosen)).toBe(true);
    expect(inviteRequest(chosen)).toEqual({ subject: 'dan', role: 'member' });
    const asked = run(
      [
        { type: 'sent', what: 'invite' },
        { type: 'invited', person: people[3]!, role: 'member' },
      ],
      chosen
    );
    expect(asked.pick).toBe('');
    expect(asked.members.map((row) => `${row.name}:${row.status}`)).toEqual([
      'Ann:active',
      'Bob:active',
      'Cat:invited',
      'Dan:invited',
    ]);
    expect(pickable(asked)).toEqual([]);
  });

  it('someone can be asked in as a leader; the next is asked as a member again', () => {
    const chosen = run([
      { type: 'picked', subject: 'dan' },
      { type: 'pickRoleChanged', role: 'leader' },
    ]);
    expect(inviteRequest(chosen)).toEqual({ subject: 'dan', role: 'leader' });
    const asked = run([{ type: 'invited', person: people[3]!, role: 'leader' }], chosen);
    expect(asked.members.find((row) => row.subject === 'dan')).toMatchObject({
      role: 'leader',
      status: 'invited',
    });
    expect(asked.pickRole).toBe('member');
  });

  it('a leader makes a member a leader, takes them off, and takes back an invitation', () => {
    expect(rowActions(start(), bob)).toEqual(['lead', 'remove']);
    expect(rowActions(start(), cat)).toEqual(['withdraw']);
  });

  it('the only leader is neither made a member nor removed, until there is another', () => {
    expect(rowActions(start(), ann)).toEqual([]);
    const two = run([{ type: 'roleChanged', subject: 'bob', role: 'leader' }]);
    // Ann's own row: she may step down, and leaves with Leave rather than Remove.
    expect(
      rowActions(
        two,
        two.members.find((row) => row.subject === 'ann')!
      )
    ).toEqual(['unlead']);
    expect(
      rowActions(
        two,
        two.members.find((row) => row.subject === 'bob')!
      )
    ).toEqual(['unlead', 'remove']);
  });

  it('a member is offered nothing on anyone’s row', () => {
    const member = start({ me: 'bob', canManage: false });
    expect([ann, bob, cat].flatMap((row) => rowActions(member, row))).toEqual([]);
    expect(canInvite(run([{ type: 'picked', subject: 'dan' }], member))).toBe(false);
  });

  it('a new leader moves up the list; someone removed leaves it', () => {
    const state = run([
      { type: 'roleChanged', subject: 'bob', role: 'leader' },
      { type: 'removed', subject: 'cat' },
    ]);
    expect(state.members.map((row) => `${row.name}:${row.role}`)).toEqual([
      'Ann:leader',
      'Bob:leader',
    ]);
  });

  it('a refusal keeps what was chosen and says why', () => {
    const state = run([
      { type: 'picked', subject: 'dan' },
      { type: 'sent', what: 'invite' },
      { type: 'failed', problem: 'They are already on the team, or already asked.' },
    ]);
    expect(state).toMatchObject({
      pick: 'dan',
      busy: null,
      problem: 'They are already on the team, or already asked.',
    });
  });

  it('Rename is for a different name, and sends it trimmed', () => {
    const opened = run([{ type: 'dialogOpened', kind: 'rename' }]);
    expect(canRename(opened)).toBe(false);
    const typed = run([{ type: 'dialogTyped', text: ' Finance ops ' }], opened);
    expect(canRename(typed)).toBe(true);
    expect(renameRequest(typed)).toEqual({ name: 'Finance ops' });
    expect(run([{ type: 'renamed', name: 'Finance ops' }], typed)).toMatchObject({
      name: 'Finance ops',
      dialog: null,
    });
  });

  it('a leader saves a changed context that fits; an emptied one clears it', () => {
    const opened = run([{ type: 'dialogOpened', kind: 'context' }]);
    expect(canSaveContext(opened)).toBe(false);
    const emptied = run([{ type: 'dialogTyped', text: '' }], opened);
    expect(canSaveContext(emptied)).toBe(true);
    expect(contextRequest(emptied)).toEqual({ markdown: '' });
    const long = run([{ type: 'dialogTyped', text: 'x'.repeat(101) }], opened);
    expect(canSaveContext(long)).toBe(false);
    expect(roomLeft(long)).toEqual({ label: '101 / 100', over: true });
    expect(run([{ type: 'contextStored', markdown: '' }], emptied)).toMatchObject({
      context: '',
      dialog: null,
    });
  });

  it('a member reads the context and cannot save it', () => {
    const member = run(
      [{ type: 'dialogOpened', kind: 'context' }],
      start({ me: 'bob', canManage: false })
    );
    expect(member.dialog).toMatchObject({
      kind: 'context',
      text: '# Goals\nClose the books by day three.',
    });
    expect(canSaveContext(run([{ type: 'dialogTyped', text: 'Mine now' }], member))).toBe(false);
  });

  it('the helping chat opens by whether there is a context yet', () => {
    expect(chatOpener(start())).toMatch(/^Help me update the context of my team “Finance”/);
    expect(chatOpener(run([{ type: 'contextStored', markdown: '' }]))).toMatch(
      /^Help me write the context of my team “Finance”/
    );
  });
});
