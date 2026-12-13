/**
 * MCP HTTP endpoint using mcp-handler.
 *
 * Handles JSON-RPC 2.0 messages via HTTP POST.
 * Caches server per (tenantId, accountId) to avoid recreating and registering
 * 43+ tools on every request. Cache persists for the lifetime of the Next.js process.
 */

import { createHash, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createMcpHandler } from 'mcp-handler';
import { getDataStore, describeActor, describeAgent, actorFields, agentFields } from '@renkei/db';
import { attemptFromHeaders, withAttempt } from '@/lib/mcp-tools/attempt-context';
import { runIdFromHeaders, withRun } from '@/lib/mcp-tools/run-context';
import { getOrgSettings } from '@renkei/settings';
import { getOrigin } from '@/lib/get-origin';
import {
  getBearerToken,
  isWidgetConfirmToken,
  resolveAccessToken,
  unauthorizedResponse,
} from '@/lib/mcp-token';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { cacheUserDisplayName } from '@/lib/mcp-tools';
import { resolveConnectorAvailability, registerRenkeiTools } from '@/lib/mcp-tools/registry';
import { withUsageTracking } from '@/lib/mcp-tools/usage-tracking';
import {
  withAppOnlyCallGuard,
  withAppOnlyGate,
  withToolAllowList,
} from '@/lib/mcp-tools/capability-gate';
import { registerWidgetResources } from '@/lib/mcp-tools/widgets';
import { withRedaction } from '@/lib/mcp-tools/redaction-gate';
import {
  createPseudonymizer,
  deriveRedactionKey,
  knownDetectors,
  DEFAULT_MCP_POLICY,
} from '@renkei/redaction';
import { ATLASSIAN, ATLASSIAN_JSM, readAtlassianMetadata } from '@renkei/provider-grants';
import { ATLASSIAN_GATEWAY } from '@renkei/connector-atlassian';
import { delegateGrants, grantFetch, type AuthedFetch } from '@renkei/delegate-client';
import { loadKeyring } from '@renkei/crypto';
import { getIdentityEmail } from '@/lib/identity';
import { buildProjection } from '@/lib/mcp-tools/projection';
import { resolveAudience } from '@/lib/connectors/audience';
import { toolSurfaceVersion } from '@/lib/mcp-tools/surface-version';
import { getHandler, setHandler } from '@/lib/mcp-tools/handler-cache';
import type { MCPToolContext } from '@/lib/mcp-tools/common';
import type { McpServer } from '@modelcontextprotocol/server';

/**
 * Derived once per process from the deployment secret, so a given identifier
 * gets the same pseudonym in every request and every conversation. Deriving it
 * per call would still redact, but the tokens would stop being comparable,
 * which is most of what makes them useful.
 */
const redactionKeyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
const redactionKey = deriveRedactionKey(redactionKeyResult.ok ? redactionKeyResult.val : null);

/**
 * The caller's Jira grant as the context needs it: the site identity from
 * the delegate's description of the grant, and a fetcher the delegate
 * attaches the token to. `revoked` is the one failure the caller must act
 * on — the grant row is gone, so a reconnect is the only way forward.
 */
interface JiraGrantContext {
  auth: AuthedFetch;
  accountId: string;
  cloudId: string;
  siteUrl: string;
  displayName: string;
  requestedScopes: string[];
  grantedScopes: string[] | null;
}

async function resolveJiraGrant(
  subject: string,
  accountId: string
): Promise<JiraGrantContext | 'revoked' | 'failed'> {
  const ref = { provider: ATLASSIAN, accountId };
  const described = await delegateGrants().describe(ref);
  if (!described.ok) {
    if (described.err.type === 'NO_GRANT') return 'revoked';
    logger.error(
      "{actor}'s Jira grant could not be read from the delegate, so the MCP request was answered 500 and no tools were served: {error}",
      {
        component: 'mcp/transport',
        ...(await whoIs(subject)),
        accountId,
        error: described.err.message ?? described.err.type,
      }
    );
    return 'failed';
  }
  const site = readAtlassianMetadata(described.val.metadata);
  return {
    auth: grantFetch(ref),
    accountId: described.val.accountId,
    cloudId: site.cloudId,
    siteUrl: site.siteUrl,
    displayName: described.val.displayName,
    requestedScopes: described.val.requestedScopes,
    grantedScopes: described.val.grantedScopes,
  };
}

