import {
  INITIAL_POWERBI_SETUP,
  canSave,
  droppedScopes,
  firstSentence,
  groupRows,
  powerbiSetupReducer,
  registrationSummary,
  saveBody,
  scopeCount,
  scopesNeeded,
  scopesToCopy,
  toolCount,
  toolDetail,
  type PowerBiSetupAction,
  type PowerBiSetupConfig,
  type SetupTool,
} from './powerbi-setup.model';

const P = 'https://analysis.windows.net/powerbi/api/';
const SIGN_IN = 'openid profile email offline_access';

const tool = (name: string, group: string, scopes: string[], defaultOn = true): SetupTool => ({
  name,
  description: `Does ${name}. And more besides.`,
  group,
  scopes,
  defaultOn,
});

const TOOLS = [
  tool('check_access', 'reports', []),
  tool('list_reports', 'reports', ['Workspace.Read.All', 'Report.Read.All']),
  tool('get_layout', 'reports', ['Workspace.Read.All', 'Report.Read.All', 'Report.ReadWrite.All']),
  tool('list_dashboards', 'dashboards', ['Workspace.Read.All', 'Dashboard.Read.All']),
  tool('query_model', 'models', ['Workspace.Read.All', 'Dataset.Read.All'], false),
];

const GROUPS = [
  { id: 'reports', label: 'Reports', flag: null },
  { id: 'dashboards', label: 'Dashboards', flag: null },
  { id: 'apps', label: 'Apps', flag: null },
  { id: 'models', label: 'Semantic models', flag: 'Returns rows of data' },
];

const config = (patch: Partial<PowerBiSetupConfig> = {}): PowerBiSetupConfig => ({
  configured: false,
  enabled: false,
  clientId: null,
  directoryTenantId: null,
  scopes: null,
  hasClientSecret: false,
  tools: TOOLS,
  disabledTools: [],
  ...patch,
});

const saved = (patch: Partial<PowerBiSetupConfig> = {}) =>
  config({
    configured: true,
    enabled: true,
    clientId: '7c1e0f52-aaaa-bbbb-cccc-dddddddd22aa',
    directoryTenantId: 'dir',
    hasClientSecret: true,
    scopes: `${P}Workspace.Read.All ${P}Report.Read.All ${P}Report.ReadWrite.All ${P}Dashboard.Read.All ${SIGN_IN}`,
    ...patch,
  });

const after = (...actions: PowerBiSetupAction[]) =>
  actions.reduce(powerbiSetupReducer, INITIAL_POWERBI_SETUP);

const names = (rows: { name: string }[]) => rows.map((row) => row.name);

