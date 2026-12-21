/**
 * What the "What it may do" tab does (permissions.model.ts), as a person
 * using it would describe it. A browser spec is left with only that the
 * tab renders and that one save reaches the server.
 */

import { MAX_AGENT_TOOLS } from '@renkei/agents';
import type { StoredAgent } from '@/lib/agents/store';
import {
  canSave,
  changeCount,
  changesLine,
  exactConnector,
  BROWSER_CAPABILITY,
  addableConnectors,
  browserCapability,
  botConnectors,
  initPermissions,
  offeredToBot,
  onChoices,
  overCapMessage,
  permissionTree,
  permissionsReducer,
  policyNote,
  refusalLines,
  saveBody,
  suggestedConnectors,
  suggestedToConnect,
  watchesOf,
  MAX_SUGGESTIONS,
  type BotJob,
  type CatalogTool,
  type PermissionsAction,
  type PermissionsProps,
  type PermissionsState,
} from './permissions.model';

const tool = (
  name: string,
  kind: 'read' | 'act',
  title: string | null,
  connector: string | null = 'microsoft'
): CatalogTool => ({ name, connector, kind, title });

/** Outlook: two look-ups, three mail changes, one meeting change; Jira: one of each. */
const CATALOG: CatalogTool[] = [
  tool('outlook_search_mail', 'read', 'Search mail'),
  tool('outlook_get_message', 'read', 'Read a message'),
  tool('outlook_send_mail', 'act', 'Send mail'),
  tool('outlook_reply_message', 'act', 'Reply to a message'),
  tool('outlook_start_bulk_mail_job', 'act', 'Send to many people'),
  tool('outlook_create_event', 'act', 'Create an event'),
  tool('jira_search', 'read', 'Search issues', 'jira'),
  tool('jira_create_issue', 'act', 'Create an issue', 'jira'),
];

/** A bot whose job says nothing that points at a connector. */
const NO_JOB: BotJob = { instructions: '## Goal\n\nBe helpful.', description: null, watches: [] };

const start = (more: Partial<PermissionsProps> = {}): PermissionsState =>
  initPermissions({
    catalog: CATALOG,
    tools: [],
    allowedActions: [],
    lockedTools: [],
    job: NO_JOB,
    ...more,
  });

const run = (actions: PermissionsAction[], from: PermissionsState = start()) =>
  actions.reduce(permissionsReducer, from);

const connector = (state: PermissionsState, key: string) => {
  const found = permissionTree(state).connectors.find((node) => node.key === key);
  if (!found) throw new Error(`no connector ${key}`);
  return found;
};

const group = (state: PermissionsState, key: string) => {
  const found = connector(state, key.split(':')[0] ?? '').groups.find((node) => node.key === key);
  if (!found) throw new Error(`no group ${key}`);
  return found;
};

const levels = (state: PermissionsState, connectorKey: string) =>
  Object.fromEntries(
    connector(state, connectorKey).groups.flatMap((node) =>
      node.tools.map((entry) => [entry.name, entry.level])
    )
  );

const AGENT: StoredAgent = {
  id: 'agent-1',
  name: 'Inbox helper',
  description: null,
  descriptionStatus: 'ok',
  reviewNotes: null,
  instructions: '## Goal\n\nSort the inbox.',
  tools: ['outlook_search_mail', 'outlook_send_mail'],
  revision: 1,
  llmModelId: 'model-1',
  enabled: true,
  guardrails: 'Never delete mail.',
  canAskQuestions: true,
  allowedActions: ['outlook_send_mail'],
  connectorInstances: ['mirth:east'],
  teammates: ['agent-2'],
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  triggers: [],
};

describe('what the tab lists', () => {
  it('lists one card per connector by name, with how much of it is on', () => {
    const state = start({ tools: ['outlook_search_mail', 'jira_search'] });
    const tree = permissionTree(state);
    expect(tree.connectors.map((node) => node.label)).toEqual(['Jira', 'Outlook']);
    expect(connector(state, 'microsoft').countLine).toBe('1 of 6 things it can do');
    expect(connector(state, 'jira').countLine).toBe('1 of 2 things it can do');
  });

  it('puts what a connector looks up first, then each kind of thing it changes', () => {
    expect(connector(start(), 'microsoft').groups.map((node) => node.title)).toEqual([
      'Look things up',
      'Emails',
      'Meetings',
    ]);
  });

  it('keeps a tool that changes many emails at once with the other email tools', () => {
    expect(
      group(start(), 'microsoft:email')
        .tools.map((entry) => entry.name)
        .sort()
    ).toEqual(['outlook_reply_message', 'outlook_send_mail', 'outlook_start_bulk_mail_job']);
  });

  it('gathers changes nobody has described under "Other changes", and connectorless tools under "Other", last', () => {
    const state = start({
      catalog: [
        ...CATALOG,
        tool('outlook_do_something', 'act', null),
        tool('mystery', 'read', null, null),
      ],
    });
    const groups = connector(state, 'microsoft').groups;
    expect(groups[groups.length - 1]?.title).toBe('Other changes');
    // A tool with no title of its own is named from its wire name.
    expect(groups[groups.length - 1]?.tools[0]?.title).toBe('Do something');
    const all = permissionTree(state).connectors;
    expect(all[all.length - 1]?.label).toBe('Other');
  });

  it('shows a tool the bot has as Ask first, one it runs unasked as Allowed, and the rest Off', () => {
    const state = start({
      tools: ['outlook_search_mail', 'outlook_send_mail', 'outlook_reply_message'],
      allowedActions: ['outlook_send_mail'],
    });
    expect(levels(state, 'microsoft')).toEqual({
      outlook_search_mail: 'allowed',
      outlook_get_message: 'off',
      outlook_send_mail: 'allowed',
      outlook_reply_message: 'ask',
      outlook_start_bulk_mail_job: 'off',
      outlook_create_event: 'off',
    });
  });

  it('offers a look-up only Off or Allowed: it never asks', () => {
    expect(group(start(), 'microsoft:read').options).toEqual(['off', 'allowed']);
    expect(group(start(), 'microsoft:read').tools[0]?.options).toEqual(['off', 'allowed']);
    expect(group(start(), 'microsoft:email').options).toEqual(['off', 'ask', 'allowed']);
  });

  it('leaves out what only a card can press', () => {
    const full = { connector: 'microsoft', kind: 'act' as const, title: null };
    expect(
      offeredToBot([
        { ...full, name: 'outlook_send_mail', appOnly: false, previewOf: null },
        { ...full, name: 'outlook_card_button', appOnly: true, previewOf: null },
        {
          ...full,
          name: 'outlook_send_mail_preview',
          appOnly: false,
          previewOf: 'outlook_send_mail',
        },
      ]).map((entry) => entry.name)
    ).toEqual(['outlook_send_mail']);
  });
});

