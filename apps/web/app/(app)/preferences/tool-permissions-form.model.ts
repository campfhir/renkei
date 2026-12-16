/**
 * why: nothing is saved until Save: a person working through a connector
 * should not fire a request per click.
 */

import {
  parseChatToolPermissionPrefs,
  ruleFor,
  withRule,
  type ActToolGroup,
  type ChatToolPermissionPrefs,
  type ToolPermissionRule,
} from '@/lib/chat/permission-rules';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

export interface ToolPermissionsState {
  /**
   * invariant: tools that only read. They never ask, so for them Allow is the
   * plain default (nothing stored) and Ask is not an answer; Block still is.
   */
  reads: string[];
  /**
   * invariant: the organization's locked high-risk tools. They always ask, so
   * Allow is not an answer the person can give them here (Block still is).
   */
  locked: string[];

  prefs: ChatToolPermissionPrefs;

  saved: ChatToolPermissionPrefs;
  status: SaveStatus;
}

export type ToolPermissionsAction =
  | { type: 'set-rule'; name: string; rule: ToolPermissionRule }
  | { type: 'set-all'; group: ActToolGroup; rule: ToolPermissionRule }
  | { type: 'save-started' }
  /** invariant: `stored` is the server's answer, read as the lists. */
  | { type: 'save-succeeded'; stored: unknown }
  | { type: 'save-failed' };

export function initToolPermissions(input: {
  prefs: ChatToolPermissionPrefs;
  locked?: string[];
  /** why: the listed groups, so their reading tools are told apart. */
  groups?: ActToolGroup[];
}): ToolPermissionsState {
  const reads = (input.groups ?? []).flatMap((group) =>
    group.tools.filter((tool) => tool.read).map((tool) => tool.name)
  );
  return {
    reads,
    locked: input.locked ?? [],
    prefs: input.prefs,
    saved: input.prefs,
    status: 'idle',
  };
}

export function isReadTool(state: ToolPermissionsState, name: string): boolean {
  return state.reads.includes(name);
}

/**
 * invariant: a reading tool with nothing stored shows Allow: it runs without
 * asking.
 */
export function shownRule(state: ToolPermissionsState, name: string): ToolPermissionRule {
  const rule = ruleFor(state.prefs, name);
  return rule === 'ask' && isReadTool(state, name) ? 'allow' : rule;
}

/** invariant: Allow or Ask on a reading tool is no decision at all. */
function stored(state: ToolPermissionsState, name: string, rule: ToolPermissionRule) {
  return isReadTool(state, name) && rule !== 'deny' ? 'ask' : rule;
}

export function allowLocked(state: ToolPermissionsState, name: string): boolean {
  return state.locked.includes(name);
}

function edited(state: ToolPermissionsState, prefs: ChatToolPermissionPrefs): ToolPermissionsState {
  return { ...state, prefs, status: 'idle' };
}

export function toolPermissionsReducer(
  state: ToolPermissionsState,
  action: ToolPermissionsAction
): ToolPermissionsState {
  switch (action.type) {
    case 'set-rule':
      if (action.rule === 'allow' && allowLocked(state, action.name)) return state;
      return edited(
        state,
        withRule(state.prefs, action.name, stored(state, action.name, action.rule))
      );
    case 'set-all': {
      let next = state.prefs;
      for (const tool of action.group.tools) {
        if (action.rule === 'allow' && allowLocked(state, tool.name)) continue;
        next = withRule(next, tool.name, stored(state, tool.name, action.rule));
      }
      return edited(state, next);
    }
    case 'save-started':
      return { ...state, status: 'saving' };
    case 'save-succeeded': {
      const stored = parseChatToolPermissionPrefs(action.stored);
      return { ...state, prefs: stored, saved: stored, status: 'saved' };
    }
    case 'save-failed':
      return { ...state, status: 'failed' };
  }
}

export function isDirty(state: ToolPermissionsState): boolean {
  return (
    state.prefs.alwaysAllow.join('\n') !== state.saved.alwaysAllow.join('\n') ||
    state.prefs.alwaysDeny.join('\n') !== state.saved.alwaysDeny.join('\n')
  );
}

export function canSave(state: ToolPermissionsState): boolean {
  return state.status !== 'saving' && isDirty(state);
}

/** invariant: both lists, whole. */
export function saveBody(state: ToolPermissionsState): ChatToolPermissionPrefs {
  return state.prefs;
}

/**
 * why: a shut fold still says where the decisions are.
 *
 * example: "1 allowed, 1 blocked", or "N ask" when nothing is decided.
 */
export function groupSummary(group: ActToolGroup, prefs: ChatToolPermissionPrefs): string {
  const acts = group.tools.filter((tool) => !tool.read);
  const allowed = acts.filter((tool) => ruleFor(prefs, tool.name) === 'allow').length;
  const blocked = group.tools.filter((tool) => ruleFor(prefs, tool.name) === 'deny').length;
  const parts = [
    allowed > 0 ? `${allowed} allowed` : null,
    blocked > 0 ? `${blocked} blocked` : null,
  ].filter((part) => part !== null);
  if (parts.length > 0) return parts.join(', ');
  const reads = group.tools.length - acts.length;
  return [acts.length > 0 ? `${acts.length} ask` : null, reads > 0 ? `${reads} read` : null]
    .filter((part) => part !== null)
    .join(' · ');
}

/**
 * why: decisions saved for tools this build no longer lists (a connector
 * turned off, a tool renamed) are kept, and said, rather than silently
 * dropped on the next Save.
 */
export function unlistedDecisions(
  groups: ActToolGroup[],
  prefs: ChatToolPermissionPrefs
): { name: string; rule: 'allow' | 'deny' }[] {
  const listed = new Set(groups.flatMap((group) => group.tools.map((tool) => tool.name)));
  return [...prefs.alwaysAllow, ...prefs.alwaysDeny]
    .filter((name) => !listed.has(name))
    .map((name) => ({ name, rule: prefs.alwaysDeny.includes(name) ? 'deny' : 'allow' }));
}
