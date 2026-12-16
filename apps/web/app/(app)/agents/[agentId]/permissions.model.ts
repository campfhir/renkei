/**
 * invariant: nothing new is stored for this. A bot keeps a list of the tools it
 * has (`tools`) and, among those that change something, the ones it may run
 * without asking its owner (`allowedActions`). So each tool is Off (not one of
 * its tools), Ask first (one of its tools, and it waits for its owner each
 * time) or Allowed (one of its tools, and it does not wait). A tool that only
 * looks never waits, so it is Off or Allowed. A tool the organization locks
 * always waits, so it is Off or Ask first.
 *
 * why: the edits are kept here until Save. One choice at the top can change
 * thirty tools, and a request per press would save a bot half way through
 * somebody's thinking.
 */

import {
  MAX_AGENT_TOOLS,
  friendlyToolName,
  triggerEventById,
  type TriggerDraft,
} from '@renkei/agents';
import { isRecord, isString } from '@renkei/guards';
import { ACT_OUTCOMES } from '@renkei/tool-outcomes';
import { platformStanding } from '@/lib/agents/platform-tools';
import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';
import { CONNECTOR_CATALOG, connectorEntryFor } from '@/lib/connector-catalog';

export type ToolLevel = 'off' | 'ask' | 'allowed';

export type GroupLevel = ToolLevel | 'mixed';

/**
 * invariant: `custom` is only ever shown, never chosen. It means single tools
 * have been set apart from the rest.
 */
export type Preset = 'off' | 'read' | 'ask' | 'auto' | 'custom';

export type ActApprovalPolicy = 'externally_triggered' | 'all' | 'off';

export interface CatalogTool {
  name: string;
  /** invariant: null for a tool of no known connector. */
  connector: string | null;
  kind: 'read' | 'act';
  title: string | null;
}

export interface BotWatch {
  connector: string;
  /** example: "An email arrives", as its catalog names it. */
  label: string;
}

export interface BotJob {
  instructions: string;
  description: string | null;
  watches: BotWatch[];
}

export interface PermissionsProps {
  /**
   * invariant: the tools the bot's owner, not the viewer, could give it
   * (`offeredToBot`).
   */
  catalog: CatalogTool[];

  tools: string[];

  allowedActions: string[];
  /** invariant: the organization's locked tools always ask. */
  lockedTools: string[];
  job: BotJob;
}

export interface PermissionsState {
  catalog: CatalogTool[];
  lockedTools: string[];
  job: BotJob;
  /** invariant: every count of changes is against this. */
  stored: { tools: string[]; allowedActions: string[] };

  levels: Record<string, ToolLevel>;
  /** invariant: a connector's key; null when no dialog is open. */
  exact: string | null;
  /** invariant: by `GroupNode.key`. */
  openGroups: string[];
  search: string;

  adding: boolean;

  addSearch: string;
  saving: boolean;
  /** invariant: one line each; empty when the last save was not refused. */
  issues: string[];
}

export type PermissionsAction =
  | { type: 'presetChosen'; connector: string; preset: Preset }
  | { type: 'connectorRemoved'; connector: string }
  | { type: 'browserSet'; on: boolean }
  | { type: 'groupSet'; group: string; level: ToolLevel }
  | { type: 'toolSet'; name: string; level: ToolLevel }
  | { type: 'exactOpened'; connector: string }
  | { type: 'exactClosed' }
  | { type: 'addOpened' }
  | { type: 'addClosed' }
  | { type: 'addSearchChanged'; value: string }
  | { type: 'groupToggled'; group: string }
  | { type: 'searchChanged'; value: string }
  | { type: 'discarded' }
  | { type: 'saveSent' }
  | { type: 'saved'; tools: string[]; allowedActions: string[] }
  | { type: 'saveRefused'; issues: string[] };

export interface ToolNode {
  name: string;
  title: string;
  kind: 'read' | 'act';
  level: ToolLevel;