describe('one choice for a whole connector', () => {
  it('Read only turns every look-up on and every change off', () => {
    const state = run(
      [{ type: 'presetChosen', connector: 'microsoft', preset: 'read' }],
      start({
        tools: ['outlook_send_mail'],
        allowedActions: ['outlook_send_mail'],
      })
    );
    expect(levels(state, 'microsoft')).toEqual({
      outlook_search_mail: 'allowed',
      outlook_get_message: 'allowed',
      outlook_send_mail: 'off',
      outlook_reply_message: 'off',
      outlook_start_bulk_mail_job: 'off',
      outlook_create_event: 'off',
    });
    expect(connector(state, 'microsoft').preset).toBe('read');
  });

  it('Ask to modify turns everything on, with every change asking first', () => {
    const state = run([{ type: 'presetChosen', connector: 'microsoft', preset: 'ask' }]);
    expect(group(state, 'microsoft:read').level).toBe('allowed');
    expect(group(state, 'microsoft:email').level).toBe('ask');
    expect(group(state, 'microsoft:meeting').level).toBe('ask');
    expect(connector(state, 'microsoft').preset).toBe('ask');
  });

  it('Off turns all of it off, and touches no other connector', () => {
    const state = run(
      [{ type: 'presetChosen', connector: 'microsoft', preset: 'off' }],
      start({ tools: ['outlook_search_mail', 'outlook_send_mail', 'jira_search'] })
    );
    expect(connector(state, 'microsoft').preset).toBe('off');
    expect(connector(state, 'microsoft').countLine).toBe('0 of 6 things it can do');
    expect(connector(state, 'jira').countLine).toBe('1 of 2 things it can do');
  });

  it('reads Custom once the tools under it match no preset, and offers Custom only then', () => {
    const preset = run([{ type: 'presetChosen', connector: 'microsoft', preset: 'ask' }]);
    expect(connector(preset, 'microsoft').presets.map((entry) => entry.label)).toEqual([
      'Off',
      'Read only',
      'Ask to modify',
      'Automatically modify',
    ]);
    const custom = run([{ type: 'toolSet', name: 'outlook_send_mail', level: 'allowed' }], preset);
    expect(connector(custom, 'microsoft').preset).toBe('custom');
    expect(connector(custom, 'microsoft').presets.map((entry) => entry.label)).toContain('Custom');
    // Choosing Custom is choosing what is already there.
    expect(run([{ type: 'presetChosen', connector: 'microsoft', preset: 'custom' }], custom)).toBe(
      custom
    );
  });

  it('offers no "Read only" where there is nothing to look up, and nothing to ask where nothing changes', () => {
    const state = start({
      catalog: [
        tool('zoom_list', 'read', 'List meetings', 'zoom'),
        tool('card_make', 'act', 'Make a card', 'cards'),
      ],
    });
    expect(connector(state, 'zoom').presets.map((entry) => entry.label)).toEqual([
      'Off',
      'Read only',
    ]);
    expect(connector(state, 'cards').presets.map((entry) => entry.label)).toEqual([
      'Off',
      'Ask to modify',
      'Automatically modify',
    ]);
  });

  it('Automatically modify turns everything on, with no change asking first', () => {
    const state = run([{ type: 'presetChosen', connector: 'microsoft', preset: 'auto' }]);
    expect(new Set(Object.values(levels(state, 'microsoft')))).toEqual(new Set(['allowed']));
    expect(connector(state, 'microsoft').preset).toBe('auto');
    expect(saveBody(state, AGENT).allowedActions).toContain('outlook_send_mail');
  });

  it('Automatically modify leaves a tool the organization requires asking for at Ask first, and still reads as itself', () => {
    const state = run(
      [{ type: 'presetChosen', connector: 'microsoft', preset: 'auto' }],
      start({ lockedTools: ['outlook_send_mail'] })
    );
    expect(levels(state, 'microsoft')).toMatchObject({
      outlook_send_mail: 'ask',
      outlook_reply_message: 'allowed',
    });
    expect(connector(state, 'microsoft').preset).toBe('auto');
  });

  it('offers no "Automatically modify" where the organization requires asking for every change', () => {
    const state = start({
      catalog: [tool('card_make', 'act', 'Make a card', 'cards')],
      lockedTools: ['card_make'],
    });
    expect(connector(state, 'cards').presets.map((entry) => entry.label)).toEqual([
      'Off',
      'Ask to modify',
    ]);
  });
});

