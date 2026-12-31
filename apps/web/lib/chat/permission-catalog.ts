/**
 * Every act tool a chat of this person's could call, grouped the way the
 * Preferences page lists them: one fold per connector, plus the chat's
 * own tools and a code space's. The list a person decides against
 * ahead of time (permission-prefs.ts) — allow or block a tool before it
 * has ever been called, rather than only at the card.
 *
 * Connector tools come from the catalog, past every gate the person is
 * subject to (org policy, provisioning, roles), so a tool they could not
 * call is not offered to decide about. Read tools are left out: reading
 * never asks. The chat's own tools and the code tools are not in the
 * catalog (they run in-process, never over MCP), so their factories are
 * called with nothing behind them purely to read the names off — none of
 * them does anything until executed.
 */

import { friendlyToolName } from '@renkei/agents';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { listAvailableTools } from '@/lib/mcp-tools/tool-catalog';
import { codeDelegateTool } from '@/lib/code/delegate';
import { codeTools } from '@/lib/code/tools';
import { attachmentTools } from './attachment-tools';
import { compactionTools } from './compaction-tools';
import { fileTools } from './file-tools';
import { imageGenerationTool } from './image-tools';
import { chatBotTools } from './agent-ask-tool';
import { memoryTools } from './memory-tools';
import { sandboxFileTools } from './sandbox-file-tools';
import { userMemoryTools } from './user-memory-tools';
import { platformToolsFor } from './platform-tools';
import { CODE_HOSTS } from '@/lib/code/create-space';
import type { LocalTool } from './local-tools';
import {
  CHAT_OWN_TOOLS_KEY,
  CODE_TOOLS_KEY,
  type ActToolEntry,
  type ActToolGroup,
} from './permission-rules';

export {
  CHAT_OWN_TOOLS_KEY,
  CODE_TOOLS_KEY,
  type ActToolEntry,
  type ActToolGroup,
} from './permission-rules';

function actNamesOf(tools: LocalTool[], reads = false): ActToolEntry[] {
  return tools
    .filter((tool) => reads || tool.readOnly !== true)
    .map((tool) => ({
      name: tool.def.name,
      label: friendlyToolName(tool.def.name, null),
      ...(tool.readOnly === true ? { read: true as const } : {}),
    }));
}

/** The chat's in-process act tools — and its read tools too, with `reads` — : files, memory, compaction, staging, and Renkei's own (platform-tools/). */
export function chatOwnActTools(reads = false): ActToolEntry[] {
  // Listed by name whether or not this org has an image model: the catalog is of tools that exist.
  const imageTool = imageGenerationTool({ models: [{ id: '', label: '', model: '' }] });
  return dedupe([
    ...actNamesOf(compactionTools(), reads),
    ...actNamesOf(attachmentTools(), reads),
    ...actNamesOf(sandboxFileTools(), reads),
    ...actNamesOf(fileTools(), reads),
    ...actNamesOf(imageTool ? [imageTool] : [], reads),
    ...actNamesOf(memoryTools(), reads),
    ...actNamesOf(userMemoryTools(), reads),
    // Handing one of the person's agents a task (agent-asks.ts).
    ...actNamesOf(
      chatBotTools({ chat: { id: '', title: null, spaceId: null }, addressedAgentId: null }),
      reads
    ),
    // Listed whether or not this person has a git host connected: the catalog is of tools that exist.
    ...actNamesOf(
      platformToolsFor({
        operator: false,
        codeHosts: CODE_HOSTS,
        briefing: true,
        myContext: true,
      }),
      reads
    ),
  ]);
}

/** A code space's act tools, delegation included (and its read tools, with `reads`). */
export function codeActTools(reads = false): ActToolEntry[] {
  const bound = codeTools({
    target: { subject: '' },
    workspaceId: '',
    repoFullName: '',
    repoProvider: '',
    origin: '',
  });
  return dedupe(actNamesOf([...bound, codeDelegateTool(bound)], reads));
}

function dedupe(entries: ActToolEntry[]): ActToolEntry[] {
  const seen = new Set<string>();
  return entries
    .filter((entry) => (seen.has(entry.name) ? false : (seen.add(entry.name), true)))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The connector's name as the catalog shows it; the key itself when unknown. */
function connectorLabel(key: string): string {
  return CONNECTOR_CATALOG.find((entry) => entry.capabilityKey === key)?.label ?? key;
}

export async function listChatActToolGroups(
  subject: string,
  roles: string[]
): Promise<ActToolGroup[]> {
  return listActToolGroups(subject, roles, {
    previews: false,
    chatOwn: true,
    code: true,
    reads: false,
  });
}

/**
 * Every tool a chat can be offered, reading ones included and flagged
 * (`read`): what Preferences › Tool permissions and a chat's Tool permissions dialog
 * list, since a reading tool can be blocked too even though it never asks.
 */
export async function listChatToolGroups(
  subject: string,
  roles: string[]
): Promise<ActToolGroup[]> {
  return listActToolGroups(subject, roles, {
    previews: false,
    chatOwn: true,
    code: true,
    reads: true,
  });
}

/**
 * The tools a high-risk list is about (@renkei/user-prefs' high-risk.ts):
 *
 *  - 'agents': what an agent can stage — every connector's act tools,
 *    preview tools included (an agent stages a directory write through its
 *    preview), and none of a chat's own;
 *  - 'code': what a code space's chat can call — the chat's own list
 *    (connectors without previews, the chat's own tools, the checkout's);
 *  - 'org': everything either can, for the organization's locked list.
 */
export async function listHighRiskToolGroups(
  subject: string,
  roles: string[],
  kind: 'agents' | 'code' | 'org'
): Promise<ActToolGroup[]> {
  return listActToolGroups(subject, roles, {
    previews: kind !== 'code',
    chatOwn: kind !== 'agents',
    code: kind !== 'agents',
    reads: false,
  });
}

async function listActToolGroups(
  subject: string,
  roles: string[],
  include: { previews: boolean; chatOwn: boolean; code: boolean; reads: boolean }
): Promise<ActToolGroup[]> {
  const catalog = await listAvailableTools(subject, { roles });
  const byConnector = new Map<string, ActToolEntry[]>();
  for (const descriptor of catalog) {
    if (descriptor.appOnly || !descriptor.connector) continue;
    if (descriptor.kind !== 'act' && !include.reads) continue;
    if (!include.previews && descriptor.name.endsWith('_preview')) continue;
    const list = byConnector.get(descriptor.connector) ?? [];
    list.push({
      name: descriptor.name,
      label: friendlyToolName(descriptor.name, descriptor.title),
      ...(descriptor.kind !== 'act' ? { read: true as const } : {}),
    });
    byConnector.set(descriptor.connector, list);
  }
  const groups: ActToolGroup[] = [...byConnector.entries()]
    .map(([key, tools]) => ({ key, label: connectorLabel(key), tools: dedupe(tools) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  if (include.chatOwn) {
    groups.push({
      key: CHAT_OWN_TOOLS_KEY,
      label: 'The chat itself',
      tools: chatOwnActTools(include.reads),
    });
  }
  if (include.code) {
    groups.push({
      key: CODE_TOOLS_KEY,
      label: 'Code spaces',
      tools: codeActTools(include.reads),
    });
  }
  return groups.filter((group) => group.tools.length > 0);
}