  options: ToolLevel[];
  /** invariant: the organization locks it, so Allowed is not offered. */
  locked: boolean;
}

export interface GroupNode {
  /** invariant: unique on the page: the connector's key and the kind's. */
  key: string;
  title: string;
  kind: 'read' | 'act';
  level: GroupLevel;
  options: ToolLevel[];
  /** example: "2 of 3 on" */
  countLine: string;
  open: boolean;
  tools: ToolNode[];
}

export interface ConnectorNode {
  key: string;
  label: string;
  preset: Preset;
  /** invariant: `custom` is among them only while it shows. */
  presets: { preset: Preset; label: string }[];
  /** example: "12 of 30 things it can do" */
  countLine: string;

  open: boolean;
  /**
   * invariant: true while a search found tools of its own, which are then drawn
   * inside its card. A connector the search found by its own name is drawn as
   * it always is.
   */
  inline: boolean;
  groups: GroupNode[];
}

export interface Suggestion {
  key: string;
  label: string;
  /** example: "Its job mentions Jira", "It watches for when an email arrives". */
  reason: string;
  /** invariant: the most the connector can be on at. */
  preset: Preset;
  presetLabel: string;
  /**
   * invariant: true once the press has been made and the change waits in the
   * bar.
   */
  on: boolean;
}

export interface PermissionsTree {
  connectors: ConnectorNode[];
  /**
   * why: the bot's tools that are not in its owner's catalog any more cannot
   * work, and the server refuses a save that still names one. So every save
   * leaves them out; nothing here is the person's to set.
   */
  unavailable: string[];
  /**
   * why: where a search found tools, only single tools can be set. A choice for
   * a whole kind would also set the tools the search hides.
   */
  searching: boolean;
}

/** why: a nudge, not a second list. */
export const MAX_SUGGESTIONS = 4;

export const OTHER_CONNECTOR = 'other';

const READ_GROUP = 'read';
const OTHER_CHANGES = 'other-changes';

export const LEVEL_LABEL: Record<GroupLevel, string> = {
  off: 'Off',
  ask: 'Ask first',
  allowed: 'Allowed',
  mixed: 'Mixed',
};

/**
 * invariant: not a connector. The tab draws it as one switch, "Browse the web",
 * under the bot's connectors.
 */
export const BROWSER_CAPABILITY = 'renkei-browser';

/**
 * invariant: Renkei's own tools that every bot has, and the ones no bot is
 * offered, are not among them (lib/agents/platform-tools.ts). Nor is a tool
 * only a card's buttons call, or a card that stands in for a tool, because a
 * bot has no card to press.
 *
 * why: trimmed to what the panel reads, since the list is sent to the browser.
 */
export function offeredToBot(
  tools: readonly (CatalogTool & { appOnly: boolean; previewOf: string | null })[]
): CatalogTool[] {
  return tools.flatMap(({ name, connector, kind, title, appOnly, previewOf }) => {
    const standing = platformStanding(name);
    if (appOnly || previewOf || standing === 'given' || standing === 'never') return [];
    return [
      { name, connector: standing === 'browser' ? BROWSER_CAPABILITY : connector, kind, title },
    ];
  });
}

function fitted(tool: CatalogTool, level: ToolLevel, locked: ReadonlySet<string>): ToolLevel {
  if (level === 'off') return 'off';
  // why: a tool that only looks has nothing to ask about.
  if (tool.kind === 'read') return 'allowed';
  if (level === 'allowed' && locked.has(tool.name)) return 'ask';
  return level;
}

/** why: a locked tool once allowed reads Ask first, because that is how it runs. */
function storedLevel(
  tool: CatalogTool,
  stored: PermissionsState['stored'],
  locked: ReadonlySet<string>
): ToolLevel {
  if (!stored.tools.includes(tool.name)) return 'off';
  return fitted(tool, stored.allowedActions.includes(tool.name) ? 'allowed' : 'ask', locked);
}

