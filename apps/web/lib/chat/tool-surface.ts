/**
 * why: two sources are joined, and a tool must appear in both. The catalog
 * (tool-catalog.ts, in-process) is authoritative for which connector a tool
 * belongs to and whether it is app-only (a preview card's buttons, never for
 * a model). The MCP `tools/list` of the app's own endpoint, called with a
 * token minted for the person, is authoritative for the input schema and for
 * "exists right now, past every gate".
 *
 * why: nothing is minted when the toolset yields no MCP tools, so a chat
 * about nothing in particular costs no token row.
 *
 * why: only the core connectors, the always-on set and a code space's
 * CODE_SPACE_EAGER_TOOLS are offered up front. The rest of what the person
 * turned on is `discoverable`, unseen until the model asks for it
 * (tool-discovery.ts's find_tools). Every enabled connector's full tool list
 * on every turn bloats the prompt and, on providers with a hard cap on the
 * tools array (OpenAI's chat-completions dialect: 128), can overflow it.
 */

import type { LlmToolDef } from '@renkei/agent-llm';
import { listServers, mcpCapabilityKey, slugOfCapabilityKey } from '@renkei/connector-mcp';
import { HttpMcpClient, mintRunToken, revokeRunToken, type McpClient } from '@renkei/mcp-client';
import type { McpToolInfo } from '@renkei/mcp-client';
import { listAvailableTools, type ToolDescriptor } from '@/lib/mcp-tools/tool-catalog';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { previewTwinOf } from '@/lib/mcp-tools/act-preview';
import { connectedInstances, type ConnectedInstance } from '@/lib/connectors/connected-instances';
import { parseInstanceKey } from '@/lib/connectors/instance-keys';
import { internalMcpEndpoint } from './internal-origin';
import {
  ALWAYS_ON_CONNECTORS,
  CHAT_ALWAYS_TOOLS,
  CHAT_CORE_CONNECTORS,
  type ChatToolConfig,
} from './tool-config';

/**
 * why: `_preview` tools were once excluded from chat, when a card payload
 * rendered as a folded block of raw JSON. The thread now renders the MCP Apps
 * widget a preview binds to (widget-card.tsx), so they are offered like any
 * other tool. `listChatConnectors` still leaves them out of its counts: a
 * display count, not a gate.
 */
const PREVIEW_SUFFIX = '_preview';

/**
 * security: chat reaches the tools that act through their preview card,
 * never the plain tool. A card's confirm button is an app-only tool the model
 * can never call, so the person pressing it is the only way an act reaches
 * their systems. Offering the plain tool next to its preview would let a
 * model go around the card, whatever its prompt says.
 *
 * invariant: `directConnectors` are the exception. Their plain tools stay
 * offered and their previews are not, because the chat is an unattended code
 * space in auto mode and those connectors are the work itself: the
 * repository's host, the tracker, the wiki (auto-mode.ts). Every other
 * connector in the same chat is still previewed.
 *
 * invariant: `hidden` is the names not offered at all: the plain tool of
 * every previewed act, and in a direct connector the preview. `previewOnly`
 * is the plain tools among them, each with the preview that replaces it, for
 * the runner to refuse a call made from memory and say where to go instead.
 * An act tool with no preview in the catalog (act-preview.ts's
 * PREVIEW_EXEMPT_CONNECTORS) is left as it is.
 */
export interface PreviewRouting {
  hidden: ReadonlySet<string>;
  previewOnly: ReadonlyMap<string, string>;
  /**
   * security: blocking `jira_delete_comment` in Preferences must close the
   * card that would run it as well, so the previews of blocked tools are left
   * out of the surface and refused by the runner.
   */
  blockedPreviews: ReadonlySet<string>;
}