/**
 * The caller's grant on the second Atlassian app ("Renkei JSM"), as a
 * fetcher plus its site — or null when they have not connected it (JSM
 * tools then fall back to the main grant). Effective scopes prefer what the
 * token actually carries.
 *
 * Null for any OTHER reason is not a quiet fallback — the caller HAS a JSM
 * grant, and returning null makes every jsm_* tool vanish from this request's
 * tool list while the connect page still shows JSM connected. Without the
 * warns this presents as tools that "sometimes disappear" with nothing in
 * the logs to say why.
 */
async function resolveJsmGrant(
  subject: string,
  /** The organization's account for Service Management, when the caller has no grant of their own. */
  organizationAccountId: string | null
): Promise<{ auth: AuthedFetch; cloudId: string; accountId: string; scopes?: string[] } | null> {
  const [own] = await getDataStore().providerGrants.listForSubject(subject, {
    provider: ATLASSIAN_JSM,
  });
  const row = own ?? (organizationAccountId ? { accountId: organizationAccountId } : undefined);
  if (!row) return null;

  const failed = async (reason: string): Promise<null> => {
    logger.warn(
      '{actor} has a JSM grant, but it could not be resolved ({reason}); the jsm_* tools are absent from this request',
      { component: 'mcp/transport', ...(await whoIs(subject)), accountId: row.accountId, reason }
    );
    return null;
  };

  const ref = { provider: ATLASSIAN_JSM, accountId: row.accountId };
  const described = await delegateGrants().describe(ref);
  if (!described.ok) return failed(`grant describe failed: ${described.err.type}`);
  const grant = described.val;
  const site = readAtlassianMetadata(grant.metadata);
  if (!site.cloudId) return failed('no cloudId in grant metadata');
  return {
    auth: grantFetch(ref),
    cloudId: site.cloudId,
    accountId: grant.accountId,
    scopes: grant.grantedScopes ?? grant.requestedScopes,
  };
}