function storedLevels(
  catalog: readonly CatalogTool[],
  stored: PermissionsState['stored'],
  lockedTools: readonly string[]
): Record<string, ToolLevel> {
  const locked = new Set(lockedTools);
  return Object.fromEntries(catalog.map((tool) => [tool.name, storedLevel(tool, stored, locked)]));
}

export function initPermissions(props: PermissionsProps): PermissionsState {
  const stored = { tools: props.tools, allowedActions: props.allowedActions };
  return {
    catalog: props.catalog,
    lockedTools: props.lockedTools,
    stored,
    job: props.job,
    levels: storedLevels(props.catalog, stored, props.lockedTools),
    exact: null,
    openGroups: [],
    search: '',
    adding: false,
    addSearch: '',
    saving: false,
    issues: [],
  };
}

function connectorOf(tool: CatalogTool): string {
  return tool.connector ?? OTHER_CONNECTOR;
}

/**
 * invariant: the key is the kind of thing a changing tool changes ("email",
 * "meeting", "issue"). A tool that changes several at once says so in the
 * plural ("issues"); it belongs with the one-at-a-time tools.
 */
function entityOf(tool: CatalogTool): string {
  const entity = ACT_OUTCOMES[tool.name]?.entity;
  if (!entity) return OTHER_CHANGES;
  return entity.endsWith('s') && !entity.endsWith('ss') ? entity.slice(0, -1) : entity;
}

function groupIdOf(tool: CatalogTool): string {
  return tool.kind === 'read' ? READ_GROUP : entityOf(tool);
}

function groupKeyOf(tool: CatalogTool): string {
  return `${connectorOf(tool)}:${groupIdOf(tool)}`;
}

/**
 * example: "issue" → "Issues", "category" → "Categories", "repository access" →
 * "Repository access".
 */
function entityTitle(entity: string): string {
  const plural = entity.endsWith('ss')
    ? entity
    : /[^aeiou]y$/.test(entity)
      ? `${entity.slice(0, -1)}ies`
      : /(ch|sh|x)$/.test(entity)
        ? `${entity}es`
        : `${entity}s`;
  return plural.charAt(0).toUpperCase() + plural.slice(1);
}

function groupTitle(id: string): string {
  if (id === READ_GROUP) return 'Look things up';
  if (id === OTHER_CHANGES) return 'Other changes';
  return entityTitle(id);
}

export function connectorLabel(key: string): string {
  if (key === OTHER_CONNECTOR) return 'Other';
  return connectorEntryFor(key)?.label ?? key;
}

function toolTitle(tool: CatalogTool): string {
  return friendlyToolName(tool.name, tool.title);
}

function withLevels(
  state: PermissionsState,
  tools: readonly CatalogTool[],
  level: (tool: CatalogTool) => ToolLevel
): PermissionsState {
  const locked = new Set(state.lockedTools);
  const levels = { ...state.levels };
  for (const tool of tools) levels[tool.name] = fitted(tool, level(tool), locked);
  return { ...state, levels };
}

const PRESET_LEVELS: Record<Exclude<Preset, 'custom'>, Record<'read' | 'act', ToolLevel>> = {
  off: { read: 'off', act: 'off' },
  read: { read: 'allowed', act: 'off' },
  ask: { read: 'allowed', act: 'ask' },
  // invariant: a tool the organization requires asking for still asks
  // (`fitted`).
  auto: { read: 'allowed', act: 'allowed' },
};

/** invariant: the most careful first. */
const ON_PRESETS = ['read', 'ask', 'auto'] as const;

const PRESET_LABEL: Record<Preset, string> = {
  off: 'Off',
  read: 'Read only',
  ask: 'Ask to modify',
  auto: 'Automatically modify',
  custom: 'Custom',
};

function toggled(list: readonly string[], entry: string): string[] {
  return list.includes(entry) ? list.filter((other) => other !== entry) : [...list, entry];
}

