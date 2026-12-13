/**
 * A chat space's (or code space's) own tool settings for its chats:
 * Allow (an act tool runs without asking in every chat of the space) and
 * Ask (a tool that only reads, made to ask first). A chat can still block
 * a tool or make it ask for itself, the person's own blocks still refuse
 * it, and the organization's locked high-risk tools ask whatever this
 * says (tool-decision.ts). Stored on the space
 * (`spaces.tool_permissions`, migration 198); edited by the
 * space's editors from its settings.
 */

import { getDataStore } from '@renkei/db';
import { isRecord } from '@renkei/guards';
import { TOOL_NAME } from './permission-rules';

export interface SpaceToolSettings {
  /** Act tools that run without asking in the space's chats; sorted, unique. */
  allow: string[];
  /** Tools that ask first in the space's chats (reading ones made to ask); sorted, unique. */
  ask: string[];
}

export const NO_SPACE_TOOL_SETTINGS: SpaceToolSettings = { allow: [], ask: [] };

function names(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(
      raw.filter((entry): entry is string => typeof entry === 'string' && TOOL_NAME.test(entry))
    ),
  ].sort();
}

/** Whatever jsonb hands back; a name on both lists asks (the stricter answer). */
export function parseSpaceToolSettings(stored: unknown): SpaceToolSettings {
  if (!isRecord(stored)) return NO_SPACE_TOOL_SETTINGS;
  const ask = names(stored.ask);
  return { allow: names(stored.allow).filter((name) => !ask.includes(name)), ask };
}

export type SpaceToolRule = 'allow' | 'ask' | 'clear';

export function isSpaceToolRule(value: unknown): value is SpaceToolRule {
  return value === 'allow' || value === 'ask' || value === 'clear';
}

/** The settings with one tool moved onto `rule`'s list (and off the other); 'clear' takes it off both. */
export function withSpaceToolRule(
  settings: SpaceToolSettings,
  name: string,
  rule: SpaceToolRule
): SpaceToolSettings {
  const allow = settings.allow.filter((entry) => entry !== name);
  const ask = settings.ask.filter((entry) => entry !== name);
  if (rule === 'allow') allow.push(name);
  if (rule === 'ask') ask.push(name);
  return { allow: allow.sort(), ask: ask.sort() };
}

/** Put one setting on a space: read fresh, change, write back; null when the name or space is wrong. */
export async function rememberSpaceToolRule(
  spaceId: string,
  name: string,
  rule: SpaceToolRule
): Promise<SpaceToolSettings | null> {
  if (!TOOL_NAME.test(name)) return null;
  const space = await getDataStore().spaces.get(spaceId);
  if (!space) return null;
  const next = withSpaceToolRule(parseSpaceToolSettings(space.toolPermissions), name, rule);
  const empty = next.allow.length === 0 && next.ask.length === 0;
  // Settings, not activity: the space keeps its place in the person's list.
  await getDataStore().spaces.update(spaceId, {
    toolPermissions: empty ? null : next,
    keepUpdatedAt: true,
  });
  return next;
}