describe('one choice for a kind of thing', () => {
  it('sets every tool of that kind and no other', () => {
    const state = run([{ type: 'groupSet', group: 'microsoft:email', level: 'allowed' }]);
    expect(group(state, 'microsoft:email').level).toBe('allowed');
    expect(group(state, 'microsoft:email').countLine).toBe('3 of 3 on');
    expect(group(state, 'microsoft:meeting').level).toBe('off');
    expect(group(state, 'microsoft:read').level).toBe('off');
  });

  it('reads Mixed when its tools differ', () => {
    const state = run([
      { type: 'groupSet', group: 'microsoft:email', level: 'ask' },
      { type: 'toolSet', name: 'outlook_send_mail', level: 'off' },
    ]);
    expect(group(state, 'microsoft:email').level).toBe('mixed');
    expect(group(state, 'microsoft:email').countLine).toBe('2 of 3 on');
  });
});

describe('a tool the organization locks', () => {
  const locked = () => start({ lockedTools: ['outlook_send_mail'] });

  it('cannot be allowed: its control offers Off and Ask first, and says why', () => {
    const entry = group(locked(), 'microsoft:email').tools.find(
      (node) => node.name === 'outlook_send_mail'
    );
    expect(entry?.locked).toBe(true);
    expect(entry?.options).toEqual(['off', 'ask']);
    const forced = run(
      [{ type: 'toolSet', name: 'outlook_send_mail', level: 'allowed' }],
      locked()
    );
    expect(levels(forced, 'microsoft').outlook_send_mail).toBe('ask');
  });

  it('stays at Ask first when its whole kind is allowed', () => {
    const state = run([{ type: 'groupSet', group: 'microsoft:email', level: 'allowed' }], locked());
    expect(levels(state, 'microsoft')).toMatchObject({
      outlook_send_mail: 'ask',
      outlook_reply_message: 'allowed',
    });
    expect(saveBody(state, AGENT).allowedActions).not.toContain('outlook_send_mail');
  });

  it('shows as Ask first even where it was allowed before it was locked, and that is no change', () => {
    const state = start({
      tools: ['outlook_send_mail'],
      allowedActions: ['outlook_send_mail'],
      lockedTools: ['outlook_send_mail'],
    });
    expect(levels(state, 'microsoft').outlook_send_mail).toBe('ask');
    expect(changeCount(state)).toBe(0);
  });
});

describe('the bar of waiting changes', () => {
  it('counts the tools that moved, however few presses moved them', () => {
    const state = run([{ type: 'presetChosen', connector: 'microsoft', preset: 'ask' }]);
    expect(changeCount(state)).toBe(6);
    expect(changesLine(state)).toBe('6 changes');
    expect(canSave(state)).toBe(true);
  });

  it('counts nothing for a tool put back where it was', () => {
    const state = run([
      { type: 'toolSet', name: 'jira_search', level: 'allowed' },
      { type: 'toolSet', name: 'outlook_search_mail', level: 'allowed' },
      { type: 'toolSet', name: 'jira_search', level: 'off' },
    ]);
    expect(changesLine(state)).toBe('1 change');
  });

  it('has nothing to save until something changes', () => {
    expect(changeCount(start())).toBe(0);
    expect(canSave(start())).toBe(false);
  });

  it('Discard puts everything back as it is stored', () => {
    const from = start({ tools: ['outlook_search_mail'] });
    const state = run(
      [
        { type: 'presetChosen', connector: 'microsoft', preset: 'off' },
        { type: 'presetChosen', connector: 'jira', preset: 'ask' },
        { type: 'discarded' },
      ],
      from
    );
    expect(changeCount(state)).toBe(0);
    expect(levels(state, 'microsoft').outlook_search_mail).toBe('allowed');
  });
});

describe('more than a bot can have', () => {
  const many = Array.from({ length: MAX_AGENT_TOOLS + 12 }, (_, index) =>
    tool(`jira_read_${index}`, 'read', `Read ${index}`, 'jira')
  );

  it('says so plainly, with the number, and will not save', () => {
    const state = run(
      [{ type: 'presetChosen', connector: 'jira', preset: 'read' }],
      start({ catalog: many })
    );
    expect(overCapMessage(state)).toBe(
      'A bot can have at most 60 things it can do; this would be 72. Turn some off.'
    );
    expect(canSave(state)).toBe(false);
  });

  it('saves again once enough is turned off', () => {
    const over = run(
      [{ type: 'presetChosen', connector: 'jira', preset: 'read' }],
      start({ catalog: many })
    );
    const fits = many
      .slice(0, 12)
      .reduce(
        (state, entry) =>
          permissionsReducer(state, { type: 'toolSet', name: entry.name, level: 'off' }),
        over
      );
    expect(overCapMessage(fits)).toBeNull();
    expect(canSave(fits)).toBe(true);
  });
});