export function permissionsReducer(
  state: PermissionsState,
  action: PermissionsAction
): PermissionsState {
  switch (action.type) {
    case 'presetChosen': {
      // why: Custom says the tools match no preset; choosing it changes
      // nothing.
      if (action.preset === 'custom') return state;
      const asked = PRESET_LEVELS[action.preset];
      return withLevels(
        state,
        state.catalog.filter((tool) => connectorOf(tool) === action.connector),
        (tool) => asked[tool.kind]
      );
    }
    case 'connectorRemoved':
      return {
        ...permissionsReducer(state, {
          type: 'presetChosen',
          connector: action.connector,
          preset: 'off',
        }),
        exact: null,
      };
    case 'browserSet':
      return withLevels(
        state,
        state.catalog.filter((tool) => tool.connector === BROWSER_CAPABILITY),
        // invariant: on is on without asking; a tool the organization locks
        // still asks (`fitted`).
        () => (action.on ? 'allowed' : 'off')
      );
    case 'groupSet':
      return withLevels(
        state,
        state.catalog.filter((tool) => groupKeyOf(tool) === action.group),
        () => action.level
      );
    case 'toolSet':
      return withLevels(
        state,
        state.catalog.filter((tool) => tool.name === action.name),
        () => action.level
      );
    case 'exactOpened':
      return { ...state, exact: action.connector };
    case 'exactClosed':
      return { ...state, exact: null };
    case 'addOpened':
      return { ...state, adding: true, addSearch: '' };
    case 'addClosed':
      return { ...state, adding: false, addSearch: '' };
    case 'addSearchChanged':
      return { ...state, addSearch: action.value };
    case 'groupToggled':
      return { ...state, openGroups: toggled(state.openGroups, action.group) };
    case 'searchChanged':
      return { ...state, search: action.value };
    case 'discarded':
      return {
        ...state,
        levels: storedLevels(state.catalog, state.stored, state.lockedTools),
        issues: [],
      };
    case 'saveSent':
      return { ...state, saving: true, issues: [] };
    case 'saved': {
      const stored = { tools: action.tools, allowedActions: action.allowedActions };
      return {
        ...state,
        stored,
        levels: storedLevels(state.catalog, stored, state.lockedTools),
        saving: false,
        issues: [],
      };
    }
    case 'saveRefused':
      // why: the edits stay, so the person fixes what was refused and saves
      // again.
      return { ...state, saving: false, issues: action.issues };
  }
}

function levelOf(state: PermissionsState, tool: CatalogTool): ToolLevel {
  return state.levels[tool.name] ?? 'off';
}

function sharedLevel(levels: readonly ToolLevel[]): GroupLevel {
  return levels.every((level) => level === levels[0]) ? (levels[0] ?? 'off') : 'mixed';
}

/**
 * invariant: a preset is matched as it would be set. Under "Automatically
 * modify" a tool the organization requires asking for stands at Ask first.
 */
function presetOf(state: PermissionsState, tools: readonly CatalogTool[]): Preset {
  if (tools.every((tool) => levelOf(state, tool) === 'off')) return 'off';
  const offered = presetChoices(state, tools, 'off').map((entry) => entry.preset);
  const locked = new Set(state.lockedTools);
  const matches = (preset: Exclude<Preset, 'custom'>) =>
    tools.every(
      (tool) => levelOf(state, tool) === fitted(tool, PRESET_LEVELS[preset][tool.kind], locked)
    );
  return ON_PRESETS.find((preset) => offered.includes(preset) && matches(preset)) ?? 'custom';
}

/**
 * invariant: a connector with nothing to look up has no "Read only"; one with
 * nothing to change has nothing to ask about; and one whose every change the
 * organization requires asking for has no "Automatically modify". Custom is
 * listed only while it is what shows.
 */
