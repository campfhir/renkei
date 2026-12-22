import {
  briefingAdminReducer,
  canSave,
  connectorsEnabled,
  initBriefingAdmin,
  isDirty,
  isRewritten,
  modelChoices,
  parseView,
  refusalWords,
  saveRequest,
  tooLong,
  type BriefingAdminAction,
  type BriefingAdminView,
} from './briefing-admin.model';

const VIEW: BriefingAdminView = {
  enabled: true,
  modelId: null,
  models: [
    { id: 'm-fast', label: 'Fast', isDefault: true },
    { id: 'm-smart', label: 'Smart', isDefault: false },
  ],
  connectors: [
    {
      key: 'jira',
      name: 'Jira',
      holds: 'work items',
      allowed: true,
      lookFor: null,
      builtInLookFor: 'What moved.',
    },
    {
      key: 'zoom',
      name: 'Zoom',
      holds: 'meetings',
      allowed: true,
      lookFor: 'Only decisions.',
      builtInLookFor: 'Meetings with notes.',
    },
  ],
};

const after = (...actions: BriefingAdminAction[]) =>
  actions.reduce(briefingAdminReducer, initBriefingAdmin(VIEW));

describe('the admin briefing settings', () => {
  it('shows each connector’s box with the words its digest is told: the organization’s, or the built-in ones', () => {
    const state = after();
    expect(state.drafts.jira.words).toBe('What moved.');
    expect(state.drafts.zoom.words).toBe('Only decisions.');
    expect(isRewritten(state, 'jira')).toBe(false);
    expect(isRewritten(state, 'zoom')).toBe(true);
  });

  it('has nothing to save until something changes, or once it is changed back', () => {
    expect(canSave(after())).toBe(false);
    expect(canSave(after({ type: 'allowedSet', key: 'jira', on: false }))).toBe(true);
    expect(
      isDirty(
        after(
          { type: 'allowedSet', key: 'jira', on: false },
          { type: 'allowedSet', key: 'jira', on: true }
        )
      )
    ).toBe(false);
  });

  it('sends only what changed', () => {
    expect(
      saveRequest(
        after(
          { type: 'enabledSet', on: false },
          { type: 'allowedSet', key: 'jira', on: false },
          { type: 'wordsTyped', key: 'jira', words: '  Only what is blocked.  ' }
        )
      )
    ).toEqual({
      enabled: false,
      connectors: { jira: { allowed: false, lookFor: 'Only what is blocked.' } },
    });
  });

  it('putting the built-in words back, or emptying the box, takes the organization’s words away', () => {
    expect(saveRequest(after({ type: 'wordsReset', key: 'zoom' }))).toEqual({
      connectors: { zoom: { lookFor: null } },
    });
    expect(saveRequest(after({ type: 'wordsTyped', key: 'zoom', words: '   ' }))).toEqual({
      connectors: { zoom: { lookFor: null } },
    });
    // Typing the built-in words into a box that held them changes nothing.
    expect(isDirty(after({ type: 'wordsTyped', key: 'jira', words: 'What moved. ' }))).toBe(false);
  });

  it('refuses words that run past the limit, naming the connector', () => {
    const state = after({ type: 'wordsTyped', key: 'zoom', words: 'x'.repeat(2001) });
    expect(tooLong(state)).toBe('Zoom');
    expect(canSave(state)).toBe(false);
  });

  it('settles the connectors only while briefings are on, and keeps what was typed', () => {
    const off = after(
      { type: 'wordsTyped', key: 'jira', words: 'Only what is blocked.' },
      { type: 'enabledSet', on: false }
    );
    expect(connectorsEnabled(off)).toBe(false);
    expect(off.drafts.jira.words).toBe('Only what is blocked.');
  });

  it('a save redraws from what the server stored', () => {
    const stored: BriefingAdminView = {
      ...VIEW,
      connectors: [{ ...VIEW.connectors[0], allowed: false }, VIEW.connectors[1]],
    };
    const state = after(
      { type: 'allowedSet', key: 'jira', on: false },
      { type: 'sent' },
      { type: 'stored', view: stored }
    );
    expect(state.status).toBe('saved');
    expect(state.drafts.jira.allowed).toBe(false);
    expect(canSave(state)).toBe(false);
  });

  it('a refused save keeps what was typed and says why', () => {
    const state = after(
      { type: 'wordsTyped', key: 'jira', words: 'Only what is blocked.' },
      { type: 'sent' },
      { type: 'failed', problem: 'Could not save the briefing settings' }
    );
    expect(state.problem).toBe('Could not save the briefing settings');
    expect(state.drafts.jira.words).toBe('Only what is blocked.');
    expect(canSave(state)).toBe(true);
  });

  it('cannot save while a save is on its way', () => {
    expect(canSave(after({ type: 'enabledSet', on: false }, { type: 'sent' }))).toBe(false);
  });
});

describe('the server’s answer', () => {
  it('is read as the settings, a malformed connector dropped', () => {
    expect(parseView({ enabled: false, connectors: [VIEW.connectors[0], { key: 'x' }] })).toEqual({
      enabled: false,
      modelId: null,
      models: [],
      connectors: [VIEW.connectors[0]],
    });
    expect(parseView({ error: 'no' })).toBeNull();
  });

  it('gives its refusal words, or plain ones', () => {
    expect(refusalWords({ error: 'allowed must be true or false' })).toBe(
      'allowed must be true or false'
    );
    expect(refusalWords(null)).toBe('Could not save.');
  });
});

describe('the model briefings are written with', () => {
  it('is the organization’s default until one is picked, and the default is named', () => {
    expect(modelChoices(VIEW)).toEqual([
      { value: '', label: 'Organization default (Fast)' },
      { value: 'm-fast', label: 'Fast' },
      { value: 'm-smart', label: 'Smart' },
    ]);
  });

  it('is sent alone when it alone changed, and not when it is changed back', () => {
    const picked = after({ type: 'modelPicked', value: 'm-smart' });
    expect(saveRequest(picked)).toEqual({ modelId: 'm-smart' });
    expect(canSave(briefingAdminReducer(picked, { type: 'modelPicked', value: '' }))).toBe(false);
    const stored = initBriefingAdmin({ ...VIEW, modelId: 'm-smart' });
    expect(saveRequest(briefingAdminReducer(stored, { type: 'modelPicked', value: '' }))).toEqual({
      modelId: null,
    });
  });
});