describe('saving', () => {
  it('sends the bot back whole with only its tools changed', () => {
    const state = run(
      [
        { type: 'toolSet', name: 'outlook_send_mail', level: 'ask' },
        { type: 'toolSet', name: 'outlook_reply_message', level: 'allowed' },
        { type: 'toolSet', name: 'jira_search', level: 'allowed' },
      ],
      start({ tools: AGENT.tools, allowedActions: AGENT.allowedActions })
    );
    expect(saveBody(state, AGENT)).toEqual({
      name: 'Inbox helper',
      instructions: '## Goal\n\nSort the inbox.',
      // What it had, in the order it had it, then what was just turned on.
      tools: ['outlook_search_mail', 'outlook_send_mail', 'outlook_reply_message', 'jira_search'],
      triggers: [],
      enabled: true,
      llmModelId: 'model-1',
      guardrails: 'Never delete mail.',
      canAskQuestions: true,
      // A look-up is never listed here: it has nothing to ask about.
      allowedActions: ['outlook_reply_message'],
      connectorInstances: ['mirth:east'],
      teammates: ['agent-2'],
    });
  });

  it('cannot be sent twice while one is on its way', () => {
    const state = run([
      { type: 'toolSet', name: 'jira_search', level: 'allowed' },
      { type: 'saveSent' },
    ]);
    expect(state.saving).toBe(true);
    expect(canSave(state)).toBe(false);
  });

  it('a refused save keeps the edits and shows why', () => {
    const state = run([
      { type: 'toolSet', name: 'jira_search', level: 'allowed' },
      { type: 'saveSent' },
      { type: 'saveRefused', issues: ['The tool "jira_search" is not available.'] },
    ]);
    expect(state.issues).toEqual(['The tool "jira_search" is not available.']);
    expect(levels(state, 'jira').jira_search).toBe('allowed');
    expect(changeCount(state)).toBe(1);
    expect(canSave(state)).toBe(true);
  });

  it('reads the refusal in the server’s own words, issue by issue', () => {
    expect(
      refusalLines(
        { issues: [{ path: 'tools.0', message: 'First.' }, { message: 'Second.' }] },
        'Request failed (422)'
      )
    ).toEqual(['First.', 'Second.']);
    expect(refusalLines({ error: 'Not found' }, 'Not found')).toEqual(['Not found']);
    expect(refusalLines(null, 'Could not reach the server')).toEqual([
      'Could not reach the server',
    ]);
  });

  it('a save that went through leaves nothing waiting, and the next change counts from it', () => {
    const edited = run([{ type: 'toolSet', name: 'jira_create_issue', level: 'allowed' }]);
    const body = saveBody(edited, AGENT);
    const state = run(
      [
        { type: 'saveSent' },
        { type: 'saved', tools: body.tools, allowedActions: body.allowedActions },
      ],
      edited
    );
    expect(changeCount(state)).toBe(0);
    expect(state.saving).toBe(false);
    expect(levels(state, 'jira').jira_create_issue).toBe('allowed');
    expect(
      changesLine(run([{ type: 'toolSet', name: 'jira_create_issue', level: 'ask' }], state))
    ).toBe('1 change');
  });
});

describe('tools the owner no longer has', () => {
  const withGone = () =>
    start({
      tools: ['zoom_old_read', 'outlook_search_mail', 'zoom_old_act'],
      allowedActions: ['zoom_old_act'],
    });

  it('are listed apart, by name', () => {
    expect(permissionTree(withGone()).unavailable).toEqual(['zoom_old_read', 'zoom_old_act']);
  });

  it('do not by themselves give the person anything to save', () => {
    const state = withGone();
    expect(changeCount(state)).toBe(0);
    expect(canSave(state)).toBe(false);
  });

  it('are left out of the next save, with what they ran without asking', () => {
    const state = run([{ type: 'toolSet', name: 'jira_search', level: 'allowed' }], withGone());
    expect(changesLine(state)).toBe('1 change');
    const body = saveBody(state, AGENT);
    expect(body.tools).toEqual(['outlook_search_mail', 'jira_search']);
    expect(body.allowedActions).toEqual([]);
  });

  it('are gone from the list once that save is stored', () => {
    const edited = run([{ type: 'toolSet', name: 'jira_search', level: 'allowed' }], withGone());
    const body = saveBody(edited, AGENT);
    const state = run(
      [
        { type: 'saveSent' },
        { type: 'saved', tools: body.tools, allowedActions: body.allowedActions },
      ],
      edited
    );
    expect(permissionTree(state).unavailable).toEqual([]);
    expect(changeCount(state)).toBe(0);
  });

  it('do not count toward the most a bot can have', () => {
    const state = start({
      tools: Array.from({ length: MAX_AGENT_TOOLS + 1 }, (_, index) => `gone_${index}`),
    });
    expect(overCapMessage(state)).toBeNull();
  });
});

/** Six connectors, as a person with a lot connected has them. */
const MANY: CatalogTool[] = [
  ...CATALOG,
  tool('zoom_list_recordings', 'read', 'List recordings', 'zoom'),
  tool('salesforce_query', 'read', 'Run a query', 'salesforce'),
  tool('github_create_issue', 'act', 'Create an issue', 'github'),
  tool('confluence_search', 'read', 'Search pages', 'atlassian-confluence'),
];

