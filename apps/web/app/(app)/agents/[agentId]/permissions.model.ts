/**
 * What a bot may do, as its "What it may do" tab edits it
 * (permissions-panel.tsx): every tool its owner could give it, in three
 * levels a person can stop at wherever they like.
 *
 *   1. what is connected (Outlook, Jira, …): one choice for all of it;
 *   2. a kind of thing under that ("Look things up", "Emails", "Meetings");
 *   3. a single tool.
 *
 * Nothing new is stored for this. A bot keeps a list of the tools it has
 * (`tools`) and, among those that change something, the ones it may run
 * without asking its owner (`allowedActions`). So each tool is in one of
 * three places:
 *
 *   Off        not one of its tools;
 *   Ask first  one of its tools, and it waits for its owner each time;
 *   Allowed    one of its tools, and it does not wait.
 *
 * A tool that only looks never waits, so it is Off or Allowed. A tool the
 * organization locks always waits, so it is Off or Ask first.
 *
 * The edits are kept here until Save: one choice at the top can change
 * thirty tools, and a request per press would save a bot half way through
 * somebody's thinking. The component makes the call and dispatches what
 * the person did and what the server answered; what the tree shows, what a
 * choice sets, how many changes are waiting, when a save is refused before
 * it is sent, and the request itself are decided here and tested in
 * permissions.model.test.ts.
 */

import { MAX_AGENT_TOOLS, friendlyToolName } from '@renkei/agents';
import { isRecord, isString } from '@renkei/guards';
import { ACT_OUTCOMES } from '@renkei/tool-outcomes';
import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';
import { connectorEntryFor } from '@/lib/connector-catalog';

export type ToolLevel = 'off' | 'ask' | 'allowed';

/** What a group shows: its tools' one level, or that they differ. */
export type GroupLevel = ToolLevel | 'mixed';

/** One choice for everything a connector offers; `custom` is only ever shown, never chosen. */
export type Preset = 'off' | 'look' | 'look-ask' | 'custom';

/** The organization's rule on when a person must accept a bot's changes anyway. */
export type ActApprovalPolicy = 'externally_triggered' | 'all' | 'off';

/** A tool as the owner's catalog lists it; only what this screen reads. */
export interface CatalogTool {
  name: string;
  /** The connector's catalog key; null for a tool of no known connector. */
  connector: string | null;
  kind: 'read' | 'act';
  title: string | null;
}

/** What the tab hands the panel. */
export interface PermissionsProps {
  /** The tools the bot's OWNER could give it (`offeredToBot`). */
  catalog: CatalogTool[];
  /** The bot's tools as stored. */
  tools: string[];
  /** Those of its tools it runs without asking, as stored. */
  allowedActions: string[];
  /** The organization's locked tools: they always ask. */
  lockedTools: string[];
}

export interface PermissionsState {
  catalog: CatalogTool[];
  lockedTools: string[];
  /** What the server holds: every count of changes is against this. */
  stored: { tools: string[]; allowedActions: string[] };
  /** Where each catalog tool stands on screen, by name. */
  levels: Record<string, ToolLevel>;
  /** Tools the bot has that its owner no longer does, turned off by the person. */
  dropped: string[];
  /** The connectors opened to their kinds, by key. */
  openConnectors: string[];
  /** The kinds opened to their tools, by `GroupNode.key`. */
  openGroups: string[];
  search: string;
  saving: boolean;
  /** Why the last save was refused, one line each; empty when it was not. */
  issues: string[];
}

export type PermissionsAction =
  | { type: 'presetChosen'; connector: string; preset: Preset }
  | { type: 'groupSet'; group: string; level: ToolLevel }
  | { type: 'toolSet'; name: string; level: ToolLevel }
  /** A tool the owner no longer has: turned off, or put back as it was. */
  | { type: 'unavailableSet'; name: string; keep: boolean }
  | { type: 'connectorToggled'; connector: string }
  | { type: 'groupToggled'; group: string }
  | { type: 'searchChanged'; value: string }
  | { type: 'discarded' }
  | { type: 'saveSent' }
  /** The server took it: what was sent is now what is stored. */
  | { type: 'saved'; tools: string[]; allowedActions: string[] }
  | { type: 'saveRefused'; issues: string[] };