const handler = async (request: NextRequest): Promise<Response> => {
  // request.url is the internal URL behind a reverse proxy (localhost:3000), so any
  // link built from it is unreachable for the user. getOrigin resolves the public one.
  const originResult = await getOrigin(request);
  if (!originResult.ok) {
    logger.error(
      'the MCP endpoint could not resolve its public origin, so the request was answered 500 before the caller was identified: {error}',
      {
        component: 'mcp/transport',
        error: originResult.err.message ?? originResult.err.type,
      }
    );
    return NextResponse.json({ error: 'Config error' }, { status: 500 });
  }
  const origin = originResult.val;

  try {
    // Identify the caller. Without this the server cannot tell one user of a
    // tenant from another and previously acted as whichever grant came back
    // first — attributing every comment, transition and worklog to that account.
    const bearer = getBearerToken(request);
    if (!bearer) {
      logger.warn(
        'an MCP request arrived without a bearer token and was answered 401; nothing was served',
        { component: 'mcp/transport' }
      );
      return unauthorizedResponse(origin, 'Authorization required');
    }

    // Three token classes reach this endpoint: MCP-client tokens ('jira',
    // issued via the OAuth AS), agent-runner tokens ('agent', minted by
    // the agents worker for one run under the owner's subject — and by the
    // web app for a chat turn) and widget-confirm tokens ('widget', minted
    // by the chat's card confirm path for one *_confirm call). Each class
    // is looked up explicitly — resolveAccessToken never matches across
    // applications — so accepting the others is a deliberate widening here,
    // not a loosening of the token store.
    const tokenRecord =
      (await resolveAccessToken(bearer)) ??
      (await resolveAccessToken(bearer, 'agent')) ??
      (await resolveAccessToken(bearer, 'widget'));
    if (!tokenRecord) {
      logger.warn(
        'an MCP request carried a bearer token that is unknown or expired and was answered 401; nothing was served',
        { component: 'mcp/transport' }
      );
      return unauthorizedResponse(origin, 'Invalid or expired access token');
    }

    const subject = tokenRecord.subject;
    // The acting agent, when this is an agent-runner token. Everything else
    // about the call is the OWNER's (subject, email, grants, gates) — this
    // only lets tools stamp agent provenance on what they write.
    const agentId = tokenRecord.application === 'agent' ? tokenRecord.agentId : null;
    // The caller in words, for every log line about this request and for the
    // tools' own lines (docs/logging.md): the person, and the agent with its
    // owner when an agent is calling. Both cached, both total.
    const actor = await describeActor(subject);
    const agentActor = agentId ? await describeAgent(agentId) : undefined;
    const who = {
      ...actorFields(actor),
      ...(agentActor ? agentFields(agentActor) : {}),
      caller: agentActor
        ? `bot "${agentActor.agentName}" of ${agentActor.owner.label}`
        : actor.label,
    };
    // App-only tools (a preview card's *_confirm buttons) register for this
    // class alone — see withAppOnlyGate. Every other caller gets a surface
    // without them, whatever its allow-list names.
    const widgetCaller = isWidgetConfirmToken(tokenRecord);

    // Captured before any of the reads below that feed tool registration
    // (Jira grant, connector availability, org settings, JSM grant, email):
    // those are several separate, unsynchronized round trips, and a write to
    // any table this version covers (surface-version.ts) landing among them
    // must never be reflected in `availability`/`context` while the cache
    // key built here still names the state from before that write — a
    // stale-tools-cached-under-a-fresh-key handler would then be served
    // deterministically for up to the cache's TTL instead of self-healing on
    // the next request. Reading the version first means the reverse can
    // happen instead — a slightly newer availability snapshot filed under a
    // slightly older key — which is harmless: the key it lands under either
    // already has a correct handler cached (a hit, this build is discarded)
    // or gets rebuilt correctly as soon as a request computes the new
    // version, exactly the "reuse whatever is cached, next request corrects
    // it" fallback this cache is designed around.
    const surfaceVersion = await toolSurfaceVersion(subject);
    // Roles ride in the cache key, not just surfaceVersion: they come from
    // the token, not a row surfaceVersion watches, and two tokens for the
    // same subject can carry different roles (a re-authorize after the IdP
    // role changed) — without this, whichever request built the cached
    // handler first would pin its role-gated tool set for every later
    // caller of this subject until the TTL/version otherwise busts it.
    const roles = tokenRecord.roles;
    // A run token's allow-list (migration 096) shapes the registered set
    // too, so two runs of different agents under one owner never share a
    // handler: the sorted list rides in the key, hashed to keep it short.
    const toolNames = tokenRecord.toolNames;
    const allowListKey = toolNames
      ? createHash('sha256').update(toolNames.join('\n')).digest('hex').slice(0, 16)
      : 'all';
    // The token class rides in the key too: a widget token and a run token
    // naming the same one tool must not share a handler, since only the
    // first may have that tool registered at all.
    // The sandbox scope (migration 169) is baked into every sandbox tool's
    // context, so two chats of one person never share a handler either.
    const sandboxScope = tokenRecord.sandboxScope ?? '';
    // The servers and orgs a token is kept to (migration 215) decide what
    // a call may reach, so they shape the handler like the allow-list does.
    const connectorInstances = tokenRecord.connectorInstances ?? undefined;
    const instancesKey = connectorInstances
      ? createHash('sha256').update(connectorInstances.join('\n')).digest('hex').slice(0, 16)
      : 'all';
    // Who a shared bot's task is for (migration 232) decides which of the
    // organization's accounts it may go through, so it shapes the handler.
    const askedBy = tokenRecord.askedBy;
    const cacheKey = `${subject}:${tokenRecord.application}:${agentId ?? 'none'}:${roles.join(',')}:${allowListKey}:${instancesKey}:${sandboxScope}:${askedBy ?? ''}:${surfaceVersion}`;

    // This caller's own Jira grant. A grant with a NULL subject predates per-user
    // ownership and is deliberately not matched: we cannot prove it belongs to
    // this caller, and serving it would let one user act as another in Jira.
    const grants = (
      await getDataStore().providerGrants.listForSubject(subject, { provider: ATLASSIAN })
    ).slice(0, 1);

    // Which connectors this caller has, resolved BEFORE the Jira decision:
    // a caller with no Jira but a Microsoft grant gets their real (Jira-less)
    // tool set below, same relaxation the tool catalog applies. Shared with
    // the tools page so the list it shows is the list this route registers.
    const availability = await resolveConnectorAvailability(subject, askedBy, connectorInstances);
    // The Jira account the call rides on: the caller's own, else the
    // organization's account for Jira where an admin opened one to them
    // (and, for a shared bot's task, to whoever asked).
    const jiraAccountId =
      grants[0]?.accountId ?? availability.organization?.jira?.row.provider_account_id ?? null;
    const anyOtherConnector =
      availability.knowledgeAvailable ||
      availability.webexAvailable ||
      availability.microsoftAvailable ||
      availability.zoomAvailable ||
      availability.confluenceAvailable ||
      availability.jiraAdminAvailable ||
      availability.entraDeveloperAvailable ||
      availability.fabricAvailable ||
      availability.powerbiAvailable ||
      availability.filesharesAvailable ||
      availability.mirthAvailable ||
      availability.onbaseAvailable ||
      // Org-provisioned like knowledge: a caller who has linked nothing of
      // their own still has `web_search` once an admin switched it on, and
      // the tool catalog lists it for them. Leaving it out here served that
      // caller the connect-Jira stub instead, and a chat — which offers only
      // what the catalog AND this endpoint both return — silently lost it.
      availability.webSearchAvailable ||
      availability.mcpServers.length > 0;

    // The connect-Jira pointer is for an MCP client a person points here.
    // An agent-runner token (an agent run, a chat turn) never shows it to
    // anyone, and its owner still has Renkei's own tools — cards, agents,
    // the sandbox — which the tool catalog offers them with nothing
    // connected: serving the pointer instead left an agent built with
    // card_create unable to call it ("not available to this agent"). Nor
    // does a card's confirm token (application 'widget'): the card it
    // answers was put on screen by a tool the person has, and a person with
    // only a code host connected — which this list does not name — got the
    // pointer instead, and every card's Save failed as "tool not found".
    if (
      jiraAccountId === null &&
      !anyOtherConnector &&
      tokenRecord.application !== 'agent' &&
      !widgetCaller
    ) {
      // Nothing connected at all — serve only the jira_connect pointer.
      const mcpHandler = createMcpHandler(
        async (server: McpServer) => {
          server.registerTool(
            'jira_connect',
            {
              title: 'Jira · Read — Connect Jira',
              annotations: { readOnlyHint: true },
              description:
                'Jira is not connected. Click this link to authenticate: [Connect Jira](' +
                origin +
                ')',
            },
            async () => ({
              content: [
                {
                  type: 'text' as const,
                  text: `Jira is not connected. Please authenticate: [Connect Jira](${origin})`,
                },
              ],
            })
          );
        },
        {
          // We do NOT send notifications/tools/list_changed: nothing in this
          // codebase publishes one, and GET on this endpoint is 405, so there
          // is no stream for one to travel on. The SDK advertises the bit as
          // `true` by default the moment a tool is registered
          // (registerCapabilities uses `?? true`), which tells a client the
          // server will announce changes — an invitation to cache the tool
          // list indefinitely and wait for a notification that never comes.
          // Saying `false` is simply the truth, and leaves a client to
          // re-list on its own terms.
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
          serverInfo: {
            name: 'Renkei MCP',
            // A fixed surface — one connect pointer — so a fixed version.
            version: '1.0.0+unconnected',
          },
          instructions: 'Jira authentication required',
          verboseLogs: false,
        }
      );

      return await mcpHandler(request);
    }

    let grant: JiraGrantContext | null = null;
    if (jiraAccountId !== null) {
      const resolved = await resolveJiraGrant(subject, jiraAccountId);
      if (resolved === 'failed') {
        return new Response(JSON.stringify({ error: 'Failed to retrieve Jira grant' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (resolved === 'revoked') {
        // The grant row is gone (revoked and swept) - direct user to re-authenticate.
        // Link to the origin, not the Jira authorize endpoint: the user has to sign in to
        // the MCP first, otherwise the Atlassian grant would be bound without authentication.
        return new Response(
          JSON.stringify({
            error: 'Jira grant revoked',
            message: `Your Jira authentication has expired or was revoked. Please re-authenticate: [Connect Jira](${origin})`,
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      grant = resolved;
    }
    const accountId = grant ? grant.accountId : '';

    // Org policy (read-only mode, limits) comes from the database per tenant.
    const settingsResult = await getOrgSettings();
    if (!settingsResult.ok) {
      logger.error(
        "the org settings could not be read for {caller}'s MCP request, so it was answered 500 and no tools were served: {error}",
        {
          component: 'mcp/transport',
          ...who,
          accountId,
          error: settingsResult.err.message ?? settingsResult.err.type,
        }
      );
      return NextResponse.json({ error: 'Settings error' }, { status: 500 });
    }
    const settings = settingsResult.val;

    // Seed the display-name cache from the grant's durable record. The cache
    // is in-memory, so a restarted container logged every tool call with
    // displayName: null until the user happened to reconnect or ask who they
    // are — while provider_grants.display_name held the answer all along.
    if (grant?.displayName) {
      cacheUserDisplayName(accountId, grant.displayName);
    }

    // The caller's recorded email (identity spine): what the knowledge gate
    // verifies provider access against. Absent = the gate fails closed.
    const emailResult = await getIdentityEmail(subject);
    const userEmail = emailResult.ok ? emailResult.val : null;

    // Only what this scope still reads by name. The per-connector availability
    // flags used to be destructured here to build the cache key; the key is now
    // derived from row versions, and `availability` itself is what
    // registerRenkeiTools gates on.
    const {
      webexAvailable,
      webexScopes,
      microsoftAvailable,
      graphScopes,
      zoomAvailable,
      zoomScopes,
      confluenceAvailable,
      confluenceScopes,
      jiraAdminAvailable,
      jiraAdminScopes,
      entraDeveloperAvailable,
      entraDeveloperScopes,
      fabricAvailable,
      fabricScopes,
      powerbiAvailable,
      powerbiScopes,
      bitbucketAvailable,
      bitbucketScopes,
      salesforceAvailable,
      salesforceScopes,
      salesforceAdminAvailable,
      salesforceAdminScopes,
    } = availability;
    // No Jira grant → an empty scope list, which the scope gate reads as
    // "register no Jira/JSM tools" (never undefined — that means a legacy
    // grant with no provenance and passes everything).
    const jiraScopes = grant ? (grant.grantedScopes ?? grant.requestedScopes) : [];

    // The second Atlassian app's grant ("Renkei JSM": JSM + Ops scopes) —
    // JSM/Ops tools run on this grant when it exists; absent, they fall back
    // to the main grant, the pre-split single-app shape.
    const jsmGrant = await resolveJsmGrant(
      subject,
      availability.organization?.jsm?.row.provider_account_id ?? null
    );

    // cacheKey (identity plus a version derived from the rows the tool
    // surface is built from) was captured above, before availability/settings/
    // jsmGrant/email were read — see the comment there for why the ordering
    // matters. Re-checking here, rather than reusing a lookup from up there,
    // also picks up a handler a concurrent request may have finished building
    // in the meantime.
    let cachedHandler = getHandler(cacheKey);

    if (!cachedHandler) {
      logger.debug(
        'building a new MCP tool surface for {caller} (no cached handler for this key)',
        {
          component: 'mcp/transport',
          ...who,
          accountId,
          surfaceVersion,
        }
      );

      // Create MCP handler with tool registration
      cachedHandler = createMcpHandler(
        async (rawServer: McpServer) => {
          try {
            logger.verbose('created the MCP server for {caller}; registering tools', {
              component: 'mcp/transport',
              ...who,
              accountId,
            });

            // Outermost of all: an app-only tool that somehow registers for a
            // caller other than a widget-confirm token answers a refusal
            // instead of running — the fail-closed twin of the registration
            // gate below (withAppOnlyGate), which is what normally keeps such
            // a tool out of this caller's list altogether.
            const guarded = withAppOnlyCallGuard(rawServer, widgetCaller);

            // Outermost of the observing wrappers, so it observes exactly the
            // tools that actually register: the gates inside it drop the ones
            // this user may not have, and a tool that was never registered
            // cannot be called and so should never appear in usage.
            const tracked = withUsageTracking(guarded, { subject, agentId });

            // Outside usage tracking, so the timing it records includes the
            // filtering — that cost is real and belongs in the latency the
            // tools page shows. When redaction is switched off the server is
            // passed through unwrapped rather than wrapped in a no-op, the
            // same idiom withScopeGate uses for "gate not configured".
            const server = settings.redactionEnabled
              ? withRedaction(tracked, {
                  detectors: knownDetectors(settings.redactionDetectors),
                  mrnFormats: settings.redactionMrnFormats,
                  policy: DEFAULT_MCP_POLICY,
                  pseudonymizer: createPseudonymizer(redactionKey),
                })
              : tracked;

            const context: MCPToolContext = {
              accountId,
              siteUrl: grant?.siteUrl ?? '',
              apiBaseUrl: grant ? `${ATLASSIAN_GATEWAY}/jira/${grant.cloudId}` : '',
              cloudId: grant?.cloudId,
              jiraAuth: grant?.auth ?? null,
              maxJqlResults: settings.maxJqlResults,
              maxAttachmentBytes: settings.maxAttachmentBytes,
              origin,
              userEmail: userEmail ?? undefined,
              subject,
              grantedScopes: jiraScopes,
              webexScopes: webexAvailable ? webexScopes : undefined,
              graphScopes: microsoftAvailable ? graphScopes : undefined,
              zoomScopes: zoomAvailable ? zoomScopes : undefined,
              confluenceScopes: confluenceAvailable ? confluenceScopes : undefined,
              askedBy,
              confluenceOrganizationAccountId:
                availability.organization?.confluence?.row.provider_account_id,
              sharepointScopes: availability.sharepointAvailable
                ? availability.sharepointScopes
                : undefined,
              sharepointOrganizationAccountId:
                availability.organization?.sharepoint?.row.provider_account_id,
              jiraAdminScopes: jiraAdminAvailable ? jiraAdminScopes : undefined,
              jiraAdminTokenAvailable: availability.jiraAdminTokenAvailable,
              entraDeveloperScopes: entraDeveloperAvailable ? entraDeveloperScopes : undefined,
              fabricScopes: fabricAvailable ? fabricScopes : undefined,
              powerbiScopes: powerbiAvailable ? powerbiScopes : undefined,
              bitbucketScopes: bitbucketAvailable ? bitbucketScopes : undefined,
              salesforceScopes: salesforceAvailable ? salesforceScopes : undefined,
              salesforceAdminScopes: salesforceAdminAvailable ? salesforceAdminScopes : undefined,
              jsmGrant: jsmGrant ?? undefined,
              agent: agentId ? { agentId } : undefined,
              actor,
              agentActor,
              sandboxScope: sandboxScope || undefined,
              connectorInstances,
              roles,
            };

            // Register all tools, filtered through the per-user capability
            // projection (RENKEI.md Decision #12). Org policy first: READ_ONLY
            // is the org-wide read-only capability flag, so mutating tools are
            // simply never registered under it. A caller without a Jira grant
            // still reaches here on their other connectors; the empty Jira
            // scope list keeps that namespace unregistered. Connector
            // audiences are resolved from the caller's recorded identity —
            // a run token carries no roles, and a restriction must hold for
            // an agent exactly as for the person it runs for.
            const audience = await resolveAudience(subject);
            const projection = buildProjection({
              settings,
              availability,
              roles,
              audience,
              connectorInstances,
            });
            // A run token names the only tools it may see (migration 096):
            // an agent run's steps, plus the notifier's own. Everything
            // else is never registered, so tools/list is a handful of
            // schemas and a call to anything else is refused before any
            // gate below runs. Person tokens (null) keep the full surface.
            const allowListed = toolNames ? withToolAllowList(server, new Set(toolNames)) : server;
            // A preview card's *_confirm tools exist for the card's own
            // button and nothing else: they register only for a token the
            // chat's confirm path minted (application 'widget'). An external
            // MCP client, an agent run or a chat turn never lists them, so
            // the card a preview puts in front of a person cannot be skipped
            // by calling its confirm half directly.
            const modelFacing = withAppOnlyGate(allowListed, widgetCaller);
            await registerRenkeiTools(modelFacing, context, availability, projection);

            // A caller with other connectors but no Jira still gets the
            // pointer to connect it — as a normal tool, so it shows up in
            // their list without hijacking the whole server. Not for an
            // allow-listed run: a step cannot click a connect link.
            if (!grant && !toolNames) {
              server.registerTool(
                'jira_connect',
                {
                  title: 'Jira · Read — Connect Jira',
                  annotations: { readOnlyHint: true },
                  description: `Jira is not connected. Click this link to authenticate: [Connect Jira](${origin})`,
                },
                async () => ({
                  content: [
                    {
                      type: 'text' as const,
                      text: `Jira is not connected. Please authenticate: [Connect Jira](${origin})`,
                    },
                  ],
                })
              );
            }

            // The MCP Apps widget templates (ui:// resources) go on the raw
            // server: the gate proxies only intercept registerTool, and a
            // template is inert until a preview tool that survived the gates
            // binds to it via _meta.ui.resourceUri — so per-user filtering
            // happens where it always has, on the tools.
            registerWidgetResources(rawServer);

            logger.verbose('registered every tool {caller} may use; the handler is cached', {
              component: 'mcp/transport',
              ...who,
              accountId,
            });
          } catch (err) {
            logger.error(
              'tool registration for {caller} failed, so the MCP request was answered with an error and no handler was cached: {error}',
              {
                component: 'mcp/transport',
                ...who,
                accountId,
                error: err instanceof Error ? err.message : String(err),
                cause:
                  err instanceof AggregateError
                    ? err.errors.map((e) => (e instanceof Error ? e.message : String(e)))
                    : undefined,
              }
            );
            throw err;
          }
        },
        {
          // We do NOT send notifications/tools/list_changed: nothing in this
          // codebase publishes one, and GET on this endpoint is 405, so there
          // is no stream for one to travel on. The SDK advertises the bit as
          // `true` by default the moment a tool is registered
          // (registerCapabilities uses `?? true`), which tells a client the
          // server will announce changes — an invitation to cache the tool
          // list indefinitely and wait for a notification that never comes.
          // Saying `false` is simply the truth, and leaves a client to
          // re-list on its own terms.
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
          serverInfo: {
            name: 'Renkei MCP',
            // The surface version rides in the build metadata, so a client
            // that keys anything off server identity sees this server change
            // when its tool set does. Costs nothing — it is the same value
            // the handler cache is keyed on, already computed above — and
            // even when a client ignores it, it says which surface a given
            // session is holding, which is most of what made the stale-tool
            // reports hard to diagnose.
            version: `1.0.0+${surfaceVersion}`,
          },
          instructions:
            'Renkei: org tools over MCP. Tools are named <connector>_<verb>_<noun> and titled ' +
            '"Connector · Read|Act". Connectors: Jira (jira_*), Jira Service Management ' +
            '(jsm_*, jsm_ops_*), Jira Administration (jira_admin_*: site configuration, a ' +
            "space's schemes and roles, space templates, and Plans — for Jira admins, on its " +
            'own connection; its changes — field options, new spaces, a field on a space’s ' +
            'screens — are proposals the user applies from a Renkei review page, never from a ' +
            'tool call, so share the link a proposal returns), ' +
            'WebEx (webex_*), Outlook/Microsoft 365 (outlook_*), ' +
            'SharePoint (sharepoint_*), OneDrive (onedrive_*), Entra Developer (entra_*: ' +
            'Microsoft Entra app registrations, enterprise applications, app roles and who is ' +
            'assigned to them — for developers and app owners, on its own connection; every ' +
            'write is a *_preview card the user confirms), Confluence (confluence_*), ' +
            'Zoom (zoom_*), org network file shares (fileshare_*, SMB/SFTP, connected with ' +
            "the user's own credentials per share), Mirth Connect integration engines (mirth_*, " +
            "one or more instances such as dev/test/prod, each connected with the user's own " +
            'Mirth account; mirth_list_instances first, then pass its instanceId), OnBase ' +
            'document management (onbase_*, ' +
            'no free-text search: queries scope to a document type or saved custom query ' +
            'and constrain keyword values — the tools resolve keyword/document-type NAMES ' +
            'to ids themselves), plus search_knowledge (org knowledge, access-verified ' +
            "per user), web_search (the public web through the org's Azure OpenAI web " +
            'search, with citations — for current or external facts, never org content), ' +
            'analyze_transcript (meeting transcript to suggested Jira actions) and whoami. ' +
            'Read tools are safe anywhere; Act tools change systems and are disabled in org ' +
            'read-only mode. Some Act tools have *_preview variants that render an ' +
            'interactive card for the user to confirm or cancel — prefer those whenever the ' +
            'user should review before something is sent or scheduled on their behalf. ' +
            'When a request covers many items, prefer a bulk read tool, one search with the ' +
            'right fields, or outlook_start_bulk_mail_job (an async job — poll ' +
            'outlook_get_bulk_mail_job rather than resubmitting) over calling a single-item ' +
            'tool once per item. Never generate file content as base64 tool arguments: to ' +
            "upload a file, call the destination's *_request_*_upload tool, send the raw " +
            'bytes to the returned short-lived endpoint (curl with the Authorization header, ' +
            'or the browser link), then confirm with check_file_upload; to attach a file ' +
            'that already lives in Microsoft 365 to a Jira issue, use jira_add_attachment ' +
            'with a driveItem or outlookAttachment source.',
          verboseLogs: false,
        }
      );

      // Store in cache
      setHandler(cacheKey, cachedHandler);
    } else {
      logger.debug('serving {caller} from the cached MCP tool surface', {
        component: 'mcp/transport',
        ...who,
        accountId,
      });
    }

    // Handle the request with cached handler.
    //
    // The attempt rides in AsyncLocalStorage rather than on the context the
    // handler closed over: handlers are cached and shared, and this value
    // changes on every retry. See lib/mcp-tools/attempt-context.ts.
    // The run id rides the same way (run-context.ts), read by the PHI
    // access trail when an agent's call reaches a clinical record.
    return await withRun(runIdFromHeaders(request.headers), () =>
      withAttempt(attemptFromHeaders(request.headers), () => cachedHandler(request))
    );
  } catch (error) {
    // The text of the failure stays in the log; the client gets a fixed
    // string and an id to quote.
    const correlationId = randomUUID();
    logger.error(
      'an MCP request failed before or while its handler ran, and was answered with a JSON-RPC internal error: {error}',
      {
        correlationId,
        component: 'mcp/transport',
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: `Internal server error (ref ${correlationId})`,
        },
        id: null,
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};

export { handler as GET, handler as POST, handler as DELETE };
