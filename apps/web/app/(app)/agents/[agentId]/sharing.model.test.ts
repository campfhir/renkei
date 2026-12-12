import {
  asksAboutChanges,
  canSave,
  dialogWords,
  expiryChoices,
  init,
  listedShares,
  personLabel,
  pickablePeople,
  reducer,
  requestOf,
  shareLine,
  type Person,
  type Share,
  type SharingAction,
  type SharingState,
} from './sharing.model';

const ADA: Person = { subject: 'ada', email: 'ada@example.com', displayName: 'Ada Lovelace' };
const GRACE: Person = { subject: 'grace', email: 'grace@example.com', displayName: 'Grace Hopper' };
const NOW = Date.parse('2026-12-12T09:00:00Z');

function share(extra: Partial<Share> = {}): Share {
  return {
    id: 'share-1',
    granteeSubject: 'ada',
    granteeName: 'Ada Lovelace',
    granteeEmail: 'ada@example.com',
    access: 'ask',
    changes: 'ask',
    expiresAt: null,
    expired: false,
    ...extra,
  };
}

function after(actions: SharingAction[], from: SharingState = init()): SharingState {
  return actions.reduce(reducer, from);
}

const loaded = (shares: Share[] = []): SharingAction => ({
  type: 'loaded',
  shares,
  people: [ADA, GRACE],
});

function dialogOf(state: SharingState) {
  if (!state.dialog) throw new Error('the dialog is not open');
  return state.dialog;
}

describe('sharing a bot with someone new', () => {
  it('starts as the careful share: can ask, ask me first, no end date', () => {
    const dialog = dialogOf(after([loaded(), { type: 'shareOpened' }]));
    expect(requestOf({ ...dialog, person: 'ada' }, NOW)).toEqual({
      granteeSubject: 'ada',
      access: 'ask',
      changes: 'ask',
      expiresAt: null,
    });
  });

  it('Share is off until a person is chosen', () => {
    const opened = after([loaded(), { type: 'shareOpened' }]);
    expect(canSave(dialogOf(opened))).toBe(false);
    const picked = after([{ type: 'personPicked', subject: 'grace' }], opened);
    expect(canSave(dialogOf(picked))).toBe(true);
  });

  it('offers only the people it is not shared with yet', () => {
    const state = after([loaded([share()])]);
    expect(pickablePeople(state).map((person) => person.subject)).toEqual(['grace']);
  });

  it('sends what was chosen: who, what they can do, what their asking may change, and until when', () => {
    const state = after([
      loaded(),
      { type: 'shareOpened' },
      { type: 'personPicked', subject: 'grace' },
      { type: 'changesPicked', changes: 'allow' },
      { type: 'expiryPicked', expiry: '7' },
    ]);
    expect(requestOf(dialogOf(state), NOW)).toEqual({
      granteeSubject: 'grace',
      access: 'ask',
      changes: 'allow',
      expiresAt: '2026-12-19T09:00:00.000Z',
    });
  });

  it('asks about changes only of a person who can ask; a manager is sent the careful rule', () => {
    const state = after([
      loaded(),
      { type: 'shareOpened' },
      { type: 'personPicked', subject: 'grace' },
      { type: 'changesPicked', changes: 'allow' },
      { type: 'accessPicked', access: 'manage' },
    ]);
    expect(asksAboutChanges(dialogOf(state))).toBe(false);
    expect(requestOf(dialogOf(state), NOW)).toMatchObject({ access: 'manage', changes: 'ask' });
  });

  it('a saved share closes the dialog and shows in the list', () => {
    const state = after([
      loaded(),
      { type: 'shareOpened' },
      { type: 'personPicked', subject: 'ada' },
      { type: 'saveSent' },
      { type: 'saveAnswered', shares: [share()], error: null },
    ]);
    expect(state.dialog).toBeNull();
    expect(listedShares(state).live.map((row) => row.granteeSubject)).toEqual(['ada']);
  });

  it('a refused share keeps the dialog as it was and says why', () => {
    const state = after([
      loaded(),
      { type: 'shareOpened' },
      { type: 'personPicked', subject: 'ada' },
      { type: 'changesPicked', changes: 'deny' },
      { type: 'saveSent' },
      { type: 'saveAnswered', shares: null, error: 'No such person in this org' },
    ]);
    expect(dialogOf(state)).toMatchObject({
      person: 'ada',
      changes: 'deny',
      saving: false,
      error: 'No such person in this org',
    });
  });

  it('waits for the answer: no second press, and the dialog stays while a save is out', () => {
    const sent = after([
      loaded(),
      { type: 'shareOpened' },
      { type: 'personPicked', subject: 'ada' },
      { type: 'saveSent' },
    ]);
    expect(canSave(dialogOf(sent))).toBe(false);
    expect(after([{ type: 'dialogClosed' }], sent).dialog).not.toBeNull();
    expect(dialogWords(dialogOf(sent)).save).toBe('Sharing…');
  });
});

