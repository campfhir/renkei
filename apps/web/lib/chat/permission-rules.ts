/**
 * why: this half has no database in sight because the Preferences form renders
 * it in the browser. permission-prefs.ts holds the accessors and reaches `pg`;
 * a client component that imported it would drag the database driver into the
 * bundle.
 *
 * invariant: three answers per tool: ask (the default: the turn parks and the
 * card asks), allow (runs unasked), or deny (never offered to the model, and
 * refused if it calls the name from memory).
 */

/** example: `jira_create_issue`, `chat_write_file`: tool names as the model calls them. */
export const TOOL_NAME = /^[A-Za-z0-9_.-]{1,200}$/;

export interface ChatToolPermissionPrefs {
  /** invariant: sorted, unique. */
  alwaysAllow: string[];
  /** invariant: sorted, unique; never also in alwaysAllow. */
  alwaysDeny: string[];
}

export type ToolPermissionRule = 'ask' | 'allow' | 'deny';

export const DEFAULT_CHAT_TOOL_PERMISSION_PREFS: ChatToolPermissionPrefs = {
  alwaysAllow: [],
  alwaysDeny: [],
};

function names(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(
      raw.filter((entry): entry is string => typeof entry === 'string' && TOOL_NAME.test(entry))
    ),
  ].sort();
}

/**
 * invariant: anything unrecognisable in the stored jsonb is "ask every time". A
 * name on both lists is blocked: the stricter answer wins, and a page that let
 * both be set for one tool would be a bug, not a choice.
 */
export function parseChatToolPermissionPrefs(stored: unknown): ChatToolPermissionPrefs {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return DEFAULT_CHAT_TOOL_PERMISSION_PREFS;
  }
  const raw: Record<string, unknown> = { ...stored };
  const alwaysDeny = names(raw.alwaysDeny);
  const denied = new Set(alwaysDeny);
  const alwaysAllow = names(raw.alwaysAllow).filter((name) => !denied.has(name));
  return { alwaysAllow, alwaysDeny };
}

/**
 * invariant: the person's lists are kept per kind of chat session: an ordinary
 * chat, a chat space's chat, a code space's chat. An agent keeps its own
 * allowed actions instead.
 */
export const CHAT_SESSION_KINDS = ['chat', 'space', 'code'] as const;
export type ChatSessionKind = (typeof CHAT_SESSION_KINDS)[number];

export function isChatSessionKind(value: unknown): value is ChatSessionKind {
  return value === 'chat' || value === 'space' || value === 'code';
}

export type ChatToolPermissionDoc = Record<ChatSessionKind, ChatToolPermissionPrefs>;

/**
 * why: a document from before the kinds were kept apart is one pair of lists at
 * the top. It applies to every kind, so nobody's decisions change the day the
 * kinds split.
 */
export function parseChatToolPermissionDoc(stored: unknown): ChatToolPermissionDoc {
  const record =
    typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? stored : null;
  const legacy =
    record !== null && (Reflect.has(record, 'alwaysAllow') || Reflect.has(record, 'alwaysDeny'));
  const of = (kind: ChatSessionKind) =>
    parseChatToolPermissionPrefs(
      record === null ? null : legacy ? record : Reflect.get(record, kind)
    );
  return { chat: of('chat'), space: of('space'), code: of('code') };
}

export function ruleFor(prefs: ChatToolPermissionPrefs, name: string): ToolPermissionRule {
  if (prefs.alwaysDeny.includes(name)) return 'deny';
  if (prefs.alwaysAllow.includes(name)) return 'allow';
  return 'ask';
}

export function withRule(
  prefs: ChatToolPermissionPrefs,
  name: string,
  rule: ToolPermissionRule
): ChatToolPermissionPrefs {
  return parseChatToolPermissionPrefs({
    alwaysAllow: [...prefs.alwaysAllow.filter((entry) => entry !== name)].concat(
      rule === 'allow' ? [name] : []
    ),
    alwaysDeny: [...prefs.alwaysDeny.filter((entry) => entry !== name)].concat(
      rule === 'deny' ? [name] : []
    ),
  });
}

export interface ActToolEntry {
  name: string;
  label: string;
  /**
   * invariant: a tool that only reads never asks, so Allow means nothing for
   * it, but it can still be blocked (here or always) from Preferences or the
   * chat's Tools dialog. Absent for a tool that acts.
   */
  read?: true;
}

export interface ActToolGroup {
  /** invariant: the connector's capability key, or one of the two in-app keys below. */
  key: string;
  label: string;
  tools: ActToolEntry[];
}

export const CHAT_OWN_TOOLS_KEY = 'renkei-chat';
export const CODE_TOOLS_KEY = 'renkei-code';