export interface ToolNode {
  name: string;
  title: string;
  kind: 'read' | 'act';
  level: ToolLevel;
  /** The levels its control offers. */
  options: ToolLevel[];
  /** The organization locks it: Allowed is not offered. */
  locked: boolean;
}

export interface GroupNode {
  /** Unique on the page: the connector's key and the kind's. */
  key: string;
  title: string;
  kind: 'read' | 'act';
  level: GroupLevel;
  options: ToolLevel[];
  /** "2 of 3 on" */
  countLine: string;
  open: boolean;
  tools: ToolNode[];
}

export interface ConnectorNode {
  key: string;
  label: string;
  preset: Preset;
  /** The presets its control offers; `custom` is among them only while it shows. */
  presets: { preset: Preset; label: string }[];
  /** "12 of 30 things it can do" */
  countLine: string;
  open: boolean;
  groups: GroupNode[];
}

export interface UnavailableRow {
  name: string;
  /** False once the person has turned it off. */
  kept: boolean;
}

export interface PermissionsTree {
  connectors: ConnectorNode[];
  /** The bot's tools that are not in its owner's catalog any more. */
  unavailable: UnavailableRow[];
  /**
   * True while the search box says something: only matching tools are
   * listed, every level is open, and only single tools can be set — a
   * choice for a whole kind would also set the tools the search hides.
   */
  searching: boolean;
}

/** The key tools of no known connector are grouped under. */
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
 * The owner's tools a bot can be given. A tool only a card's buttons call
 * and a card that stands in for a tool are not: a bot has no card to press
 * (the builder's picker leaves the same two out). Trimmed to what the
 * panel reads, since the list is sent to the browser.
 */
export function offeredToBot(
  tools: readonly (CatalogTool & { appOnly: boolean; previewOf: string | null })[]
): CatalogTool[] {
  return tools
    .filter((tool) => !tool.appOnly && !tool.previewOf)
    .map(({ name, connector, kind, title }) => ({ name, connector, kind, title }));
}

/** The nearest level to the one asked for that this tool can be at. */
function fitted(tool: CatalogTool, level: ToolLevel, locked: ReadonlySet<string>): ToolLevel {
  if (level === 'off') return 'off';
  // A tool that only looks has nothing to ask about.
  if (tool.kind === 'read') return 'allowed';
  if (level === 'allowed' && locked.has(tool.name)) return 'ask';
  return level;
}

/** Where a tool stands as stored. A locked tool once allowed reads Ask first: that is how it runs. */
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
    levels: storedLevels(props.catalog, stored, props.lockedTools),
    dropped: [],
    openConnectors: [],
    openGroups: [],
    search: '',
    saving: false,
    issues: [],
  };
}

function connectorOf(tool: CatalogTool): string {
  return tool.connector ?? OTHER_CONNECTOR;
}

/**
 * The kind of thing a changing tool changes, as the key of its group:
 * "email", "meeting", "issue". A tool that changes several at once says so
 * in the plural ("issues"); it belongs with the one-at-a-time tools.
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

/** "issue" → "Issues", "category" → "Categories", "repository access" → "Repository access". */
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

/** A copy of the levels with `level` asked of each of `tools`, each taking the nearest it can. */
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

/** What each preset asks of a tool that looks and of one that changes. */
const PRESET_LEVELS: Record<Exclude<Preset, 'custom'>, Record<'read' | 'act', ToolLevel>> = {
  off: { read: 'off', act: 'off' },
  look: { read: 'allowed', act: 'off' },
  'look-ask': { read: 'allowed', act: 'ask' },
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
      // Custom says the tools match no preset; choosing it changes nothing.
      if (action.preset === 'custom') return state;
      const asked = PRESET_LEVELS[action.preset];
      return withLevels(
        state,
        state.catalog.filter((tool) => connectorOf(tool) === action.connector),
        (tool) => asked[tool.kind]
      );
    }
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
    case 'unavailableSet': {
      const dropped = state.dropped.filter((name) => name !== action.name);
      return { ...state, dropped: action.keep ? dropped : [...dropped, action.name] };
    }
    case 'connectorToggled':
      return { ...state, openConnectors: toggled(state.openConnectors, action.connector) };
    case 'groupToggled':
      return { ...state, openGroups: toggled(state.openGroups, action.group) };
    case 'searchChanged':
      return { ...state, search: action.value };
    case 'discarded':
      return {
        ...state,
        levels: storedLevels(state.catalog, state.stored, state.lockedTools),
        dropped: [],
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
        dropped: [],
        saving: false,
        issues: [],
      };
    }
    case 'saveRefused':
      // The edits stay: the person fixes what was refused and saves again.
      return { ...state, saving: false, issues: action.issues };
  }
}

