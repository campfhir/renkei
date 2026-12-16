/**
 * invariant: a connector is an outside system a person connected (Jira,
 * Outlook), and what a bot may do with one is its owner's choice. The tools
 * Renkei brings itself are sorted into three standings; everything else is
 * `chosen`, a connector's tool set on the bot's "What it may do" tab.
 *
 * invariant: `given`: every bot has them, with nothing to switch. Leaving a
 * card on its owner's Home feed is how a bot says something; what Renkei
 * remembers about its owner is read, never changed; and its own scratch space
 * is where it reads, converts and charts files. A given tool that changes
 * something runs without asking its owner, unless its author held it back by
 * name (`withGiven`).
 *
 * security: `browser`: the one capability with a switch. Opening pages in the
 * isolated browser, crawling a site and fetching from the web reach outside
 * Renkei, so a bot's owner says whether it may. `never`: not offered to a bot
 * at all. Editing bots and deciding their approvals, the activity log, bulk
 * document jobs and deployments are a person's or an administrator's to use.
 *
 * invariant: `saveAgent` (save.ts) is where the given tools are put on a bot,
 * on every save from every screen, so the list a run reads is complete. "What
 * it may do" never draws them and sends them back as it got them.
 */

import { connectorKeyForTool } from '@/lib/mcp-tools/tool-connector';

export type PlatformStanding = 'given' | 'browser' | 'never' | 'chosen';

/** invariant: catalog keys (connector-catalog.ts) of what every bot has. */
const GIVEN_CONNECTORS: ReadonlySet<string> = new Set(['cards', 'user-memory', 'sandbox']);

/** invariant: catalog keys of what no bot is offered. */
const NEVER_CONNECTORS: ReadonlySet<string> = new Set([
  'agents',
  'logs',
  'batch-jobs',
  'deployments',
]);

/**
 * invariant: the sandbox's tools that reach the web: the browser, a crawl, a
 * fetch by address.
 */
const WEB_TOOL = /^sandbox_(browser_|crawl_|fetch_page$|download_url$)/;

export function platformStanding(tool: string): PlatformStanding {
  const connector = connectorKeyForTool(tool);
  if (connector === null) return 'chosen';
  if (NEVER_CONNECTORS.has(connector)) return 'never';
  if (!GIVEN_CONNECTORS.has(connector)) return 'chosen';
  return connector === 'sandbox' && WEB_TOOL.test(tool) ? 'browser' : 'given';
}

export function withoutGiven(tools: readonly string[]): string[] {
  return tools.filter((tool) => platformStanding(tool) !== 'given');
}

export interface GivenCandidate {
  name: string;
  kind: 'read' | 'act';
  /**
   * invariant: called only by a card's buttons, or standing in for another
   * tool: a bot has no card to press.
   */
  appOnly: boolean;
  previewOf: string | null;
}

/**
 * invariant: every given tool the owner has is put on, after what was sent.
 * One that changes something goes among the actions the bot runs without
 * asking, unless the author sent that tool by name: then it stands as they
 * sent it.
 *
 * why: so a bot from before every bot had these keeps asking where it asked,
 * and the full builder, which lists every tool, can still hold one back.
 */
export function withGiven(
  sent: { tools: readonly string[]; allowedActions: readonly string[] },
  catalog: readonly GivenCandidate[]
): { tools: string[]; allowedActions: string[] } {
  const named = new Set(sent.tools);
  const added = catalog.filter(
    (tool) =>
      !tool.appOnly &&
      !tool.previewOf &&
      platformStanding(tool.name) === 'given' &&
      !named.has(tool.name)
  );
  return {
    tools: [...sent.tools, ...added.map((tool) => tool.name)],
    allowedActions: [
      ...sent.allowedActions,
      ...added.filter((tool) => tool.kind === 'act').map((tool) => tool.name),
    ],
  };
}
