import {
  allBox,
  canResetTools,
  canSaveTools,
  defaultToolsReducer,
  initDefaultTools,
  toolRows,
  toolsOn,
  toolsTally,
  type DefaultToolsAction,
  type ToolOption,
} from './default-tools-form.model';

const option = (key: string, label: string, summary = '', keywords: string[] = []): ToolOption => ({
  key,
  label,
  summary,
  keywords,
  count: 3,
});

const OPTIONS = [
  option('bitbucket', 'Bitbucket', 'Repositories and pull requests.', ['git']),
  option('jira', 'Jira', 'Issues, boards and sprints.', ['tickets']),
  option('confluence', 'Confluence', 'Pages and spaces.', ['wiki']),
  option('outlook', 'Outlook', 'Mail and calendar.', ['email']),
];

function form(
  saved: string[] | null,
  { baseline = ['jira'], locked = [] }: { baseline?: string[]; locked?: string[] } = {}
) {
  return initDefaultTools({ options: OPTIONS, saved, baseline, locked });
}

const after = (state: ReturnType<typeof form>, ...actions: DefaultToolsAction[]) =>
  actions.reduce(defaultToolsReducer, state);

const shown = (state: ReturnType<typeof form>) => toolRows(state).map((row) => row.option.key);

describe('what is on', () => {
  it('shows the built-in default while nothing is saved', () => {
    expect(toolsOn(form(null))).toEqual(['jira']);
    expect(toolsTally(form(null))).toBe('1 of 4 on');
  });

  it('shows the saved default over the built-in one', () => {
    expect(toolsOn(form(['outlook']))).toEqual(['outlook']);
  });

  it('keeps an always-on connector ticked, and it is not a choice', () => {
    const state = form(['outlook'], { locked: ['bitbucket'] });
    expect(toolsOn(state)).toEqual(['bitbucket', 'outlook']);
    expect(toolRows(state)[0]).toMatchObject({ on: true, locked: true });
    expect(toolsOn(after(state, { type: 'toggled', key: 'bitbucket', on: false }))).toContain(
      'bitbucket'
    );
  });

  it('a first tick starts from the built-in default, not from nothing', () => {
    const state = after(form(null), { type: 'toggled', key: 'outlook', on: true });
    expect(toolsOn(state)).toEqual(['jira', 'outlook']);
  });

  it('unticking takes a connector off', () => {
    const state = after(form(['jira', 'outlook']), { type: 'toggled', key: 'jira', on: false });
    expect(toolsOn(state)).toEqual(['outlook']);
  });
});

describe('search', () => {
  it('finds a connector by its name, its description or a keyword, whatever the case', () => {
    expect(shown(after(form(null), { type: 'searched', query: 'CONFL' }))).toEqual(['confluence']);
    expect(shown(after(form(null), { type: 'searched', query: 'calendar' }))).toEqual(['outlook']);
    expect(shown(after(form(null), { type: 'searched', query: 'tickets' }))).toEqual(['jira']);
  });

  it('shows every connector for an empty or blank search', () => {
    expect(shown(after(form(null), { type: 'searched', query: '  ' }))).toHaveLength(4);
  });

  it('shows nothing when nothing matches, and keeps the ticks it hides', () => {
    const state = after(form(['outlook']), { type: 'searched', query: 'zzz' });
    expect(shown(state)).toEqual([]);
    expect(toolsOn(state)).toEqual(['outlook']);
    expect(toolsTally(state)).toBe('1 of 4 on');
  });
});

describe('the box in the header', () => {
  it('says all, some or none of the rows shown', () => {
    expect(allBox(form([]))).toBe('none');
    expect(allBox(form(['jira']))).toBe('some');
    expect(allBox(form(['bitbucket', 'jira', 'confluence', 'outlook']))).toBe('all');
  });

  it('does not count an always-on connector as a choice', () => {
    expect(allBox(form([], { locked: ['bitbucket'] }))).toBe('none');
  });

  it('ticks only the rows the search shows', () => {
    const state = after(
      form(['outlook']),
      { type: 'searched', query: 'wiki' },
      { type: 'allToggled', on: true }
    );
    expect(toolsOn(state)).toEqual(['confluence', 'outlook']);
    expect(allBox(state)).toBe('all');
  });

  it('unticks the rows shown and leaves the hidden and the always-on ones', () => {
    const state = after(
      form(['bitbucket', 'jira', 'outlook'], { locked: ['bitbucket'] }),
      { type: 'searched', query: 'jira' },
      { type: 'allToggled', on: false }
    );
    expect(toolsOn(state)).toEqual(['bitbucket', 'outlook']);
  });
});

describe('saving', () => {
  it('cannot save twice at once, or with nothing connected', () => {
    expect(canSaveTools(form(null))).toBe(true);
    expect(canSaveTools(after(form(null), { type: 'saveStarted' }))).toBe(false);
    expect(
      canSaveTools(initDefaultTools({ options: [], saved: null, baseline: [], locked: [] }))
    ).toBe(false);
  });

  it('offers Reset only once a default is saved', () => {
    const state = after(form(null), { type: 'toggled', key: 'outlook', on: true });
    expect(canResetTools(state)).toBe(false);
    const saved = after(
      state,
      { type: 'saveStarted' },
      { type: 'saveSucceeded', saved: ['jira', 'outlook'] }
    );
    expect(canResetTools(saved)).toBe(true);
    expect(saved.status).toBe('saved');
  });

  it('a reset goes back to the built-in default', () => {
    const state = after(form(['outlook']), { type: 'saveStarted' }, { type: 'resetSucceeded' });
    expect(toolsOn(state)).toEqual(['jira']);
    expect(canResetTools(state)).toBe(false);
  });

  it('a refused save keeps the ticks and says it failed', () => {
    const state = after(
      form(null),
      { type: 'toggled', key: 'outlook', on: true },
      { type: 'saveStarted' },
      { type: 'saveFailed' }
    );
    expect(toolsOn(state)).toEqual(['jira', 'outlook']);
    expect(state.status).toBe('failed');
  });

  it('a change after a save takes "Saved." away', () => {
    const state = after(
      form(null),
      { type: 'saveStarted' },
      { type: 'saveSucceeded', saved: ['jira'] },
      { type: 'toggled', key: 'outlook', on: true }
    );
    expect(state.status).toBe('idle');
  });
});