function presetChoices(
  state: Pick<PermissionsState, 'lockedTools'>,
  tools: readonly CatalogTool[],
  shown: Preset
): { preset: Preset; label: string }[] {
  const changes = tools.filter((tool) => tool.kind === 'act');
  const offered: Record<(typeof ON_PRESETS)[number], boolean> = {
    read: tools.some((tool) => tool.kind === 'read'),
    ask: changes.length > 0,
    auto: changes.some((tool) => !state.lockedTools.includes(tool.name)),
  };
  const presets: Preset[] = [
    'off',
    ...ON_PRESETS.filter((preset) => offered[preset]),
    ...(shown === 'custom' ? (['custom'] as const) : []),
  ];
  return presets.map((preset) => ({ preset, label: PRESET_LABEL[preset] }));
}

/**
 * invariant: the most careful first.
 *
 * why: adding a connector to a bot starts it at the last. A bot is given a
 * connector to work with it, and a person who wants it held back says so on its
 * card.
 */
export function onChoices(connector: {
  presets: readonly { preset: Preset; label: string }[];
}): { preset: Preset; label: string }[] {
  return connector.presets.filter((entry) => entry.preset !== 'off' && entry.preset !== 'custom');
}

export function browserCapability(state: PermissionsState): { offered: boolean; on: boolean } {
  const tools = state.catalog.filter((tool) => tool.connector === BROWSER_CAPABILITY);
  return {
    offered: tools.length > 0,
    on: tools.some((tool) => levelOf(state, tool) !== 'off'),
  };
}

/**
 * invariant: the connectors the bot has are the ones with anything on, as the
 * screen stands. One taken off leaves the list at once and comes back with
 * Discard.
 */
export function botConnectors(tree: { connectors: ConnectorNode[] }): ConnectorNode[] {
  return tree.connectors.filter((connector) => connector.preset !== 'off');
}

export interface AddableConnector {
  key: string;
  label: string;
  /**
   * invariant: null unless the bot's job calls for it; those that it does come
   * first.
   */
  reason: string | null;
  /** invariant: the most the connector can be on at. */
  preset: Preset;
  presetLabel: string;
}

/**
 * invariant: narrowed by what is typed in the dialog, not by the tab's own
 * search. The connectors the bot's job calls for come first, then the rest by
 * name.
 */
export function addableConnectors(state: PermissionsState): AddableConnector[] {
  const query = state.addSearch.trim().toLowerCase();
  const reasons = new Map(
    suggestedConnectors(state).map((suggestion) => [suggestion.key, suggestion.reason])
  );
  return permissionTree({ ...state, search: '' })
    .connectors.flatMap((connector) => {
      const first = onChoices(connector).at(-1);
      if (connector.preset !== 'off' || !first) return [];
      if (query && !connector.label.toLowerCase().includes(query)) return [];
      return [
        {
          key: connector.key,
          label: connector.label,
          reason: reasons.get(connector.key) ?? null,
          preset: first.preset,
          presetLabel: first.label,
        },
      ];
    })
    .sort(
      (left, right) =>
        Number(right.reason !== null) - Number(left.reason !== null) ||
        byText(left.label, right.label)
    );
}

function byText(left: string, right: string): number {
  return left.localeCompare(right, 'en');
}

/**
 * invariant: what every bot is given is not among them. It is not this tab's,
 * and stays as it is.
 */
function unavailableNames(state: PermissionsState): string[] {
  const known = new Set(state.catalog.map((tool) => tool.name));
  return state.stored.tools.filter((name) => !known.has(name) && !isGiven(name));
}

function isGiven(name: string): boolean {
  return platformStanding(name) === 'given';
}

/** invariant: in the order the catalog first names each connector. */
function toolsByConnector(state: PermissionsState): Map<string, CatalogTool[]> {
  const byConnector = new Map<string, CatalogTool[]>();
  for (const tool of state.catalog) {
    // why: the browser is a capability with a switch of its own, not a
    // connector.
    if (tool.connector === BROWSER_CAPABILITY) continue;
    const key = connectorOf(tool);
    byConnector.set(key, [...(byConnector.get(key) ?? []), tool]);
  }
  return byConnector;
}

