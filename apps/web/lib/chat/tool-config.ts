/**
 * invariant: the chat's own setting wins, the space's applies to chats
 * without one, and what applies when neither says depends on where the chat
 * is. An ordinary chat starts from the person's own saved chat default
 * (tool-prefs.ts), else the core set; a code space's chat from the person's
 * own saved code-space default, else the code default. The two personal
 * defaults are separate preferences: one saved with mail and tickets in mind
 * never leaks into the other. A new code space is given its owner's code
 * default at creation, so most code chats find a toolset on their space.
 *
 * invariant: pure. The tool catalog and the MCP list are joined in
 * tool-surface.ts. The person's saved default is resolved by the caller (it
 * needs the database) and passed in, same as chat and space here.
 */

/**
 * why: all of these are built in now (ALWAYS_ON_CONNECTORS), so this is only
 * the starting point a saved toolset is measured against. `logs` is
 * deliberately left out: it is not something a chat should reach for without
 * the person opting in.
 */
export const CHAT_CORE_CONNECTORS: readonly string[] = ['agents', 'cards', 'knowledge', 'sandbox'];

/**
 * invariant: on in every chat, chat space and code space, whatever the
 * toolset says, and never listed in a picker (listChatConnectors leaves them
 * out), so there is nothing to switch. Logs, batch jobs and deployments stay
 * a choice.
 *
 * security: these are Renkei's own features, each reaching only what its
 * person may: their bots, their feed's cards, the knowledge they can read,
 * their memory (none in a temporary chat, temporary.ts), their scratch space,
 * and the projects they are on, where a chat does what their role lets them
 * do on the project's pages (lib/mcp-tools/projects).
 */
export const ALWAYS_ON_CONNECTORS: readonly string[] = [
  'agents',
  'cards',
  'knowledge',
  'projects',
  'sandbox',
  'user-memory',
];

/** why: always offered whatever the toolset, because they carry no connector risk. */
export const CHAT_ALWAYS_TOOLS: readonly string[] = ['whoami', 'resolve_date'];

/**
 * why: the project's repository lives on Bitbucket or GitHub, and the code_*
 * tools stop at the push: opening the pull request, reading its comments and
 * watching the pipeline or workflow are the connector's own tools. A code
 * chat without them would be told by its own prompt to call
 * bitbucket_create_pull_request or github_create_pull_request and have
 * nowhere to find it.
 *
 * why: both ride along on every code space, whichever one backs it. Locking a
 * connector nobody connected is harmless (it registers no tools, same as any
 * other unconnected entry in a chosen toolset), and it spares every caller
 * here from having to know the space's repo provider just to build its
 * default toolset. The picker shows these checked and locked.
 */
export const CODE_SPACE_CONNECTORS: readonly string[] = ['atlassian-bitbucket', 'github'];

/**
 * why: where a code space's chat starts when neither it nor its space has
 * chosen a toolset: the repository's host, the tracker and the wiki the work
 * is described in, the organization's knowledge, the sandbox's browser and
 * fetch for anything at a URL, and how the space's environments stand
 * (deployments and application health). Not the platform's own agents and
 * cards, which an ordinary chat starts with and a developer's chat has no
 * call for.
 *
 * invariant: sorted, like a parsed config. A person's own code-space default
 * starts from this and falls back to it (tool-prefs.ts).
 */
export const CODE_SPACE_DEFAULT_CONNECTORS: readonly string[] = [
  'atlassian-bitbucket',
  'atlassian-confluence',
  'deployments',
  'github',
  'jira',
  'jsm',
  'knowledge',
  'sandbox',
];

/**
 * why: offered up front on every request rather than behind find_tools
 * (tool-surface.ts). Beside the core connectors' tools, these are the calls
 * the code brief names outright, so the model never has to search for how to
 * open the pull request it was told to open. The rest of Bitbucket
 * (repositories, permissions, source browsing) and all of Jira and Confluence
 * stay discoverable: one call away, never in the prompt's prefix on every
 * turn.
 */