export function previewRouting(
  catalog: ToolDescriptor[],
  directConnectors: ReadonlySet<string> = new Set(),
  blocked: ReadonlySet<string> = new Set()
): PreviewRouting {
  const names = new Set(catalog.map((descriptor) => descriptor.name));
  const hidden = new Set<string>();
  const previewOnly = new Map<string, string>();
  const blockedPreviews = new Set<string>();
  for (const tool of blocked) {
    const twin = previewTwinOf(tool, names);
    if (twin !== null) blockedPreviews.add(twin);
  }
  for (const descriptor of catalog) {
    if (descriptor.kind !== 'act' || descriptor.appOnly) continue;
    if (descriptor.name.endsWith(PREVIEW_SUFFIX)) continue;
    const twin = previewTwinOf(descriptor.name, names);
    if (twin === null) continue;
    if (descriptor.connector !== null && directConnectors.has(descriptor.connector)) {
      hidden.add(twin);
    } else {
      hidden.add(descriptor.name);
      previewOnly.set(descriptor.name, twin);
    }
  }
  return { hidden, previewOnly, blockedPreviews };
}

export interface DiscoverableTool {
  connector: string;
  def: LlmToolDef;
  /**
   * invariant: set when the connector key is not the name for the tool's
   * group: the platform's own deferred tools (platform-tools/), which belong
   * to no connector.
   */
  label?: string;
  /**
   * invariant: set for a remote MCP server's tool: the server's name and
   * the context its admin wrote for it.
   *
   * why: find_tools searches these beside the tool's own words, so "claims"
   * finds a server the admin described as the claims system.
   */
  server?: { name: string; context: string };
}

/**
 * invariant: a remote MCP server's key is `mcp-<slug>`. A server is never
 * core, so its tools are never offered up front, only found with find_tools.
 */
export function isMcpServerConnector(connector: string | null): boolean {
  return connector !== null && slugOfCapabilityKey(connector) !== null;
}

export interface PartitionedChatTools {
  eager: LlmToolDef[];

  discoverable: DiscoverableTool[];
}

export interface EagerExtras {
  tools?: readonly string[];
}

export function partitionChatTools(
  catalog: ToolDescriptor[],
  mcpTools: McpToolInfo[],
  config: ChatToolConfig,
  eagerExtras: EagerExtras = {}
): PartitionedChatTools {
  const wanted = new Set(config.connectors);
  const core = new Set(CHAT_CORE_CONNECTORS);
  // why: a previewed act's preview takes its place up front. The pull-request
  // tools a code chat is told to use by name are offered as their previews.
  const catalogNames = new Set(catalog.map((descriptor) => descriptor.name));
  const eagerByName = new Set(
    (eagerExtras.tools ?? []).flatMap((tool) => {
      const twin = previewTwinOf(tool, catalogNames);
      return twin === null ? [tool] : [tool, twin];
    })
  );
  const byName = new Map(mcpTools.map((tool) => [tool.name, tool]));
  const eager: LlmToolDef[] = [];
  const discoverable: DiscoverableTool[] = [];
  for (const descriptor of catalog) {
    if (descriptor.appOnly) continue;
    const always = CHAT_ALWAYS_TOOLS.includes(descriptor.name);
    if (!always && (!descriptor.connector || !wanted.has(descriptor.connector))) continue;
    const live = byName.get(descriptor.name);
    if (!live) continue;
    const def: LlmToolDef = {
      name: live.name,
      description: live.description || descriptor.description || descriptor.title || live.name,
      inputSchema: live.inputSchema,
    };
    if (
      always ||
      eagerByName.has(descriptor.name) ||
      (descriptor.connector !== null && core.has(descriptor.connector))
    ) {
      eager.push(def);
    } else if (descriptor.connector !== null) {
      // why: reached only when !always, which the filter above already requires
      // a non-null connector for. This narrows the type, not the set.
      discoverable.push({ connector: descriptor.connector, def });
    }
  }
  // why: stable order, because the tool list is part of the cached prompt prefix.
  eager.sort((a, b) => a.name.localeCompare(b.name));
  discoverable.sort((a, b) => a.def.name.localeCompare(b.def.name));
  return { eager, discoverable };
}

/**
 * invariant: the runner runs the tools named here side by side within a
 * round and never asks the person before calling them (turn-runner.ts's
 * `needsPermission`). Anything else runs alone, in order, and behind an ask.
 *
 * why: a preview tool counts as a read although its catalog `kind` is 'act'
 * (org read-only mode must remove it alongside the write it previews).
 * Calling it writes nothing: it renders a card, and only the card's confirm
 * button, an app-only tool the model can never reach, commits anything. An
 * ask before showing a card would be a second confirmation in front of the
 * card's own.
 */