describe('Power BI setup', () => {
  describe('which tools are on', () => {
    it('a registration never saved starts with the data tools off and its fields open', () => {
      const state = after({ type: 'loaded', config: config() });
      expect(toolCount(state)).toBe('4 of 5 on');
      expect(state.on.has('query_model')).toBe(false);
      expect(state.editing).toBe(true);
      expect(state.enabled).toBe(true);
    });

    it('a saved one shows the tools switched off as off, and its fields folded away', () => {
      const state = after({ type: 'loaded', config: saved({ disabledTools: ['get_layout'] }) });
      expect([...state.on]).toEqual(['check_access', 'list_reports', 'list_dashboards']);
      expect(state.editing).toBe(false);
    });

    it('a tool whose scopes the stored ceiling leaves out shows as off', () => {
      const state = after({
        type: 'loaded',
        config: saved({ scopes: `${P}Workspace.Read.All ${P}Report.Read.All ${SIGN_IN}` }),
      });
      expect([...state.on]).toEqual(['check_access', 'list_reports']);
    });

    it('a group’s box turns all its tools on or off, and shows neither when they differ', () => {
      const loaded = after({ type: 'loaded', config: config() });
      const reports = (state: typeof loaded) => groupRows(state, GROUPS)[0];
      expect(reports(loaded)).toMatchObject({ all: true, some: false });

      const one = powerbiSetupReducer(loaded, {
        type: 'toolToggled',
        name: 'get_layout',
        on: false,
      });
      expect(reports(one)).toMatchObject({ all: false, some: true });

      const none = powerbiSetupReducer(one, { type: 'groupToggled', group: 'reports', on: false });
      expect(reports(none)).toMatchObject({ all: false, some: false });
      expect(toolCount(none)).toBe('1 of 5 on');

      const all = powerbiSetupReducer(none, { type: 'groupToggled', group: 'reports', on: true });
      expect(reports(all).tools.every((row) => row.on)).toBe(true);
    });

    it('lists only groups that have tools, each tool by its first sentence', () => {
      const rows = groupRows(after({ type: 'loaded', config: config() }), GROUPS);
      expect(rows.map((row) => row.id)).toEqual(['reports', 'dashboards', 'models']);
      expect(rows[0].tools[1]).toEqual({
        name: 'list_reports',
        summary: 'Does list_reports.',
        on: true,
      });
      expect(rows[2].flag).toBe('Returns rows of data');
    });

    it('a first sentence stops at the first full stop, or is the whole text', () => {
      expect(firstSentence('One report: its pages. More.')).toBe('One report: its pages.');
      expect(firstSentence('No stop here')).toBe('No stop here');
    });
  });

  describe('the scopes that follow', () => {
    it('are those the tools left on ask for, once each, with how many tools use each', () => {
      const state = after({ type: 'loaded', config: config() });
      expect(scopesNeeded(state, { 'Report.ReadWrite.All': 'Only reads.' })).toEqual([
        { name: 'Workspace.Read.All', usedBy: 'used by 3 tools', note: null },
        { name: 'Report.Read.All', usedBy: 'used by 2 tools', note: null },
        { name: 'Report.ReadWrite.All', usedBy: 'used by 1 tool', note: 'Only reads.' },
        { name: 'Dashboard.Read.All', usedBy: 'used by 1 tool', note: null },
      ]);
      expect(scopeCount(state)).toBe('4 to add in Entra, under Power BI Service');
      expect(scopesToCopy(state)).toBe(
        'Workspace.Read.All\nReport.Read.All\nReport.ReadWrite.All\nDashboard.Read.All'
      );
    });

    it('turning a tool on adds its scope; turning the last user of one off drops it', () => {
      const state = after(
        { type: 'loaded', config: config() },
        { type: 'toolToggled', name: 'query_model', on: true },
        { type: 'toolToggled', name: 'get_layout', on: false }
      );
      expect(names(scopesNeeded(state))).toEqual([
        'Workspace.Read.All',
        'Report.Read.All',
        'Dashboard.Read.All',
        'Dataset.Read.All',
      ]);
    });

    it('no tools on needs no scopes', () => {
      const state = after(
        { type: 'loaded', config: config() },
        { type: 'groupToggled', group: 'reports', on: false },
        { type: 'groupToggled', group: 'dashboards', on: false }
      );
      expect(scopesNeeded(state)).toEqual([]);
    });

    it('a stored scope nothing needs any more can be removed from the app; sign-in never is', () => {
      const state = after(
        { type: 'loaded', config: saved() },
        { type: 'toolToggled', name: 'get_layout', on: false },
        { type: 'toolToggled', name: 'list_dashboards', on: false }
      );
      expect(droppedScopes(state)).toEqual(['Report.ReadWrite.All', 'Dashboard.Read.All']);
      expect(droppedScopes(after({ type: 'loaded', config: saved() }))).toEqual([]);
      expect(droppedScopes(after({ type: 'loaded', config: config() }))).toEqual([]);
    });
  });

  describe('a tool’s dialog', () => {
    it('says what the tool does and who else stands on each of its scopes', () => {
      const state = after(
        { type: 'loaded', config: config() },
        { type: 'toolOpened', name: 'get_layout' }
      );
      expect(toolDetail(state)).toEqual({
        name: 'get_layout',
        description: 'Does get_layout. And more besides.',
        on: true,
        scopes: [
          { name: 'Workspace.Read.All', sharing: 'also needed by 2 other tools' },
          { name: 'Report.Read.All', sharing: 'also needed by 1 other tool' },
          { name: 'Report.ReadWrite.All', sharing: 'only this tool needs it' },
        ],
      });
    });

    it('counts only tools that are on, and closes', () => {
      const state = after(
        { type: 'loaded', config: config() },
        { type: 'toolToggled', name: 'list_reports', on: false },
        { type: 'toolOpened', name: 'get_layout' }
      );
      expect(toolDetail(state)?.scopes[1].sharing).toBe('only this tool needs it');
      expect(toolDetail(powerbiSetupReducer(state, { type: 'toolClosed' }))).toBeNull();
    });
  });

  describe('the app registration', () => {
    it('reads as a short client id and whether a secret is stored', () => {
      expect(registrationSummary(after({ type: 'loaded', config: saved() }))).toBe(
        'Client 7c1e0f52…22aa · secret stored'
      );
      expect(registrationSummary(after({ type: 'loaded', config: config() }))).toBe(
        'Not set up yet'
      );
    });

    it('opens and folds away once saved; before that it stays open', () => {
      const stored = after({ type: 'loaded', config: saved() }, { type: 'editingToggled' });
      expect(stored.editing).toBe(true);
      const fresh = after({ type: 'loaded', config: config() }, { type: 'editingToggled' });
      expect(fresh.editing).toBe(true);
    });
  });

  describe('Save', () => {
    const filled: PowerBiSetupAction = {
      type: 'edited',
      patch: { clientId: ' c ', directoryTenantId: ' d ', clientSecret: ' s ' },
    };

    it('is off until the two ids and a secret are given; a stored secret is enough', () => {
      const fresh = after({ type: 'loaded', config: config() });
      expect(canSave(fresh)).toBe(false);
      expect(canSave(powerbiSetupReducer(fresh, filled))).toBe(true);
      expect(canSave(after({ type: 'loaded', config: saved() }))).toBe(true);
      expect(canSave(after({ type: 'loaded', config: saved() }, { type: 'saving' }))).toBe(false);
    });

    it('sends the tools switched off, never a ceiling, and the secret only when typed', () => {
      const state = after({ type: 'loaded', config: config() }, filled, {
        type: 'toolToggled',
        name: 'get_layout',
        on: false,
      });
      expect(saveBody(state)).toEqual({
        clientId: 'c',
        directoryTenantId: 'd',
        clientSecret: 's',
        enabled: true,
        disabledTools: ['get_layout', 'query_model'],
      });
      expect(saveBody(after({ type: 'loaded', config: saved() }))).not.toHaveProperty(
        'clientSecret'
      );
    });

    it('a save blanks the secret, folds the fields away and says Saved; a change takes Saved off', () => {
      const done = after(
        { type: 'loaded', config: config() },
        filled,
        { type: 'saving' },
        {
          type: 'saved',
        }
      );
      expect(done).toMatchObject({
        busy: false,
        notice: 'Saved',
        clientSecret: '',
        editing: false,
      });
      const changed = powerbiSetupReducer(done, {
        type: 'toolToggled',
        name: 'get_layout',
        on: false,
      });
      expect(changed.notice).toBeNull();
    });

    it('a refused save keeps everything as typed and shows why', () => {
      const failed = after(
        { type: 'loaded', config: config() },
        filled,
        { type: 'saving' },
        {
          type: 'saveFailed',
          error: 'Could not store connector config',
        }
      );
      expect(failed).toMatchObject({
        busy: false,
        error: 'Could not store connector config',
        clientSecret: ' s ',
        editing: true,
      });
    });

    it('the reload after a save keeps the fields as the person left them', () => {
      const state = after(
        { type: 'loaded', config: saved() },
        { type: 'editingToggled' },
        { type: 'loaded', config: saved() }
      );
      expect(state.editing).toBe(true);
    });
  });
});