/**
 * invariant: the kinds are what it looks up first, then each kind of thing it
 * changes in the catalog's order, "Other changes" last, and under each kind its
 * tools by title. `shows` is null for all of it, or what a search lets through;
 * a kind left with no tool is gone.
 */
function connectorNode(
  state: PermissionsState,
  key: string,
  tools: readonly CatalogTool[],
  shows: ((tool: CatalogTool) => boolean) | null
): ConnectorNode {
  const locked = new Set(state.lockedTools);
  const byGroup = new Map<string, CatalogTool[]>();
  for (const tool of tools) {
    const id = groupIdOf(tool);
    byGroup.set(id, [...(byGroup.get(id) ?? []), tool]);
  }
  const place = (id: string) => (id === READ_GROUP ? 0 : id === OTHER_CHANGES ? 2 : 1);
  const groups = [...byGroup.entries()]
    // invariant: stable. Kinds of thing keep the order the catalog first names
    // them in.
    .sort(([left], [right]) => place(left) - place(right))
    .map(([id, members]): GroupNode => {
      const groupKey = `${key}:${id}`;
      const on = members.filter((tool) => levelOf(state, tool) !== 'off').length;
      const kind = id === READ_GROUP ? 'read' : 'act';
      return {
        key: groupKey,
        title: groupTitle(id),
        kind,
        level: sharedLevel(members.map((tool) => levelOf(state, tool))),
        options: kind === 'read' ? ['off', 'allowed'] : ['off', 'ask', 'allowed'],
        countLine: `${on} of ${members.length} on`,
        open: shows !== null || state.openGroups.includes(groupKey),
        tools: members
          .filter((tool) => shows === null || shows(tool))
          .map((tool) => ({
            name: tool.name,
            title: toolTitle(tool),
            kind: tool.kind,
            level: levelOf(state, tool),
            options:
              tool.kind === 'read'
                ? (['off', 'allowed'] satisfies ToolLevel[])
                : locked.has(tool.name)
                  ? (['off', 'ask'] satisfies ToolLevel[])
                  : (['off', 'ask', 'allowed'] satisfies ToolLevel[]),
            locked: tool.kind === 'act' && locked.has(tool.name),
          }))
          .sort((left, right) => byText(left.title, right.title) || byText(left.name, right.name)),
      };
    })
    .filter((group) => group.tools.length > 0);
  const preset = presetOf(state, tools);
  const on = tools.filter((tool) => levelOf(state, tool) !== 'off').length;
  return {
    key,
    label: connectorLabel(key),
    preset,
    presets: presetChoices(state, tools, preset),
    countLine: `${on} of ${tools.length} ${tools.length === 1 ? 'thing' : 'things'} it can do`,
    open: state.exact === key,
    inline: shows !== null,
    groups,
  };
}

/**
 * invariant: the connectors the bot uses come first and then the rest, each by
 * name (tools of no connector last of theirs).
 *
 * why: "uses" is what the server holds, not what is on screen. A card does not
 * jump up the page under the hand that just changed it; it moves once the
 * change is saved.
 */
export function permissionTree(state: PermissionsState): PermissionsTree {
  const query = state.search.trim().toLowerCase();
  const searching = query.length > 0;
  const shows = (tool: CatalogTool) =>
    toolTitle(tool).toLowerCase().includes(query) || tool.name.toLowerCase().includes(query);
  const has = new Set(state.stored.tools);

  const connectors = [...toolsByConnector(state).entries()]
    .map(([key, tools]) => {
      // why: found by its own name, a connector is the whole card it always is.
      // Nearly every tool of Jira has "jira" in its name, and listing them all
      // is not what somebody typing "jira" is after.
      const named = searching && connectorLabel(key).toLowerCase().includes(query);
      return {
        node: connectorNode(state, key, tools, searching && !named ? shows : null),
        used: tools.some((tool) => has.has(tool.name)),
      };
    })
    .filter(({ node }) => node.groups.length > 0)
    .sort(
      (left, right) =>
        Number(right.used) - Number(left.used) ||
        Number(left.node.key === OTHER_CONNECTOR) - Number(right.node.key === OTHER_CONNECTOR) ||
        byText(left.node.label, right.node.label)
    )
    .map(({ node }) => node);

  return {
    connectors,
    unavailable: unavailableNames(state).filter(
      (name) => !searching || name.toLowerCase().includes(query)
    ),
    searching,
  };
}