function levelOf(state: PermissionsState, tool: CatalogTool): ToolLevel {
  return state.levels[tool.name] ?? 'off';
}

function sharedLevel(levels: readonly ToolLevel[]): GroupLevel {
  return levels.every((level) => level === levels[0]) ? (levels[0] ?? 'off') : 'mixed';
}

/** The preset a connector's tools add up to, or `custom` when they match none. */
function presetOf(state: PermissionsState, tools: readonly CatalogTool[]): Preset {
  const levels = (kind: 'read' | 'act') =>
    tools.filter((tool) => tool.kind === kind).map((tool) => levelOf(state, tool));
  const reads = levels('read');
  const acts = levels('act');
  const all = (list: ToolLevel[], level: ToolLevel) => list.every((entry) => entry === level);
  if (all(reads, 'off') && all(acts, 'off')) return 'off';
  if (reads.length > 0 && all(reads, 'allowed') && all(acts, 'off')) return 'look';
  if (acts.length > 0 && all(reads, 'allowed') && all(acts, 'ask')) return 'look-ask';
  return 'custom';
}

/**
 * The presets a connector's control offers. One with nothing to look up
 * has no "Look only", and one with nothing to change has nothing to ask
 * about; Custom is listed only while it is what shows.
 */
function presetChoices(
  tools: readonly CatalogTool[],
  shown: Preset
): { preset: Preset; label: string }[] {
  const looks = tools.some((tool) => tool.kind === 'read');
  const changes = tools.some((tool) => tool.kind === 'act');
  return [
    { preset: 'off' as const, label: 'Off' },
    ...(looks ? [{ preset: 'look' as const, label: 'Look only' }] : []),
    ...(changes
      ? [
          {
            preset: 'look-ask' as const,
            label: looks ? 'Look, and ask before changing' : 'Ask before changing',
          },
        ]
      : []),
    ...(shown === 'custom' ? [{ preset: 'custom' as const, label: 'Custom' }] : []),
  ];
}

function byText(left: string, right: string): number {
  return left.localeCompare(right, 'en');
}

/** The tools the bot has that its owner's catalog does not. */
function unavailableNames(state: PermissionsState): string[] {
  const known = new Set(state.catalog.map((tool) => tool.name));
  return state.stored.tools.filter((name) => !known.has(name));
}

/**
 * Everything the panel draws: connectors by name (tools of no connector
 * last), under each its kinds — what it looks up first, then each kind of
 * thing it changes in the catalog's order, "Other changes" last — and
 * under each kind its tools by title.
 */
export function permissionTree(state: PermissionsState): PermissionsTree {
  const query = state.search.trim().toLowerCase();
  const searching = query.length > 0;
  const locked = new Set(state.lockedTools);
  const shows = (tool: CatalogTool) =>
    !searching ||
    toolTitle(tool).toLowerCase().includes(query) ||
    tool.name.toLowerCase().includes(query);

  const byConnector = new Map<string, CatalogTool[]>();
  for (const tool of state.catalog) {
    const key = connectorOf(tool);
    byConnector.set(key, [...(byConnector.get(key) ?? []), tool]);
  }

  const connectors = [...byConnector.entries()]
    .map(([key, tools]): ConnectorNode => {
      const byGroup = new Map<string, CatalogTool[]>();
      for (const tool of tools) {
        const id = groupIdOf(tool);
        byGroup.set(id, [...(byGroup.get(id) ?? []), tool]);
      }
      const place = (id: string) => (id === READ_GROUP ? 0 : id === OTHER_CHANGES ? 2 : 1);
      const groups = [...byGroup.entries()]
        // Stable: kinds of thing keep the order the catalog first names them in.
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
            open: searching || state.openGroups.includes(groupKey),
            tools: members
              .filter(shows)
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
              .sort(
                (left, right) => byText(left.title, right.title) || byText(left.name, right.name)
              ),
          };
        })
        .filter((group) => group.tools.length > 0);
      const preset = presetOf(state, tools);
      const on = tools.filter((tool) => levelOf(state, tool) !== 'off').length;
      return {
        key,
        label: connectorLabel(key),
        preset,
        presets: presetChoices(tools, preset),
        countLine: `${on} of ${tools.length} ${tools.length === 1 ? 'thing' : 'things'} it can do`,
        open: searching || state.openConnectors.includes(key),
        groups,
      };
    })
    .filter((connector) => connector.groups.length > 0)
    .sort(
      (left, right) =>
        Number(left.key === OTHER_CONNECTOR) - Number(right.key === OTHER_CONNECTOR) ||
        byText(left.label, right.label)
    );

  return {
    connectors,
    unavailable: unavailableNames(state)
      .filter((name) => !searching || name.toLowerCase().includes(query))
      .map((name) => ({ name, kept: !state.dropped.includes(name) })),
    searching,
  };
}