describe('the order of the cards', () => {
  it('puts the connectors the bot uses first, then the rest, each by name', () => {
    const state = start({ catalog: MANY, tools: ['zoom_list_recordings', 'jira_search'] });
    expect(permissionTree(state).connectors.map((node) => node.label)).toEqual([
      'Jira',
      'Zoom',
      'Confluence',
      'GitHub',
      'Outlook',
      'Salesforce',
    ]);
  });

  it('does not move a card while its change is only waiting, and moves it once saved', () => {
    const before = start({ catalog: MANY, tools: ['jira_search'] });
    const waiting = run(
      [{ type: 'presetChosen', connector: 'salesforce', preset: 'read' }],
      before
    );
    const labels = (state: PermissionsState) =>
      permissionTree(state).connectors.map((node) => node.label);
    expect(labels(waiting)).toEqual(labels(before));
    const saved = run(
      [
        { type: 'saveSent' },
        {
          type: 'saved',
          tools: saveBody(waiting, AGENT).tools,
          allowedActions: saveBody(waiting, AGENT).allowedActions,
        },
      ],
      waiting
    );
    expect(labels(saved).slice(0, 2)).toEqual(['Jira', 'Salesforce']);
  });

  it('keeps tools of no connector last among the ones in use, and last among the rest', () => {
    const catalog = [...CATALOG, tool('mystery', 'read', null, null)];
    const labels = (tools: string[]) =>
      permissionTree(start({ catalog, tools })).connectors.map((node) => node.label);
    expect(labels(['mystery', 'jira_search'])).toEqual(['Jira', 'Other', 'Outlook']);
    expect(labels(['jira_search'])).toEqual(['Jira', 'Outlook', 'Other']);
  });
});

describe('being more exact about one connector', () => {
  it('starts with no dialog open', () => {
    expect(exactConnector(start())).toBeNull();
    expect(permissionTree(start()).connectors.some((node) => node.open)).toBe(false);
  });

  it('opens that connector alone, with every kind and its tools shut', () => {
    const state = run([{ type: 'exactOpened', connector: 'microsoft' }]);
    expect(connector(state, 'microsoft').open).toBe(true);
    expect(connector(state, 'jira').open).toBe(false);
    const exact = exactConnector(state);
    expect(exact?.label).toBe('Outlook');
    expect(exact?.groups.map((node) => node.title)).toEqual([
      'Look things up',
      'Emails',
      'Meetings',
    ]);
    expect(exact?.groups.some((node) => node.open)).toBe(false);
  });

  it('opens a kind to its tools on its own', () => {
    const state = run([
      { type: 'exactOpened', connector: 'microsoft' },
      { type: 'groupToggled', group: 'microsoft:email' },
    ]);
    const open = (from: PermissionsState) =>
      exactConnector(from)
        ?.groups.filter((node) => node.open)
        .map((node) => node.key);
    expect(open(state)).toEqual(['microsoft:email']);
    expect(open(run([{ type: 'groupToggled', group: 'microsoft:email' }], state))).toEqual([]);
  });

  it('shows a choice made in the dialog on the card behind it, and in the bar', () => {
    const state = run([
      { type: 'exactOpened', connector: 'microsoft' },
      { type: 'groupSet', group: 'microsoft:email', level: 'ask' },
    ]);
    expect(exactConnector(state)?.preset).toBe('custom');
    expect(connector(state, 'microsoft').countLine).toBe('3 of 6 things it can do');
    expect(changesLine(state)).toBe('3 changes');
  });

  it('closing it keeps what was chosen there', () => {
    const state = run([
      { type: 'exactOpened', connector: 'microsoft' },
      { type: 'toolSet', name: 'outlook_send_mail', level: 'allowed' },
      { type: 'exactClosed' },
    ]);
    expect(exactConnector(state)).toBeNull();
    expect(connector(state, 'microsoft').open).toBe(false);
    expect(changeCount(state)).toBe(1);
  });

  it('opening another closes the first: one dialog at a time', () => {
    const state = run([
      { type: 'exactOpened', connector: 'microsoft' },
      { type: 'exactOpened', connector: 'jira' },
    ]);
    expect(exactConnector(state)?.label).toBe('Jira');
    expect(connector(state, 'microsoft').open).toBe(false);
  });

  it('shows all of the connector, whatever the search box says', () => {
    const state = run([
      { type: 'searchChanged', value: 'outlook' },
      { type: 'exactOpened', connector: 'microsoft' },
    ]);
    expect(exactConnector(state)?.groups.flatMap((node) => node.tools)).toHaveLength(6);
  });
});