export const CODE_SPACE_EAGER_TOOLS: readonly string[] = [
  'bitbucket_create_pull_request',
  'bitbucket_get_pull_request',
  'bitbucket_list_pull_requests',
  'bitbucket_update_pull_request',
  'bitbucket_get_pull_request_diff',
  'bitbucket_list_pr_comments',
  'bitbucket_add_pr_comment',
  'bitbucket_merge_pull_request',
  'bitbucket_list_pipelines',
  'bitbucket_get_pipeline',
  'bitbucket_get_pipeline_step_log',
  // why: the GitHub equivalents are named here too, so a GitHub-backed space
  // gets the same eager treatment. Naming a tool that never registers (the
  // space's repository is on the other host) costs nothing, the same
  // reasoning as CODE_SPACE_CONNECTORS carrying both.
  'github_create_pull_request',
  'github_get_pull_request',
  'github_list_pull_requests',
  'github_update_pull_request',
  'github_get_pull_request_diff',
  'github_list_pr_comments',
  'github_add_pr_comment',
  'github_merge_pull_request',
  'github_list_workflow_runs',
  'github_get_workflow_run',
  'github_get_workflow_job_log',
];

/**
 * security: auto mode accepts these connectors' acts unasked (auto-mode.ts),
 * and a card nobody is there to press would only stall it, so an auto-mode
 * code chat is offered their plain act tools instead of their preview cards.
 * They are the code default plus the git hosts every code space carries.
 * Every other connector a code chat has (mail, chat messages, meetings,
 * documents, directories) is not code development, so even in auto mode its
 * acts go through a preview card a person decides.
 */
export const AUTO_DIRECT_CONNECTORS: readonly string[] = [
  ...new Set([...CODE_SPACE_CONNECTORS, ...CODE_SPACE_DEFAULT_CONNECTORS]),
];

export type ToolDefaultsKind = 'chat' | 'code';

export interface ChatToolConfig {
  /**
   * invariant: a server or org key beside its connector's keeps the chat to
   * the ones named; with none named, every one the person is connected to.
   */
  connectors: string[];
}

// invariant: a remote MCP server's key is `mcp-<slug>`, and a slug may hold
// underscores. A server or org a chat is kept to is its connector's key, then
// its own (`mirth:<id>`, `salesforce:<org>`;
// lib/connectors/instance-keys.ts).
const CONNECTOR_KEY = /^[a-z][a-z0-9_-]{0,63}(:[A-Za-z0-9_-]{1,64})?$/;

export function parseToolConfig(value: unknown): ChatToolConfig | null {
  let parsed: unknown = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record: { connectors?: unknown } = parsed;
  if (!Array.isArray(record.connectors)) return null;
  const connectors = [...new Set(record.connectors)]
    .filter((entry): entry is string => typeof entry === 'string' && CONNECTOR_KEY.test(entry))
    .sort();
  return { connectors };
}

export function defaultToolConfig(kind: ToolDefaultsKind = 'chat'): ChatToolConfig {
  return {
    connectors: [...(kind === 'code' ? CODE_SPACE_DEFAULT_CONNECTORS : CHAT_CORE_CONNECTORS)],
  };
}

/**
 * invariant: the chat's own, else its space's, else the person's saved
 * default of this kind, else the built-in default for the kind. The caller
 * reads the right saved default; tool-prefs.ts keeps two.
 */
export function effectiveToolConfig(
  chat: ChatToolConfig | null,
  space: ChatToolConfig | null,
  userDefault: ChatToolConfig | null = null,
  kind: ToolDefaultsKind = 'chat'
): ChatToolConfig {
  return chat ?? space ?? userDefault ?? defaultToolConfig(kind);
}

/**
 * invariant: a fresh config, sorted like a parsed one. A chat's own choice
 * never turns a required connector off.
 */
export function withRequiredConnectors(
  config: ChatToolConfig,
  required: readonly string[]
): ChatToolConfig {
  return { connectors: [...new Set([...config.connectors, ...required])].sort() };
}

/**
 * invariant: a code space's git hosts show checked and locked in a picker.
 * The built-ins are on as well, but are not shown at all.
 */
export function lockedConnectors(spaceKind: 'chat' | 'code' | null | undefined): readonly string[] {
  return spaceKind === 'code' ? CODE_SPACE_CONNECTORS : [];
}

export function spaceToolConfig(
  config: ChatToolConfig,
  spaceKind: 'chat' | 'code' | null | undefined
): ChatToolConfig {
  return withRequiredConnectors(config, [...ALWAYS_ON_CONNECTORS, ...lockedConnectors(spaceKind)]);
}

/** vendor: a fresh literal, since the pg driver serializes objects itself. */
export function toolConfigJson(config: ChatToolConfig): { connectors: string[] } {
  return { connectors: [...config.connectors] };
}
