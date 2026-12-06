/**
 * Power BI's setup page, with no network or React: the organization's
 * admin picks TOOLS, and the scopes to add in Entra follow from them.
 * Which tools start on, what a group's box does, the scopes the tools left
 * on need and how many tools stand on each, the scopes the app
 * registration holds that nothing needs any more, what a tool's dialog
 * says, and what Save sends (the tools switched off — the server works
 * the ceiling out from the rest). Tested in powerbi-setup.model.test.ts.
 */

import type { PowerBiToolGroup } from '@/lib/powerbi-tools';

export interface SetupTool {
  name: string;
  description: string;
  group: string;
  /** The scopes it asks Microsoft for, by their short names. */
  scopes: string[];
  /** On in a registration never saved. */
  defaultOn: boolean;
}

/** What GET /api/admin/connectors/powerbi answers. */
export interface PowerBiSetupConfig {
  configured: boolean;
  enabled: boolean;
  clientId: string | null;
  directoryTenantId: string | null;
  scopes: string | null;
  hasClientSecret: boolean;
  tools: SetupTool[];
  disabledTools: string[];
}

export interface PowerBiSetupState {
  loaded: boolean;
  tools: SetupTool[];
  /** The tools left on, by name. */
  on: ReadonlySet<string>;
  /** The stored ceiling's Power BI scopes, short names; empty before a first save. */
  storedScopes: string[];
  configured: boolean;
  hasClientSecret: boolean;
  clientId: string;
  directoryTenantId: string;
  clientSecret: string;
  enabled: boolean;
  /** The app registration's fields are open. Always, until one is saved. */
  editing: boolean;
  /** The tool whose dialog is open. */
  open: string | null;
  busy: boolean;
  notice: string | null;
  error: string | null;
}

export type PowerBiSetupAction =
  | { type: 'loaded'; config: PowerBiSetupConfig }
  | { type: 'toolToggled'; name: string; on: boolean }
  | { type: 'groupToggled'; group: string; on: boolean }
  | {
      type: 'edited';
      patch: Partial<
        Pick<PowerBiSetupState, 'clientId' | 'directoryTenantId' | 'clientSecret' | 'enabled'>
      >;
    }
  | { type: 'editingToggled' }
  | { type: 'toolOpened'; name: string }
  | { type: 'toolClosed' }
  | { type: 'saving' }
  | { type: 'saved' }
  | { type: 'saveFailed'; error: string };

export const INITIAL_POWERBI_SETUP: PowerBiSetupState = {
  loaded: false,
  tools: [],
  on: new Set(),
  storedScopes: [],
  configured: false,
  hasClientSecret: false,
  clientId: '',
  directoryTenantId: '',
  clientSecret: '',
  enabled: true,
  editing: true,
  open: null,
  busy: false,
  notice: null,
  error: null,
};

/** Asked on every connection, never a choice, so never listed as a scope to add. */
const SIGN_IN_SCOPES = new Set(['openid', 'profile', 'email', 'offline_access']);
const POWERBI_RESOURCE = 'https://analysis.windows.net/powerbi/api/';

function storedPowerBiScopes(scopes: string | null): string[] {
  return (scopes ?? '')
    .split(/\s+/)
    .filter((scope) => scope && !SIGN_IN_SCOPES.has(scope))
    .map((scope) =>
      scope.startsWith(POWERBI_RESOURCE) ? scope.slice(POWERBI_RESOURCE.length) : scope
    );
}

/**
 * The tools that are on as stored: not switched off, and with every scope
 * they ask for under the stored ceiling (a ceiling narrowed before tools
 * could be picked shows as the tools it left out being off). Nothing
 * stored yet: each tool's own default.
 */
function toolsOn(config: PowerBiSetupConfig): Set<string> {
  if (!config.configured) {
    return new Set(config.tools.filter((tool) => tool.defaultOn).map((tool) => tool.name));
  }
  const off = new Set(config.disabledTools);
  const ceiling = new Set(storedPowerBiScopes(config.scopes));
  return new Set(
    config.tools
      .filter((tool) => !off.has(tool.name) && tool.scopes.every((scope) => ceiling.has(scope)))
      .map((tool) => tool.name)
  );
}