describe('searching', () => {
  it('lists only the tools whose name matches, opened inside their cards, across connectors', () => {
    const state = run([{ type: 'searchChanged', value: '  SEARCH ' }]);
    const tree = permissionTree(state);
    expect(tree.searching).toBe(true);
    expect(
      tree.connectors.flatMap((node) =>
        node.groups.flatMap((entry) => entry.tools.map((t) => t.name))
      )
    ).toEqual(['jira_search', 'outlook_search_mail']);
    expect(
      tree.connectors.every((node) => node.inline && node.groups.every((entry) => entry.open))
    ).toBe(true);
  });

  it('lists a tool whose wire name matches, though its title does not', () => {
    const state = run([{ type: 'searchChanged', value: 'salesforce_q' }], start({ catalog: MANY }));
    const [found] = permissionTree(state).connectors;
    expect(found?.inline).toBe(true);
    expect(found?.groups.flatMap((node) => node.tools.map((t) => t.title))).toEqual([
      'Run a query',
    ]);
  });

  it('leaves out the connectors with nothing that matches', () => {
    const state = run([{ type: 'searchChanged', value: 'recordings' }], start({ catalog: MANY }));
    expect(permissionTree(state).connectors.map((node) => node.label)).toEqual(['Zoom']);
  });

  it('finds a connector by its own name, and draws it as the card it always is', () => {
    const state = run([{ type: 'searchChanged', value: 'sales' }], start({ catalog: MANY }));
    const found = permissionTree(state).connectors;
    expect(found.map((node) => node.label)).toEqual(['Salesforce']);
    expect(found[0]?.inline).toBe(false);
    expect(found[0]?.presets.map((entry) => entry.preset)).toEqual(['off', 'read']);
  });

  it('finds nothing for a word no connector or tool has', () => {
    const tree = permissionTree(run([{ type: 'searchChanged', value: 'zzz' }]));
    expect(tree.connectors).toEqual([]);
    expect(tree.searching).toBe(true);
  });

  it('does not change what the counts say', () => {
    const state = run(
      [{ type: 'searchChanged', value: 'send' }],
      start({ tools: ['outlook_get_message'] })
    );
    expect(connector(state, 'microsoft').countLine).toBe('1 of 6 things it can do');
  });

  it('shows every card again, none listing its tools, once the box is cleared', () => {
    const state = run([
      { type: 'searchChanged', value: 'send' },
      { type: 'searchChanged', value: '' },
    ]);
    const tree = permissionTree(state);
    expect(tree.searching).toBe(false);
    expect(tree.connectors.map((node) => node.inline)).toEqual([false, false]);
  });
});

describe('suggested for this bot', () => {
  const job = (more: Partial<BotJob>): BotJob => ({ ...NO_JOB, ...more });
  const suggested = (state: PermissionsState) =>
    suggestedConnectors(state).map((entry) => [entry.label, entry.reason]);

  it('suggests nothing when its job points at no connector', () => {
    expect(suggestedConnectors(start({ catalog: MANY }))).toEqual([]);
  });

  it('suggests a connector its instructions name, in any case', () => {
    const state = start({
      catalog: MANY,
      job: job({ instructions: 'File a JIRA issue for each request.' }),
    });
    expect(suggested(state)).toEqual([['Jira', 'Its job mentions Jira']]);
  });

  it('reads its description as well as its instructions', () => {
    const state = start({
      catalog: MANY,
      job: job({ description: 'Keeps Salesforce accounts tidy.' }),
    });
    expect(suggested(state)).toEqual([['Salesforce', 'Its job mentions Salesforce']]);
  });

  it('wants the name as a word of its own, not inside another', () => {
    const state = start({
      catalog: MANY,
      job: job({ instructions: 'Summarise each call (zoom), not zoomify.' }),
    });
    expect(suggested(state)).toEqual([['Zoom', 'Its job mentions Zoom']]);
    expect(suggested(start({ catalog: MANY, job: job({ instructions: 'Use zoomify.' }) }))).toEqual(
      []
    );
  });

  it('suggests the mail connector for a job that talks about the inbox', () => {
    const state = start({ job: job({ instructions: 'Sort my inbox every morning.' }) });
    expect(suggested(state)).toEqual([['Outlook', 'Its job mentions “inbox”']]);
  });

  it('takes no hint from a word several connectors answer to', () => {
    // "meetings" is Outlook's and Zoom's alike.
    const state = start({ catalog: MANY, job: job({ instructions: 'Prepare my meetings.' }) });
    expect(suggested(state)).toEqual([]);
  });

  it('suggests the connector one of its watches comes from, and says which watch', () => {
    const watches = watchesOf([
      { draft: { kind: 'event', eventId: 'microsoft/mail.received' } },
      { draft: { kind: 'agent', callerAgentId: 'agent-2' } },
    ]);
    expect(watches).toEqual([{ connector: 'microsoft', label: 'An email arrives' }]);
    const state = start({ job: job({ watches }) });
    expect(suggested(state)).toEqual([['Outlook', 'It watches for when an email arrives']]);
  });

  it('gives the watch as the reason where the instructions name it too, and lists watched ones first', () => {
    const state = start({
      catalog: MANY,
      job: job({
        instructions: 'Read Outlook, then update GitHub and Confluence.',
        watches: [{ connector: 'microsoft', label: 'An email arrives' }],
      }),
    });
    expect(suggested(state)).toEqual([
      ['Outlook', 'It watches for when an email arrives'],
      ['Confluence', 'Its job mentions Confluence'],
      ['GitHub', 'Its job mentions GitHub'],
    ]);
  });

  it('does not suggest one the bot already uses, however little of it', () => {
    const state = start({
      catalog: MANY,
      tools: ['jira_search'],
      job: job({ instructions: 'Use Jira and Zoom.' }),
    });
    expect(suggested(state)).toEqual([['Zoom', 'Its job mentions Zoom']]);
  });

  it('suggests only what its owner has connected', () => {
    const state = start({ job: job({ instructions: 'Post to Salesforce.' }) });
    expect(suggested(state)).toEqual([]);
  });

  it(`suggests at most ${MAX_SUGGESTIONS}`, () => {
    const state = start({
      catalog: MANY,
      job: job({ instructions: 'Jira, Zoom, Salesforce, GitHub, Confluence and Outlook.' }),
    });
    expect(suggestedConnectors(state).map((entry) => entry.label)).toEqual([
      'Confluence',
      'GitHub',
      'Jira',
      'Outlook',
    ]);
  });

  it('one press chooses the most the connector can be on at', () => {
    const state = start({
      catalog: MANY,
      job: job({ instructions: 'Jira and GitHub.' }),
    });
    expect(
      suggestedConnectors(state).map((entry) => [entry.label, entry.preset, entry.presetLabel])
    ).toEqual([
      ['GitHub', 'auto', 'Automatically modify'],
      ['Jira', 'auto', 'Automatically modify'],
    ]);
  });

  it('the press turns the connector on, and the bar appears with it', () => {
    const before = start({ catalog: MANY, job: job({ instructions: 'Triage Jira.' }) });
    const [offer] = suggestedConnectors(before);
    if (!offer) throw new Error('nothing suggested');
    expect(changeCount(before)).toBe(0);
    const state = run(
      [{ type: 'presetChosen', connector: offer.key, preset: offer.preset }],
      before
    );
    expect(connector(state, 'jira').preset).toBe('auto');
    expect(changesLine(state)).toBe('2 changes');
    expect(canSave(state)).toBe(true);
    expect(saveBody(state, AGENT).tools).toContain('jira_search');
  });

  it('stays, marked on, until the save is stored, and is gone after', () => {
    const before = start({ catalog: MANY, job: job({ instructions: 'Triage Jira.' }) });
    const pressed = run([{ type: 'presetChosen', connector: 'jira', preset: 'read' }], before);
    expect(suggestedConnectors(pressed).map((entry) => [entry.label, entry.on])).toEqual([
      ['Jira', true],
    ]);
    const saved = run([{ type: 'saved', tools: ['jira_search'], allowedActions: [] }], pressed);
    expect(suggestedConnectors(saved)).toEqual([]);
  });

  it('Discard takes the press back', () => {
    const before = start({ catalog: MANY, job: job({ instructions: 'Triage Jira.' }) });
    const state = run(
      [{ type: 'presetChosen', connector: 'jira', preset: 'read' }, { type: 'discarded' }],
      before
    );
    expect(suggestedConnectors(state).map((entry) => entry.on)).toEqual([false]);
    expect(changeCount(state)).toBe(0);
  });
});

