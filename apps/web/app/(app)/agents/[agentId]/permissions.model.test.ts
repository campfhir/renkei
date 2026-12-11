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
  initPermissions,
  offeredToBot,
  overCapMessage,
  permissionTree,
  permissionsReducer,
  policyNote,
  refusalLines,
  saveBody,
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

const start = (more: Partial<PermissionsProps> = {}): PermissionsState =>
  initPermissions({ catalog: CATALOG, tools: [], allowedActions: [], lockedTools: [], ...more });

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
  it('lists one row per connector by name, with how much of it is on', () => {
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
  it('Look only turns every look-up on and every change off', () => {
    const state = run(
      [{ type: 'presetChosen', connector: 'microsoft', preset: 'look' }],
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
    expect(connector(state, 'microsoft').preset).toBe('look');
  });

  it('Look, and ask before changing turns everything on, with every change asking first', () => {
    const state = run([{ type: 'presetChosen', connector: 'microsoft', preset: 'look-ask' }]);
    expect(group(state, 'microsoft:read').level).toBe('allowed');
    expect(group(state, 'microsoft:email').level).toBe('ask');
    expect(group(state, 'microsoft:meeting').level).toBe('ask');
    expect(connector(state, 'microsoft').preset).toBe('look-ask');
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
    const preset = run([{ type: 'presetChosen', connector: 'microsoft', preset: 'look-ask' }]);
    expect(connector(preset, 'microsoft').presets.map((entry) => entry.label)).toEqual([
      'Off',
      'Look only',
      'Look, and ask before changing',
    ]);
    const custom = run([{ type: 'toolSet', name: 'outlook_send_mail', level: 'allowed' }], preset);
    expect(connector(custom, 'microsoft').preset).toBe('custom');
    expect(connector(custom, 'microsoft').presets.map((entry) => entry.label)).toContain('Custom');
    // Choosing Custom is choosing what is already there.
    expect(run([{ type: 'presetChosen', connector: 'microsoft', preset: 'custom' }], custom)).toBe(
      custom
    );
  });

  it('offers no "Look only" where there is nothing to look up, and nothing to ask where nothing changes', () => {
    const state = start({
      catalog: [
        tool('zoom_list', 'read', 'List meetings', 'zoom'),
        tool('card_make', 'act', 'Make a card', 'cards'),
      ],
    });
    expect(connector(state, 'zoom').presets.map((entry) => entry.label)).toEqual([
      'Off',
      'Look only',
    ]);
    expect(connector(state, 'cards').presets.map((entry) => entry.label)).toEqual([
      'Off',
      'Ask before changing',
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
    const state = run([{ type: 'presetChosen', connector: 'microsoft', preset: 'look-ask' }]);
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
        { type: 'presetChosen', connector: 'jira', preset: 'look-ask' },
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
      [{ type: 'presetChosen', connector: 'jira', preset: 'look' }],
      start({ catalog: many })
    );
    expect(overCapMessage(state)).toBe(
      'A bot can have at most 60 things it can do; this would be 72. Turn some off.'
    );
    expect(canSave(state)).toBe(false);
  });

  it('saves again once enough is turned off', () => {
    const over = run(
      [{ type: 'presetChosen', connector: 'jira', preset: 'look' }],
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

  it('are listed apart and kept exactly as they were by a save', () => {
    const state = run([{ type: 'toolSet', name: 'jira_search', level: 'allowed' }], withGone());
    expect(permissionTree(state).unavailable).toEqual([
      { name: 'zoom_old_read', kept: true },
      { name: 'zoom_old_act', kept: true },
    ]);
    const body = saveBody(state, AGENT);
    expect(body.tools).toEqual([
      'zoom_old_read',
      'outlook_search_mail',
      'zoom_old_act',
      'jira_search',
    ]);
    expect(body.allowedActions).toEqual(['zoom_old_act']);
  });

  it('go only when the person turns them off, which is a change like any other', () => {
    const state = run([{ type: 'unavailableSet', name: 'zoom_old_act', keep: false }], withGone());
    expect(changesLine(state)).toBe('1 change');
    expect(permissionTree(state).unavailable[1]).toEqual({ name: 'zoom_old_act', kept: false });
    const body = saveBody(state, AGENT);
    expect(body.tools).toEqual(['zoom_old_read', 'outlook_search_mail']);
    expect(body.allowedActions).toEqual([]);
  });

  it('can be put back before saving', () => {
    const state = run(
      [
        { type: 'unavailableSet', name: 'zoom_old_act', keep: false },
        { type: 'unavailableSet', name: 'zoom_old_act', keep: true },
      ],
      withGone()
    );
    expect(changeCount(state)).toBe(0);
  });

  it('count toward the most a bot can have', () => {
    const state = start({
      tools: Array.from({ length: MAX_AGENT_TOOLS + 1 }, (_, index) => `gone_${index}`),
    });
    expect(overCapMessage(state)).toContain('this would be 61');
  });
});

describe('opening and searching', () => {
  it('starts with everything shut, and opens a connector, then a kind, on its own', () => {
    expect(connector(start(), 'microsoft').open).toBe(false);
    const state = run([
      { type: 'connectorToggled', connector: 'microsoft' },
      { type: 'groupToggled', group: 'microsoft:email' },
    ]);
    expect(connector(state, 'microsoft').open).toBe(true);
    expect(connector(state, 'jira').open).toBe(false);
    expect(group(state, 'microsoft:email').open).toBe(true);
    expect(group(state, 'microsoft:read').open).toBe(false);
    expect(
      connector(run([{ type: 'connectorToggled', connector: 'microsoft' }], state), 'microsoft')
        .open
    ).toBe(false);
  });

  it('a search lists only the tools whose name matches, opened, across connectors', () => {
    const state = run([{ type: 'searchChanged', value: '  SEARCH ' }]);
    const tree = permissionTree(state);
    expect(tree.searching).toBe(true);
    expect(
      tree.connectors.flatMap((node) =>
        node.groups.flatMap((entry) => entry.tools.map((t) => t.name))
      )
    ).toEqual(['jira_search', 'outlook_search_mail']);
    expect(
      tree.connectors.every((node) => node.open && node.groups.every((entry) => entry.open))
    ).toBe(true);
  });

  it('a search does not change what the counts say', () => {
    const state = run(
      [{ type: 'searchChanged', value: 'send' }],
      start({ tools: ['outlook_get_message'] })
    );
    expect(connector(state, 'microsoft').countLine).toBe('1 of 6 things it can do');
  });
});

describe('what the organization requires', () => {
  it('is said once, and only when it changes what Allowed means', () => {
    expect(policyNote('off')).toBeNull();
    expect(policyNote('all')).toContain('Allowed works like Ask first');
    expect(policyNote('externally_triggered')).toContain('still asks first');
  });
});
