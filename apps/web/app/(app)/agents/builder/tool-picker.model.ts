import { MAX_AGENT_TOOLS } from '@renkei/agents';
import type { ToolDescriptor } from '@/lib/mcp-tools/tool-catalog';
import { friendlyToolName } from '@/lib/tool-name';

export interface ToolGroup {
  connector: string;
  list: ToolDescriptor[];
  /** invariant: counts only this group's tools that match the search. */
  picked: number;
}

/** invariant: a card's preview twin and app-only tools are not tools an agent may be given. */
export function offeredTools(tools: ToolDescriptor[]): ToolDescriptor[] {
  return tools.filter((tool) => !tool.appOnly && !tool.previewOf);
}

function matches(tool: ToolDescriptor, query: string): boolean {
  return (
    tool.name.toLowerCase().includes(query) ||
    friendlyToolName(tool.name, tool.title).toLowerCase().includes(query) ||
    (tool.description ?? '').toLowerCase().includes(query) ||
    (tool.connector ?? '').toLowerCase().includes(query)
  );
}

/**
 * why: groups with a selected tool come first, and within a group the selected
 * tools, so the current reach reads at a glance.
 */
export function toolGroups(
  offered: ToolDescriptor[],
  filter: string,
  selected: readonly string[]
): ToolGroup[] {
  const chosen = new Set(selected);
  const query = filter.trim().toLowerCase();
  const found = query ? offered.filter((tool) => matches(tool, query)) : offered;
  const byConnector = new Map<string, ToolDescriptor[]>();
  for (const tool of found) {
    const key = tool.connector ?? 'other';
    byConnector.set(key, [...(byConnector.get(key) ?? []), tool]);
  }
  return [...byConnector.entries()]
    .map(([connector, list]) => ({
      connector,
      list: [...list].sort(
        (a, b) =>
          Number(chosen.has(b.name)) - Number(chosen.has(a.name)) || a.name.localeCompare(b.name)
      ),
      picked: list.filter((tool) => chosen.has(tool.name)).length,
    }))
    .sort(
      (a, b) =>
        Number(b.picked > 0) - Number(a.picked > 0) || a.connector.localeCompare(b.connector)
    );
}

export function toggledTools(selected: readonly string[], name: string): string[] {
  return selected.includes(name) ? selected.filter((tool) => tool !== name) : [...selected, name];
}

/**
 * why: selected tools the owner no longer has are shown so they can be removed,
 * since the save will refuse them.
 */
export function missingTools(selected: readonly string[], offered: ToolDescriptor[]): string[] {
  const known = new Set(offered.map((tool) => tool.name));
  return selected.filter((name) => !known.has(name));
}

export function toolCount(selected: readonly string[]): { text: string; over: boolean } {
  return {
    text: `${selected.length} of at most ${MAX_AGENT_TOOLS} selected`,
    over: selected.length > MAX_AGENT_TOOLS,
  };
}

export function groupHeading(group: Pick<ToolGroup, 'connector' | 'picked'>): string {
  // why: a connector is named by its key, except the app's own bots, whose key
  // still says what they were called before.
  const name = group.connector.startsWith('mcp-')
    ? `${group.connector.slice(4)} (MCP server)`
    : group.connector === 'agents'
      ? 'bots'
      : group.connector;
  return group.picked > 0 ? `${name} · ${group.picked} selected` : name;
}

export function emptyListMessage(offeredCount: number): string {
  return offeredCount === 0 ? 'Connect an account to give your bots tools.' : 'No tools match.';
}

/** invariant: a read tool the agent calls itself; a change it only proposes. */
export function toolKindLabel(kind: ToolDescriptor['kind']): string {
  return kind === 'read' ? 'reads' : 'changes — staged';
}
