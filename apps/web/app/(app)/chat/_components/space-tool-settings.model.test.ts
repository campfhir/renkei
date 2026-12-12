import {
  initialSpaceToolSettingsState,
  spacePickerGroups,
  spaceRuleOptions,
  spaceSave,
  spaceToolRows,
  spaceToolSettingsReducer,
  type SpaceToolSettingsAction,
} from './space-tool-settings.model';

const TOOLS = [
  {
    key: 'jira',
    label: 'Jira',
    tools: [
      { name: 'jira_create_issue', label: 'Create an issue' },
      { name: 'jira_search', label: 'Search', read: true },
    ],
  },
  { key: 'outlook', label: 'Outlook', tools: [{ name: 'outlook_send_mail', label: 'Send mail' }] },
];
const answer = (
  settings: { allow: string[]; ask: string[] },
  extra: Record<string, unknown> = {}
) => ({
  settings,
  locked: [],
  tools: TOOLS,
  canEdit: true,
  ...extra,
});
const fold = (...actions: SpaceToolSettingsAction[]) =>
  actions.reduce(spaceToolSettingsReducer, initialSpaceToolSettingsState);

describe('a space’s tool permissions', () => {
  it('lists what asks first, then what is allowed, in the catalog’s words', () => {
    const state = fold({
      type: 'loaded',
      answer: answer({ allow: ['jira_create_issue'], ask: ['jira_search'] }),
    });
    expect(spaceToolRows(state).map((row) => [row.label, row.tag.text])).toEqual([
      ['Search', 'Asks'],
      ['Create an issue', 'Allowed'],
    ]);
  });

  it('an allowed tool the organization locks says it still asks', () => {
    const [row] = spaceToolRows(
      fold({
        type: 'loaded',
        answer: answer(
          { allow: ['outlook_send_mail'], ask: [] },
          { locked: ['outlook_send_mail'] }
        ),
      })
    );
    expect(row.tag.text).toBe('Locked · asks');
  });

  it('someone who can only view sees the rows, every Reset off', () => {
    const rows = spaceToolRows(
      fold({
        type: 'loaded',
        answer: answer({ allow: ['jira_create_issue'], ask: [] }, { canEdit: false }),
      })
    );
    expect(rows.every((row) => row.disabled)).toBe(true);
  });

  it('Set a tool: Allow and Ask for one that acts, Ask alone for one that reads or is locked', () => {
    const loaded: SpaceToolSettingsAction = {
      type: 'loaded',
      answer: answer({ allow: [], ask: [] }, { locked: ['outlook_send_mail'] }),
    };
    const pick = (tool: string) =>
      fold(loaded, { type: 'picker-opened' }, { type: 'picker-select', tool });
    expect(spaceRuleOptions(pick('jira_create_issue')).map((option) => option.label)).toEqual([
      'Allow',
      'Ask',
    ]);
    expect(spaceRuleOptions(pick('jira_search')).map((option) => option.label)).toEqual(['Ask']);
    expect(spaceRuleOptions(pick('outlook_send_mail')).map((option) => option.label)).toEqual([
      'Ask',
    ]);
  });

  it('Save is off until a tool and a choice are picked; a save closes the dialog', () => {
    const open = fold(
      { type: 'loaded', answer: answer({ allow: [], ask: [] }) },
      { type: 'picker-opened' }
    );
    expect(spaceSave(open).disabled).toBe(true);
    const choose: SpaceToolSettingsAction[] = [
      { type: 'picker-select', tool: 'jira_create_issue' },
      { type: 'picker-rule', rule: 'allow' },
    ];
    const picked = choose.reduce(spaceToolSettingsReducer, open);
    expect(spaceSave(picked)).toEqual({ disabled: false, label: 'Save' });
    const saving: SpaceToolSettingsAction[] = [
      { type: 'change-started', tool: 'jira_create_issue' },
      { type: 'change-succeeded', answer: answer({ allow: ['jira_create_issue'], ask: [] }) },
    ];
    const saved = saving.reduce(spaceToolSettingsReducer, picked);
    expect(saved.picker.open).toBe(false);
    expect(spaceToolRows(saved).map((row) => row.name)).toEqual(['jira_create_issue']);
  });

  it('the search narrows by tool or connector', () => {
    const state = fold(
      { type: 'loaded', answer: answer({ allow: [], ask: [] }) },
      { type: 'picker-opened' },
      { type: 'picker-filter', filter: 'outlook' }
    );
    expect(spacePickerGroups(state).map((group) => group.key)).toEqual(['outlook']);
  });
});
