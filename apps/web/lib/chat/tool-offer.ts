/**
 * Which tools a chat's request declares up front, from how the
 * organization's people have used them. A tool's definition rides on
 * every request it is declared in, read or not; one behind find_tools
 * (tool-discovery.ts) costs a call the first time a chat needs it. So:
 *
 * - A connector's tool outside the core set (tool-surface.ts) goes up
 *   front when it is among the tools people call most: the search for it
 *   is the common case, not the exception.
 * - One of the chat's own tools (its files, charts, pictures, git) is
 *   left behind find_tools when the system prompt names it nowhere and
 *   people hardly call it. Only once enough of their calls are on record
 *   to tell: before that, every built-in tool is declared, as it always
 *   was.
 *
 * People's calls only. A bot's tools are its own list, set by whoever
 * made it, and what bots call says nothing about what a chat needs.
 * Pure: the counts are read in tool-popularity.ts.
 */

/** The connector a chat's own tools are counted under (platform-tools/shared.ts). */
export const BUILT_IN_CONNECTOR = 'renkei';

/** Built-in calls on record before any built-in tool is left behind find_tools. */
export const BUILT_IN_CALLS_NEEDED = 300;
/** The built-in tools kept up front for being called, beyond those the prompt names. */
export const BUILT_INS_UP_FRONT = 30;
/** The connector tools outside the core set that go up front. */
export const CONNECTOR_TOOLS_UP_FRONT = 12;
/** Calls before a connector tool counts as one people reach for. */
export const CONNECTOR_CALLS_NEEDED = 20;

/** A tool's calls by people over the window, as the usage ledger counts them. */
export interface ToolCount {
  tool: string;
  connector: string | null;
  calls: number;
}

export interface ToolOffer {
  /** Enough built-in calls are on record to leave the unused ones behind find_tools. */
  defersBuiltIns: boolean;
  /** The built-in tools people call most. */
  popularBuiltIns: ReadonlySet<string>;
  /** The connector tools people call most, most called first. */
  popularConnectorTools: readonly string[];
}

/** Nothing known: every built-in tool is declared and no connector tool is promoted. */
export const NO_OFFER: ToolOffer = {
  defersBuiltIns: false,
  popularBuiltIns: new Set(),
  popularConnectorTools: [],
};

const byCalls = (a: ToolCount, b: ToolCount) => b.calls - a.calls || a.tool.localeCompare(b.tool);

export function toolOfferFrom(counts: readonly ToolCount[]): ToolOffer {
  const builtIns = counts.filter((row) => row.connector === BUILT_IN_CONNECTOR).sort(byCalls);
  const connectorTools = counts
    .filter((row) => row.connector !== BUILT_IN_CONNECTOR && row.calls >= CONNECTOR_CALLS_NEEDED)
    .sort(byCalls);
  return {
    defersBuiltIns: builtIns.reduce((sum, row) => sum + row.calls, 0) >= BUILT_IN_CALLS_NEEDED,
    popularBuiltIns: new Set(builtIns.slice(0, BUILT_INS_UP_FRONT).map((row) => row.tool)),
    popularConnectorTools: connectorTools.slice(0, CONNECTOR_TOOLS_UP_FRONT).map((row) => row.tool),
  };
}

/** The tool names a text spells out in full; a family named by a star (code_git_*) names none. */
export function toolNamesIn(text: string): Set<string> {
  return new Set(text.match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b(?!_?\*)/g) ?? []);
}

/**
 * Whether one of the chat's own tools waits behind find_tools: the prompt
 * tells the model to call it nowhere, and people have not been calling it.
 */
export function defersBuiltIn(
  name: string,
  offer: ToolOffer,
  namedInPrompt: ReadonlySet<string>
): boolean {
  return offer.defersBuiltIns && !namedInPrompt.has(name) && !offer.popularBuiltIns.has(name);
}