/**
 * why: every kind and every tool, whatever the search box says, so a choice for
 * a kind there hides nothing it sets.
 *
 * invariant: null while no dialog is open.
 */
export function exactConnector(state: PermissionsState): ConnectorNode | null {
  if (state.exact === null) return null;
  const tools = toolsByConnector(state).get(state.exact);
  return tools ? connectorNode(state, state.exact, tools, null) : null;
}

export function watchesOf(triggers: readonly { draft: TriggerDraft }[]): BotWatch[] {
  return triggers.flatMap(({ draft }) => {
    const event = draft.kind === 'event' ? triggerEventById(draft.eventId) : undefined;
    return event ? [{ connector: event.connector, label: event.label }] : [];
  });
}

/**
 * invariant: a word here means one connector and no other: a search word the
 * catalog lists for it alone ("inbox" for Outlook, "tickets" for Jira).
 * "meetings" is Outlook's and Zoom's, so it points at neither.
 *
 * why: only for what a person connects themselves. The words listed for
 * Renkei's own surfaces ("bot", "status", "history") turn up in any bot's
 * instructions.
 */
const DISTINCT_WORDS: ReadonlyMap<string, readonly string[]> = (() => {
  const listed = new Map<string, number>();
  for (const entry of CONNECTOR_CATALOG) {
    for (const word of new Set(entry.keywords)) listed.set(word, (listed.get(word) ?? 0) + 1);
  }
  return new Map(
    CONNECTOR_CATALOG.filter((entry) => entry.userConnectable).map((entry) => [
      entry.capabilityKey,
      entry.keywords.filter((word) => listed.get(word) === 1),
    ])
  );
})();

/** example: "Jira" mentions Jira, in any case; "jirafe" does not. */
function mentions(text: string, term: string): boolean {
  const words = term
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.join('') === '') return false;
  const edge = '[^\\p{L}\\p{N}]';
  return new RegExp(`(^|${edge})${words.join('\\s+')}($|${edge})`, 'iu').test(text);
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * why: no model is asked. The reasons are ones a person can check against the
 * page: one of its watches comes from the connector, its instructions or
 * description say the connector's name, or they say a word that means that
 * connector alone.
 *
 * invariant: in that order, strongest first, each by name, and no more than
 * `MAX_SUGGESTIONS`. Only connectors the bot cannot use at all as it is stored
 * are offered.
 *
 * why: one the person has turned on since stays, marked `on`, until the save is
 * stored. A suggestion that vanished under the press would leave them looking
 * for where it went.
 */
export function suggestedConnectors(state: PermissionsState): Suggestion[] {
  const has = new Set(state.stored.tools);
  const text = `${state.job.description ?? ''}\n${state.job.instructions}`;
  const found: { rank: number; suggestion: Suggestion }[] = [];

  for (const [key, tools] of toolsByConnector(state)) {
    if (key === OTHER_CONNECTOR || tools.some((tool) => has.has(tool.name))) continue;
    const label = connectorLabel(key);
    const first = presetChoices(state, tools, 'off').at(-1);
    if (!first || first.preset === 'off') continue;

    const watch = state.job.watches.find((entry) => entry.connector === key);
    const word = (DISTINCT_WORDS.get(key) ?? []).find((entry) => mentions(text, entry));
    const why = watch
      ? { rank: 0, reason: `It watches for when ${lowerFirst(watch.label)}` }
      : mentions(text, label)
        ? { rank: 1, reason: `Its job mentions ${label}` }
        : word
          ? { rank: 2, reason: `Its job mentions “${word}”` }
          : null;
    if (!why) continue;

    found.push({
      rank: why.rank,
      suggestion: {
        key,
        label,
        reason: why.reason,
        preset: first.preset,
        presetLabel: first.label,
        on: presetOf(state, tools) !== 'off',
      },
    });
  }

  return found
    .sort(
      (left, right) =>
        left.rank - right.rank || byText(left.suggestion.label, right.suggestion.label)
    )
    .slice(0, MAX_SUGGESTIONS)
    .map((entry) => entry.suggestion);
}