describe('changing how it is shared with someone', () => {
  const until = '2026-12-20T00:00:00.000Z';

  it('opens on what they have, with the person fixed', () => {
    const state = after([
      loaded([share({ changes: 'deny', expiresAt: until })]),
      { type: 'changeOpened', shareId: 'share-1' },
      { type: 'personPicked', subject: 'grace' },
    ]);
    expect(dialogOf(state)).toMatchObject({ person: 'ada', access: 'ask', changes: 'deny' });
    expect(dialogWords(dialogOf(state))).toEqual({
      title: 'Change how it is shared',
      save: 'Save',
    });
  });

  it('keeps its end date unless another is chosen', () => {
    const opened = after([
      loaded([share({ expiresAt: until })]),
      { type: 'changeOpened', shareId: 'share-1' },
      { type: 'changesPicked', changes: 'allow' },
    ]);
    expect(expiryChoices(dialogOf(opened))[0]).toEqual({
      value: 'keep',
      label: 'Keep its end date',
    });
    expect(requestOf(dialogOf(opened), NOW)).toMatchObject({ changes: 'allow', expiresAt: until });
    const open = after([{ type: 'expiryPicked', expiry: 'none' }], opened);
    expect(requestOf(dialogOf(open), NOW).expiresAt).toBeNull();
  });

  it('a lapsed share has no end date to keep: changing it shares the bot again', () => {
    const state = after([
      loaded([share({ expiresAt: '2026-12-01T00:00:00.000Z', expired: true })]),
      { type: 'changeOpened', shareId: 'share-1' },
    ]);
    expect(expiryChoices(dialogOf(state)).map((choice) => choice.value)).toEqual([
      'none',
      '1',
      '7',
      '30',
    ]);
    expect(requestOf(dialogOf(state), NOW).expiresAt).toBeNull();
  });
});

describe('the list of who it is shared with', () => {
  it('says what each person can do in a line', () => {
    expect(shareLine({ access: 'manage', changes: 'ask' })).toBe('Can manage it');
    expect(shareLine({ access: 'ask', changes: 'deny' })).toBe('Can ask it · no changes');
    expect(shareLine({ access: 'ask', changes: 'ask' })).toBe('Can ask it · changes ask you first');
    expect(shareLine({ access: 'ask', changes: 'allow' })).toBe('Can ask it · changes allowed');
  });

  it('keeps lapsed shares, under the live ones', () => {
    const state = after([
      loaded([
        share({ id: 'old', expired: true, expiresAt: '2026-12-01T00:00:00.000Z' }),
        share({ id: 'live', granteeSubject: 'grace' }),
      ]),
    ]);
    const listed = listedShares(state);
    expect(listed.live.map((row) => row.id)).toEqual(['live']);
    expect(listed.lapsed.map((row) => row.id)).toEqual(['old']);
  });

  it('a removed share leaves the list; a refused removal keeps it and says why', () => {
    const start = after([loaded([share()])]);
    const removed = after(
      [
        { type: 'removeSent', shareId: 'share-1' },
        { type: 'removeAnswered', shareId: 'share-1', error: null },
      ],
      start
    );
    expect(removed.shares).toEqual([]);
    const refused = after(
      [
        { type: 'removeSent', shareId: 'share-1' },
        { type: 'removeAnswered', shareId: 'share-1', error: 'Not found' },
      ],
      start
    );
    expect(refused.shares).toHaveLength(1);
    expect(refused).toMatchObject({ removing: null, error: 'Not found' });
  });

  it('names a person by name and address, or by what there is', () => {
    expect(personLabel({ name: 'Ada Lovelace', email: 'ada@example.com' })).toBe(
      'Ada Lovelace (ada@example.com)'
    );
    expect(personLabel({ name: null, email: 'ada@example.com' })).toBe('ada@example.com');
    expect(personLabel({ name: null, email: null })).toBe('Someone');
  });

  it('a list that could not be read says why', () => {
    expect(after([{ type: 'loadFailed', message: 'Could not load' }]).loadError).toBe(
      'Could not load'
    );
  });
});