export function powerbiSetupReducer(
  state: PowerBiSetupState,
  action: PowerBiSetupAction
): PowerBiSetupState {
  switch (action.type) {
    case 'loaded': {
      const { config } = action;
      return {
        ...state,
        loaded: true,
        tools: config.tools,
        on: toolsOn(config),
        storedScopes: storedPowerBiScopes(config.scopes),
        configured: config.configured,
        hasClientSecret: config.hasClientSecret,
        clientId: config.clientId ?? '',
        directoryTenantId: config.directoryTenantId ?? '',
        // A registration never saved starts on: saving it is turning it on.
        enabled: config.configured ? config.enabled : true,
        // What is being typed stays open across the reload after a save.
        editing: state.loaded ? state.editing : !config.configured,
      };
    }
    case 'toolToggled': {
      const on = new Set(state.on);
      if (action.on) on.add(action.name);
      else on.delete(action.name);
      return { ...state, on, notice: null };
    }
    case 'groupToggled': {
      const on = new Set(state.on);
      for (const tool of state.tools) {
        if (tool.group !== action.group) continue;
        if (action.on) on.add(tool.name);
        else on.delete(tool.name);
      }
      return { ...state, on, notice: null };
    }
    case 'edited':
      return { ...state, ...action.patch, notice: null };
    case 'editingToggled':
      // Nothing stored yet: there is nothing to fold the fields away onto.
      return state.configured ? { ...state, editing: !state.editing } : state;
    case 'toolOpened':
      return { ...state, open: action.name };
    case 'toolClosed':
      return { ...state, open: null };
    case 'saving':
      return { ...state, busy: true, notice: null, error: null };
    case 'saved':
      // The secret typed is stored now; the field goes blank, meaning "keep".
      return { ...state, busy: false, notice: 'Saved', clientSecret: '', editing: false };
    case 'saveFailed':
      return { ...state, busy: false, error: action.error };
  }
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** "9 of 13 on". */
export function toolCount(state: PowerBiSetupState): string {
  return `${state.on.size} of ${state.tools.length} on`;
}

/** A description's first sentence: the list says what a tool is for, the dialog the rest. */
export function firstSentence(description: string): string {
  const end = description.search(/\.(\s|$)/);
  return end === -1 ? description : `${description.slice(0, end)}.`;
}

export interface GroupRow extends PowerBiToolGroup {
  /** Every tool of the group is on. */
  all: boolean;
  /** Some are and some are not: the group's box shows neither. */
  some: boolean;
  tools: { name: string; summary: string; on: boolean }[];
}

/** The groups that have tools, each with its tools in registration order. */
export function groupRows(
  state: PowerBiSetupState,
  groups: readonly PowerBiToolGroup[]
): GroupRow[] {
  return groups
    .map((group) => {
      const tools = state.tools
        .filter((tool) => tool.group === group.id)
        .map((tool) => ({
          name: tool.name,
          summary: firstSentence(tool.description),
          on: state.on.has(tool.name),
        }));
      const count = tools.filter((tool) => tool.on).length;
      return {
        ...group,
        all: tools.length > 0 && count === tools.length,
        some: count > 0 && count < tools.length,
        tools,
      };
    })
    .filter((group) => group.tools.length > 0);
}

export interface ScopeRow {
  name: string;
  /** "used by 3 tools". */
  usedBy: string;
  note: string | null;
}

/** The scopes the tools left on need, in the order the tools first ask for them. */
export function scopesNeeded(
  state: PowerBiSetupState,
  notes: Readonly<Record<string, string>> = {}
): ScopeRow[] {
  const users = new Map<string, number>();
  for (const tool of state.tools) {
    if (!state.on.has(tool.name)) continue;
    for (const scope of tool.scopes) users.set(scope, (users.get(scope) ?? 0) + 1);
  }
  return [...users].map(([name, count]) => ({
    name,
    usedBy: `used by ${count} ${plural(count, 'tool', 'tools')}`,
    note: notes[name] ?? null,
  }));
}

/** "5 to add in Entra, under Power BI Service". */
export function scopeCount(state: PowerBiSetupState): string {
  return `${scopesNeeded(state).length} to add in Entra, under Power BI Service`;
}

/** What Copy puts on the clipboard: the scopes to add, one a line. */
export function scopesToCopy(state: PowerBiSetupState): string {
  return scopesNeeded(state)
    .map((scope) => scope.name)
    .join('\n');
}

/** Scopes the stored ceiling asks for that no tool left on needs. */
export function droppedScopes(state: PowerBiSetupState): string[] {
  const needed = new Set(scopesNeeded(state).map((scope) => scope.name));
  return state.storedScopes.filter((scope) => !needed.has(scope));
}

export interface ToolDetail {
  name: string;
  description: string;
  on: boolean;
  scopes: { name: string; sharing: string }[];
}

/** The open tool's dialog: what it does, and each scope with who else stands on it. */
export function toolDetail(state: PowerBiSetupState): ToolDetail | null {
  const tool = state.tools.find((candidate) => candidate.name === state.open);
  if (!tool) return null;
  return {
    name: tool.name,
    description: tool.description,
    on: state.on.has(tool.name),
    scopes: tool.scopes.map((scope) => {
      const others = state.tools.filter(
        (other) =>
          other.name !== tool.name && state.on.has(other.name) && other.scopes.includes(scope)
      ).length;
      return {
        name: scope,
        sharing:
          others === 0
            ? 'only this tool needs it'
            : `also needed by ${others} other ${plural(others, 'tool', 'tools')}`,
      };
    }),
  };
}

/** "Client 7c1e0f52…22aa · secret stored", once a registration is saved. */
export function registrationSummary(state: PowerBiSetupState): string {
  if (!state.configured) return 'Not set up yet';
  const id = state.clientId;
  const short = id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
  return `Client ${short} · ${state.hasClientSecret ? 'secret stored' : 'no secret stored'}`;
}

/** Save needs the app's two ids, and a secret unless one is stored. */
export function canSave(state: PowerBiSetupState): boolean {
  return (
    state.loaded &&
    !state.busy &&
    state.clientId.trim() !== '' &&
    state.directoryTenantId.trim() !== '' &&
    (state.hasClientSecret || state.clientSecret.trim() !== '')
  );
}

/** What Save sends: the tools switched off, and the secret only when one was typed. */
export function saveBody(state: PowerBiSetupState): Record<string, unknown> {
  const clientSecret = state.clientSecret.trim();
  return {
    clientId: state.clientId.trim(),
    directoryTenantId: state.directoryTenantId.trim(),
    ...(clientSecret ? { clientSecret } : {}),
    enabled: state.enabled,
    disabledTools: state.tools.filter((tool) => !state.on.has(tool.name)).map((tool) => tool.name),
  };
}