describe('what the organization requires', () => {
  it('is said once, and only when it changes what Allowed means', () => {
    expect(policyNote('off')).toBeNull();
    expect(policyNote('all')).toContain('Allowed works like Ask first');
    expect(policyNote('externally_triggered')).toContain('still asks first');
  });
});

describe('adding and taking off connectors', () => {
  it('lists only the connectors the bot has; the others are offered under Give it access', () => {
    const state = start({ tools: ['jira_search'] });
    expect(botConnectors(permissionTree(state)).map((node) => node.label)).toEqual(['Jira']);
    expect(addableConnectors(state).map((entry) => entry.label)).toContain('Outlook');
    expect(addableConnectors(state).map((entry) => entry.label)).not.toContain('Jira');
  });

  it('adding one lets the bot modify on its own, and it moves from the offer to the list', () => {
    const state = start({ tools: ['jira_search'] });
    const outlook = addableConnectors(state).find((entry) => entry.label === 'Outlook');
    if (!outlook) throw new Error('Outlook is not offered');
    expect(outlook.preset).toBe('auto');
    const added = permissionsReducer(state, {
      type: 'presetChosen',
      connector: outlook.key,
      preset: outlook.preset,
    });
    expect(botConnectors(permissionTree(added)).map((node) => node.label)).toEqual([
      'Jira',
      'Outlook',
    ]);
    expect(addableConnectors(added).map((entry) => entry.label)).not.toContain('Outlook');
    expect(changeCount(added)).toBeGreaterThan(0);
  });

  it('taking one off leaves the list at once, and Discard brings it back', () => {
    const state = start({ tools: ['jira_search'] });
    const removed = permissionsReducer(state, {
      type: 'presetChosen',
      connector: 'jira',
      preset: 'off',
    });
    expect(botConnectors(permissionTree(removed))).toEqual([]);
    expect(addableConnectors(removed).map((entry) => entry.label)).toContain('Jira');
    const back = permissionsReducer(removed, { type: 'discarded' });
    expect(botConnectors(permissionTree(back)).map((node) => node.label)).toEqual(['Jira']);
  });

  it('Remove in a connector’s dialog takes it off the list and shuts the dialog', () => {
    const open = permissionsReducer(start({ tools: ['jira_search'] }), {
      type: 'exactOpened',
      connector: 'jira',
    });
    expect(exactConnector(open)?.label).toBe('Jira');
    const removed = permissionsReducer(open, { type: 'connectorRemoved', connector: 'jira' });
    expect(exactConnector(removed)).toBeNull();
    expect(botConnectors(permissionTree(removed))).toEqual([]);
    expect(changeCount(removed)).toBeGreaterThan(0);
  });

  it('the dialog finds a connector by name, whatever the tab’s own search says, and forgets what was typed when it closes', () => {
    let state = start({ tools: [] });
    state = permissionsReducer(state, { type: 'searchChanged', value: 'zzz' });
    state = permissionsReducer(state, { type: 'addOpened' });
    expect(state.adding).toBe(true);
    state = permissionsReducer(state, { type: 'addSearchChanged', value: 'outl' });
    expect(addableConnectors(state).map((entry) => entry.label)).toEqual(['Outlook']);
    state = permissionsReducer(state, { type: 'addClosed' });
    expect(state.adding).toBe(false);
    expect(state.addSearch).toBe('');
  });
});

