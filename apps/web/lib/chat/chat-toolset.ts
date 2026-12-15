/**
 * One chat's toolset as a list to read and switch: every connector the
 * person can offer the chat, whether it is on, and whether the chat's
 * space keeps it on. What the page's Tools dialog works out in the
 * browser (tools-dialog.model.ts), worked out here for a caller with no
 * catalog of its own: the CLI's `/tools`.
 *
 * Pure: the route reads the chat, its space and the person's default and
 * hands them in.
 */

import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { productOfKey } from '@/lib/connectors/instance-keys';
import { CODE_SPACE_CONNECTORS, type ChatToolConfig } from './tool-config';

export interface ToolsetRow {
  key: string;
  /** What the person calls it: the catalog's name, or a remote server's own. */
  label: string;
  /** How many tools it brings. */
  tools: number;
  on: boolean;
  /** On whatever the chat says: a code space's git hosts. */
  locked: boolean;
}

/** The connectors a chat of this kind cannot switch off. */
export function lockedConnectors(spaceKind: 'chat' | 'code' | null): readonly string[] {
  return spaceKind === 'code' ? CODE_SPACE_CONNECTORS : [];
}

/** The rows `/tools` lists, by name. `effective` is the toolset the next turn runs with. */
export function toolsetRows(
  options: readonly { key: string; count: number; label?: string }[],
  effective: ChatToolConfig,
  spaceKind: 'chat' | 'code' | null
): ToolsetRow[] {
  const on = new Set(effective.connectors.map(productOfKey));
  const locked = lockedConnectors(spaceKind);
  return options
    .map((option) => ({
      key: option.key,
      label:
        option.label ??
        CONNECTOR_CATALOG.find((entry) => entry.capabilityKey === option.key)?.label ??
        option.key,
      tools: option.count,
      on: on.has(option.key) || locked.includes(option.key),
      locked: locked.includes(option.key),
    }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key));
}

export type Switched =
  { ok: true; config: ChatToolConfig } | { ok: false; reason: 'unknown' | 'locked' };

/**
 * The chat's own toolset after one connector is switched: the whole list
 * it ran with, with that one added or taken out. Switching a connector
 * off takes its choice of servers with it; one the space keeps on, or one
 * the person cannot offer, is refused.
 */
export function switched(
  rows: readonly ToolsetRow[],
  effective: ChatToolConfig,
  key: string,
  on: boolean
): Switched {
  const row = rows.find((each) => each.key === key);
  if (!row) return { ok: false, reason: 'unknown' };
  if (row.locked && !on) return { ok: false, reason: 'locked' };
  const next = new Set(effective.connectors);
  if (on) next.add(key);
  else for (const entry of next) if (productOfKey(entry) === key) next.delete(entry);
  return { ok: true, config: { connectors: [...next].sort() } };
}
