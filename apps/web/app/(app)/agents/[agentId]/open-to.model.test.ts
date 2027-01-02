import {
  canSave,
  initOpenTo,
  isChanged,
  openToLine,
  openToReducer,
  saveRequestOf,
  type OpenToAction,
  type OpenToState,
} from './open-to.model';

const after = (state: OpenToState, ...actions: OpenToAction[]): OpenToState =>
  actions.reduce(openToReducer, state);

const nobody = initOpenTo({ subjects: [], roleIds: [] });
const some = initOpenTo({ subjects: ['ada'], roleIds: ['Support'] });

describe('who an organization’s bot is open to', () => {
  it('starts as the server holds it, with nothing to save', () => {
    expect(isChanged(some)).toBe(false);
    expect(canSave(some)).toBe(false);
  });

  it('says nobody but the admins until somebody is named', () => {
    expect(openToLine(nobody)).toBe('Nobody yet: only admins can ask it.');
    expect(openToLine(some)).toBe('Open to 1 person and everyone with one role.');
    expect(openToLine(initOpenTo({ subjects: ['ada', 'bo'], roleIds: [] }))).toBe(
      'Open to 2 people.'
    );
  });

  it('naming a person or a role is a change to save, and the line still says what is held', () => {
    const named = after(nobody, { type: 'peoplePicked', subjects: ['ada'] });
    expect(canSave(named)).toBe(true);
    expect(openToLine(named)).toBe('Nobody yet: only admins can ask it.');
    expect(canSave(after(nobody, { type: 'rolesPicked', roleIds: ['Support'] }))).toBe(true);
  });

  it('taking the change back leaves nothing to save, whatever order the names are in', () => {
    const two = initOpenTo({ subjects: ['ada', 'bo'], roleIds: [] });
    const reordered = after(two, { type: 'peoplePicked', subjects: ['bo', 'ada'] });
    expect(canSave(reordered)).toBe(false);
  });

  it('Save sends the whole list to the bot’s audience', () => {
    const named = after(some, { type: 'peoplePicked', subjects: ['ada', 'bo'] });
    expect(saveRequestOf('bot-1', named)).toEqual({
      url: '/api/agents/bot-1/audience',
      body: { subjects: ['ada', 'bo'], roleIds: ['Support'] },
    });
  });

  it('is off while a save is on its way', () => {
    const saving = after(
      nobody,
      { type: 'peoplePicked', subjects: ['ada'] },
      { type: 'saveStarted' }
    );
    expect(canSave(saving)).toBe(false);
  });

  it('a save that went through becomes what is held, and says so until the next edit', () => {
    const saved = after(
      nobody,
      { type: 'peoplePicked', subjects: ['ada'] },
      { type: 'saveStarted' },
      { type: 'saved', audience: { subjects: ['ada'], roleIds: [] } }
    );
    expect(saved).toMatchObject({ saving: false, justSaved: true, error: null });
    expect(canSave(saved)).toBe(false);
    expect(openToLine(saved)).toBe('Open to 1 person.');
    expect(after(saved, { type: 'rolesPicked', roleIds: ['Support'] }).justSaved).toBe(false);
  });

  it('a refused save keeps what was picked and shows why, until the next edit', () => {
    const refused = after(
      nobody,
      { type: 'peoplePicked', subjects: ['ada'] },
      { type: 'saveStarted' },
      { type: 'saveFailed', message: 'Only an admin can do that.' }
    );
    expect(refused).toMatchObject({ subjects: ['ada'], saving: false });
    expect(refused.error).toBe('Only an admin can do that.');
    expect(canSave(refused)).toBe(true);
    expect(after(refused, { type: 'peoplePicked', subjects: [] }).error).toBeNull();
  });
});