/**
 * why: a tool the owner no longer has is not counted. It goes with the next
 * save, and does not by itself give the person something to save.
 */
export function changeCount(state: PermissionsState): number {
  const locked = new Set(state.lockedTools);
  return state.catalog.filter(
    (tool) => levelOf(state, tool) !== storedLevel(tool, state.stored, locked)
  ).length;
}

/** example: "1 change", "12 changes". */
export function changesLine(state: PermissionsState): string {
  const count = changeCount(state);
  return `${count} ${count === 1 ? 'change' : 'changes'}`;
}

/**
 * invariant: the tools it keeps stay in the order it had them, then come the
 * ones just turned on in the catalog's order.
 *
 * why: a tool its owner no longer has is left out. It cannot work, and the
 * server refuses a save that names one.
 */
function toolsToSave(state: PermissionsState): string[] {
  const on = new Set(
    state.catalog.filter((tool) => levelOf(state, tool) !== 'off').map((tool) => tool.name)
  );
  // invariant: what every bot is given goes back as it came
  // (lib/agents/platform-tools.ts).
  const kept = state.stored.tools.filter((name) => on.has(name) || isGiven(name));
  const had = new Set(kept);
  return [...kept, ...[...on].filter((name) => !had.has(name))];
}

function allowedToSave(state: PermissionsState): string[] {
  return [
    ...state.catalog
      .filter((tool) => tool.kind === 'act' && levelOf(state, tool) === 'allowed')
      .map((tool) => tool.name),
    ...state.stored.allowedActions.filter(isGiven),
  ].sort();
}

/** invariant: the cap counts the tools of its author's choosing. */
export function selectedCount(state: PermissionsState): number {
  return toolsToSave(state).filter((name) => !isGiven(name)).length;
}

/** invariant: null while it fits. */
export function overCapMessage(state: PermissionsState): string | null {
  const count = selectedCount(state);
  if (count <= MAX_AGENT_TOOLS) return null;
  return `A bot can have at most ${MAX_AGENT_TOOLS} things it can do; this would be ${count}. Turn some off.`;
}

export function canSave(state: PermissionsState): boolean {
  return !state.saving && changeCount(state) > 0 && overCapMessage(state) === null;
}

/**
 * why: `agent` is the bot as the page last loaded it, so a switch flipped
 * elsewhere on the page since is not undone by this save.
 */
export function saveBody(state: PermissionsState, agent: StoredAgent): AgentSaveBody {
  return savePayloadOf(agent, {
    tools: toolsToSave(state),
    allowedActions: allowedToSave(state),
  });
}

/**
 * invariant: one line per issue when the server names them (`{ issues: [{
 * message }] }`), else the one error it gave.
 */
export function refusalLines(answer: unknown, error: string | null): string[] {
  const issues = isRecord(answer) && Array.isArray(answer.issues) ? answer.issues : [];
  const lines = issues.flatMap((issue) =>
    isRecord(issue) && isString(issue.message) ? [issue.message] : []
  );
  return lines.length > 0 ? lines : [error ?? 'Could not save.'];
}

/**
 * invariant: null when Allowed means what it says.
 */
export function policyNote(policy: ActApprovalPolicy): string | null {
  switch (policy) {
    case 'all':
      return 'Your organization requires a person to accept every change a bot makes, so Allowed works like Ask first for now.';
    case 'externally_triggered':
      return 'A task started by an email, a message or an API call still asks first, even for what is Allowed here: your organization requires it.';
    case 'off':
      return null;
  }
}