export function readOnlyToolNames(catalog: ToolDescriptor[], tools: LlmToolDef[]): Set<string> {
  const reads = new Set(
    catalog
      .filter(
        (descriptor) => descriptor.kind === 'read' || descriptor.name.endsWith(PREVIEW_SUFFIX)
      )
      .map((descriptor) => descriptor.name)
  );
  return new Set(tools.map((tool) => tool.name).filter((name) => reads.has(name)));
}

export interface ConnectorOption {
  key: string;
  count: number;
  core: boolean;
  /**
   * invariant: set where the catalog has no name for the key: a remote MCP
   * server's own name, as its admin wrote it.
   */
  label?: string;
  /**
   * invariant: set only when the person is connected to more than one server
   * or org of this connector. A chat may be kept to some of them
   * (instance-keys.ts withinInstances).
   */
  instances?: ConnectedInstance[];
}

/**
 * why: the built-ins (ALWAYS_ON_CONNECTORS) are on in every chat, so the
 * picker leaves them out.
 */
export async function listChatConnectors(subject: string): Promise<ConnectorOption[]> {
  const catalog = await listAvailableTools(subject);
  const counts = new Map<string, number>();
  for (const descriptor of catalog) {
    if (descriptor.appOnly || descriptor.name.endsWith(PREVIEW_SUFFIX)) continue;
    if (!descriptor.connector || ALWAYS_ON_CONNECTORS.includes(descriptor.connector)) continue;
    if (CHAT_ALWAYS_TOOLS.includes(descriptor.name)) continue;
    counts.set(descriptor.connector, (counts.get(descriptor.connector) ?? 0) + 1);
  }
  // why: a remote MCP server goes by its own name. An unreadable server list
  // leaves its key, which still switches it on.
  const anyServer = [...counts.keys()].some(isMcpServerConnector);
  const servers = anyServer ? await listServers() : null;
  const names = new Map(
    (servers?.ok ? servers.val : []).map((server) => [mcpCapabilityKey(server.slug), server.name])
  );
  const instances = await connectedInstances(subject);
  return [...counts.entries()]
    .map(([key, count]) => {
      const label = names.get(key);
      const servers = instances.get(key) ?? [];
      return {
        key,
        count,
        core: CHAT_CORE_CONNECTORS.includes(key),
        ...(label ? { label } : {}),
        ...(servers.length > 1 ? { instances: servers } : {}),
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

export interface ChatToolSurface {
  tools: LlmToolDef[];

  discoverable: DiscoverableTool[];

  readOnlyTools: ReadonlySet<string>;
  /** invariant: plain act tool to the preview that stands in for it (previewRouting). */
  previewOnly: ReadonlyMap<string, string>;

  blockedPreviews: ReadonlySet<string>;
  /**
   * invariant: tool name to the MCP Apps widget its result renders as, from
   * `tools/list`'s `_meta.ui.resourceUri` (widgets.ts's `previewToolMeta`).
   * The turn runner stamps it onto a matching call's tool_result block so the
   * thread renders the card instead of the result's raw text.
   */
  widgetResourceUris: ReadonlyMap<string, string>;
  mcp: McpClient | null;
  /**
   * invariant: true when the tool endpoint did not answer. The turn then
   * runs with no connector tools, which is a fault to report, not a chat that
   * has none enabled.
   */
  unavailable?: boolean;
  /** invariant: safe to call more than once. */
  release(): Promise<void>;
}

/**
 * why: read once per turn that has any remote MCP server's tool. A failed
 * read leaves the tools discoverable by their own words.
 */
async function attachServerContext(discoverable: DiscoverableTool[]): Promise<void> {
  if (!discoverable.some((entry) => isMcpServerConnector(entry.connector))) return;
  const servers = await listServers();
  if (!servers.ok) return;
  const bySlug = new Map(servers.val.map((server) => [server.slug, server]));
  for (const entry of discoverable) {
    const slug = slugOfCapabilityKey(entry.connector);
    const server = slug ? bySlug.get(slug) : undefined;
    if (server) entry.server = { name: server.name, context: server.context };
  }
}

export async function resolveChatToolSurface(input: {
  subject: string;
  roles: string[];
  config: ChatToolConfig;
  ttlSeconds: number;
  /**
   * invariant: tool names the person blocked (permission-prefs.ts) are
   * neither offered up front nor discoverable, so the model never sees a verb
   * it may not use. The runner still refuses a call to one made from memory.
   */
  excluded?: ReadonlySet<string>;
  /**
   * security: the sandbox scratch space the turn's token stages in
   * (sandbox-scope.ts), so the sandbox tools list and read this chat's files
   * and no other's.
   */
  sandboxScope?: string;
  /**
   * invariant: empty unless the chat is a code space's in auto mode. See
   * PreviewRouting.
   */
  directConnectors?: ReadonlySet<string>;

  eager?: EagerExtras;
}): Promise<ChatToolSurface> {
  const catalog = await listAvailableTools(input.subject, { roles: input.roles });
  const excluded = input.excluded ?? new Set<string>();
  const routing = previewRouting(catalog, input.directConnectors, excluded);
  const candidates = catalog.filter(
    (descriptor) =>
      !descriptor.appOnly &&
      !excluded.has(descriptor.name) &&
      !routing.blockedPreviews.has(descriptor.name) &&
      !routing.hidden.has(descriptor.name) &&
      (CHAT_ALWAYS_TOOLS.includes(descriptor.name) ||
        (descriptor.connector !== null && input.config.connectors.includes(descriptor.connector)))
  );
  if (candidates.length === 0) {
    return {
      tools: [],
      discoverable: [],
      readOnlyTools: new Set(),
      previewOnly: routing.previewOnly,
      blockedPreviews: routing.blockedPreviews,
      widgetResourceUris: new Map(),
      mcp: null,
      release: async () => {},
    };
  }

  const token = await mintRunToken({
    subject: input.subject,
    agentId: null,
    ttlSeconds: input.ttlSeconds,
    roles: input.roles,
    ...(input.sandboxScope ? { sandboxScope: input.sandboxScope } : {}),
    // invariant: the servers and orgs the chat is kept to, which the endpoint
    // checks on every call. A connector with none named is left whole.
    connectorInstances: input.config.connectors.filter((key) => parseInstanceKey(key) !== null),
  });
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await revokeRunToken(token);
  };
  const mcp = new HttpMcpClient(internalMcpEndpoint(), token, {
    clientName: 'renkei-chat',
  });
  try {
    // why: one retry. The endpoint is this process's own, so a first-call
    // failure is usually a cold route or a dropped connection, not an outage.
    const live = await mcp
      .initialize()
      .then(() => mcp.listTools())
      .catch(async () => {
        await mcp.initialize();
        return mcp.listTools();
      });
    const { eager, discoverable } = partitionChatTools(
      candidates,
      live,
      input.config,
      input.eager ?? {}
    );
    await attachServerContext(discoverable);
    const allOffered = [...eager, ...discoverable.map((entry) => entry.def)];
    const offeredNames = new Set(allOffered.map((tool) => tool.name));
    const widgetResourceUris = new Map(
      live.flatMap((tool) =>
        tool.uiResourceUri && offeredNames.has(tool.name)
          ? [[tool.name, tool.uiResourceUri] as const]
          : []
      )
    );
    return {
      tools: eager,
      discoverable,
      readOnlyTools: readOnlyToolNames(candidates, allOffered),
      previewOnly: routing.previewOnly,
      blockedPreviews: routing.blockedPreviews,
      widgetResourceUris,
      mcp,
      release,
    };
  } catch (error) {
    // why: the endpoint being unreachable is a deployment fault, not the
    // person's, so the turn proceeds without tools and says so in the log.
    logger.warn(
      "{actor}'s chat turn could not reach the tool endpoint; the turn proceeds with no tools: {error}",
      {
        component: 'chat/tools',
        ...(await whoIs(input.subject)),
        error: error instanceof Error ? error.message : String(error),
      }
    );
    await release();
    return {
      tools: [],
      discoverable: [],
      readOnlyTools: new Set(),
      previewOnly: routing.previewOnly,
      blockedPreviews: routing.blockedPreviews,
      widgetResourceUris: new Map(),
      mcp: null,
      unavailable: true,
      release: async () => {},
    };
  }
}