describe('Renkei’s own tools', () => {
  const descriptor = (name: string, kind: 'read' | 'act', connector: string) => ({
    name,
    connector,
    kind,
    title: name,
    appOnly: false,
    previewOf: null,
  });
  const OWN = [
    descriptor('jira_search', 'read', 'jira'),
    descriptor('card_create', 'act', 'cards'),
    descriptor('user_memory_list', 'read', 'user-memory'),
    descriptor('sandbox_read_file', 'read', 'sandbox'),
    descriptor('sandbox_browser_navigate', 'act', 'sandbox'),
    descriptor('sandbox_fetch_page', 'read', 'sandbox'),
    descriptor('log_search', 'read', 'logs'),
    descriptor('agent_create', 'act', 'agents'),
  ];
  const own = (overrides: Parameters<typeof start>[0] = {}) =>
    start({ catalog: offeredToBot(OWN), ...overrides });

  it('are not connectors: what every bot has, and what no bot is offered, are not on the tab at all', () => {
    expect(offeredToBot(OWN).map((entry) => entry.name)).toEqual([
      'jira_search',
      'sandbox_browser_navigate',
      'sandbox_fetch_page',
    ]);
    const state = own({ tools: ['jira_search'] });
    expect(botConnectors(permissionTree(state)).map((node) => node.label)).toEqual(['Jira']);
    expect(addableConnectors(state)).toEqual([]);
  });

  it('the browser is one switch, off until its owner turns it on', () => {
    const state = own();
    expect(offeredToBot(OWN)[1]?.connector).toBe(BROWSER_CAPABILITY);
    expect(browserCapability(state)).toEqual({ offered: true, on: false });
    const on = permissionsReducer(state, { type: 'browserSet', on: true });
    expect(browserCapability(on).on).toBe(true);
    expect(saveBody(on, AGENT).tools).toEqual(['sandbox_browser_navigate', 'sandbox_fetch_page']);
    // On is on without asking.
    expect(saveBody(on, AGENT).allowedActions).toEqual(['sandbox_browser_navigate']);
    const off = permissionsReducer(on, { type: 'browserSet', on: false });
    expect(browserCapability(off).on).toBe(false);
    expect(changeCount(off)).toBe(0);
  });

  it('offers no switch where the owner has no browser', () => {
    expect(browserCapability(start()).offered).toBe(false);
  });

  it('what every bot is given is not drawn, not counted as lost, and goes back as it came', () => {
    const state = own({
      tools: ['jira_search', 'card_create', 'sandbox_read_file'],
      allowedActions: ['card_create'],
    });
    expect(permissionTree(state).unavailable).toEqual([]);
    expect(changeCount(state)).toBe(0);
    expect(saveBody(state, AGENT)).toMatchObject({
      tools: ['jira_search', 'card_create', 'sandbox_read_file'],
      allowedActions: ['card_create'],
    });
  });

  it('a tool no bot is offered that this one still holds is listed as going with the next save', () => {
    const state = own({ tools: ['jira_search', 'log_search'] });
    expect(permissionTree(state).unavailable).toEqual(['log_search']);
    expect(saveBody(state, AGENT).tools).toEqual(['jira_search']);
  });
});

describe('the ways a connector can be on', () => {
  it('are the most careful first, and never Off or Custom', () => {
    expect(
      onChoices({
        presets: [
          { preset: 'off', label: 'Off' },
          { preset: 'read', label: 'Read only' },
          { preset: 'ask', label: 'Ask to modify' },
          { preset: 'custom', label: 'Custom' },
        ],
      }).map((entry) => entry.preset)
    ).toEqual(['read', 'ask']);
  });
});

describe('what a bot’s job mentions that its owner has not connected', () => {
  const OFFERS = [
    { capabilityKey: 'jira', label: 'Jira' },
    { capabilityKey: 'zoom', label: 'Zoom' },
  ];
  const job = (instructions: string, description: string | null = null) => ({
    instructions,
    description,
  });

  it('offers to connect one its instructions name', () => {
    expect(suggestedToConnect(job('Check each invoice against its Jira request.'), OFFERS)).toEqual(
      [{ key: 'jira', label: 'Jira', reason: 'Its job mentions Jira' }]
    );
  });

  it('reads its summary too', () => {
    expect(
      suggestedToConnect(job('Be helpful.', 'Summarises Zoom calls.'), OFFERS).map(
        (offer) => offer.key
      )
    ).toEqual(['zoom']);
  });

  it('offers nothing when the job mentions none of them', () => {
    expect(suggestedToConnect(job('Sort the mail.'), OFFERS)).toEqual([]);
  });

  it('offers nothing there is nothing left to connect', () => {
    expect(suggestedToConnect(job('Triage Jira.'), [])).toEqual([]);
  });
});