/** How many tools stand somewhere other than where the server has them. */
export function changeCount(state: PermissionsState): number {
  const locked = new Set(state.lockedTools);
  const moved = state.catalog.filter(
    (tool) => levelOf(state, tool) !== storedLevel(tool, state.stored, locked)
  ).length;
  return moved + state.dropped.length;
}

/** "1 change", "12 changes" — the bar's own words. */
export function changesLine(state: PermissionsState): string {
  const count = changeCount(state);
  return `${count} ${count === 1 ? 'change' : 'changes'}`;
}

/**
 * The bot's tools as a save would store them: those it keeps in the order
 * it had them, then the ones just turned on in the catalog's order. A tool
 * its owner no longer has stays unless the person turned it off.
 */
function toolsToSave(state: PermissionsState): string[] {
  const on = new Set(
    state.catalog.filter((tool) => levelOf(state, tool) !== 'off').map((tool) => tool.name)
  );
  const gone = new Set(unavailableNames(state).filter((name) => !state.dropped.includes(name)));
  const kept = state.stored.tools.filter((name) => on.has(name) || gone.has(name));
  const had = new Set(kept);
  return [...kept, ...[...on].filter((name) => !had.has(name))];
}

function allowedToSave(state: PermissionsState): string[] {
  const gone = new Set(unavailableNames(state).filter((name) => !state.dropped.includes(name)));
  return [
    ...state.catalog
      .filter((tool) => tool.kind === 'act' && levelOf(state, tool) === 'allowed')
      .map((tool) => tool.name),
    ...state.stored.allowedActions.filter((name) => gone.has(name)),
  ].sort();
}

/** How many tools the bot would have after a save. */
export function selectedCount(state: PermissionsState): number {
  return toolsToSave(state).length;
}

/** Why Save is off for having too much switched on; null while it fits. */
export function overCapMessage(state: PermissionsState): string | null {
  const count = selectedCount(state);
  if (count <= MAX_AGENT_TOOLS) return null;
  return `A bot can have at most ${MAX_AGENT_TOOLS} things it can do; this would be ${count}. Turn some off.`;
}

export function canSave(state: PermissionsState): boolean {
  return !state.saving && changeCount(state) > 0 && overCapMessage(state) === null;
}

/**
 * What Save sends: the bot as it stands with only its tools and what it
 * runs unasked changed. `agent` is the bot as the page last loaded it, so
 * a switch flipped elsewhere on the page since is not undone by this save.
 */
export function saveBody(state: PermissionsState, agent: StoredAgent): AgentSaveBody {
  return savePayloadOf(agent, {
    tools: toolsToSave(state),
    allowedActions: allowedToSave(state),
  });
}

/**
 * Why a save was refused, in the server's words: one line per issue when
 * it names them (`{ issues: [{ message }] }`), else the one error it gave.
 */
export function refusalLines(answer: unknown, error: string | null): string[] {
  const issues = isRecord(answer) && Array.isArray(answer.issues) ? answer.issues : [];
  const lines = issues.flatMap((issue) =>
    isRecord(issue) && isString(issue.message) ? [issue.message] : []
  );
  return lines.length > 0 ? lines : [error ?? 'Could not save.'];
}

/**
 * What the organization's rule does to "Allowed", said once above the
 * list; null when Allowed means what it says.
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
