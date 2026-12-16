/**
 * security: the index only proposes candidates. Each one is verified live
 * against the source provider for the calling user's access before it is
 * disclosed (Decisions #14/#18): a WebEx chunk is returned only if that
 * user is in the room right now. Withheld candidates are reported as a
 * count, never silently dropped. No recorded email for the caller means
 * nothing can be verified, so nothing is disclosed.
 */

import { memberScopesFor } from '@/lib/knowledge-sources';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  WEBEX_CONNECTOR,
  WebexClient,
  createWebexUserAccessVerifier,
} from '@renkei/connector-webex';
import {
  MICROSOFT_CONNECTOR,
  createMicrosoftAccessVerifier,
  createSharepointAccessVerifier,
  SHAREPOINT_KNOWLEDGE_PROVIDER,
} from '@renkei/connector-microsoft';
import { ZOOM_CONNECTOR, createZoomAccessVerifier } from '@renkei/connector-zoom';
import {
  createJiraAccessVerifier,
  createConfluenceAccessVerifier,
  JIRA_KNOWLEDGE_PROVIDER,
  CONFLUENCE_KNOWLEDGE_PROVIDER,
} from '@renkei/connector-atlassian';
import {
  readAtlassianMetadata,
  ATLASSIAN,
  ATLASSIAN_CONFLUENCE,
  MICROSOFT,
} from '@renkei/provider-grants';
import { delegateGrants, grantFetch, type AuthedFetch } from '@renkei/delegate-client';
import { getDataStore } from '@renkei/db';
import type { AccessVerifier } from '@renkei/gates';
import { withheldNote } from '@renkei/gates';
import type { KnowledgeHit, SourceFilter } from '@renkei/knowledge';
import {
  resolveKnowledge,
  searchKnowledge,
  listRecentKnowledge,
  relevanceOf,
  RELEVANCE_LABELS,
  titleOf,
  NOTE_KNOWLEDGE_PROVIDER,
  createNoteAccessVerifier,
} from '@renkei/knowledge';
import type { MCPToolContext } from '../common';
import { callerFields } from '../common';
import { registerKnowledgeNoteTools } from './notes';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export const KNOWLEDGE_CONNECTOR = 'knowledge';

/**
 * security: a provider without a verifier here has its chunks denied by
 * the gate, never passed.
 *
 * why: exported so the MCP tool and the self-service search page wire the
 * same ACL gate. Two verifier sets built separately would drift the moment
 * a connector is added.
 */
export async function buildKnowledgeVerifiers(): Promise<ReadonlyMap<string, AccessVerifier>> {
  const verifiers = new Map<string, AccessVerifier>();

  // security: WebEx verifies with the calling user's own grant; there is no
  // bot. No grant on file leaves webex chunks denied.
  //
  // why: the resolver is imported lazily to keep this module's load graph
  // unchanged for callers that never search webex content.
  verifiers.set(
    WEBEX_CONNECTOR,
    createWebexUserAccessVerifier(async (userEmail) => {
      const { resolveWebexUserAccessByEmail } = await import('@/lib/webex-user-access');
      const access = await resolveWebexUserAccessByEmail(userEmail);
      // why: interactive lane, because this client exists to answer a live search.
      return access ? new WebexClient(access.auth, { lane: 'interactive' }) : null;
    })
  );

  // why: Microsoft and Zoom chunks embed their owner in the refId, so their
  // verifiers are pure ownership checks and need no client or config. They
  // are registered unconditionally: with no chunks they never fire, and
  // without them every microsoft/zoom chunk would be denied.
  verifiers.set(MICROSOFT_CONNECTOR, createMicrosoftAccessVerifier());
  verifiers.set(ZOOM_CONNECTOR, createZoomAccessVerifier());
  // security: the author's email is the note's ref prefix, so only the author
  // (and, acting as them, their agents) ever reads a note.
  verifiers.set(NOTE_KNOWLEDGE_PROVIDER, createNoteAccessVerifier());

  // why: Atlassian content has no owner in its ref; a page is visible to
  // whoever the site says it is. So these verifiers ask Atlassian live, with
  // the calling user's own grant. Registered unconditionally: absent them,
  // every jira/confluence chunk is silently withheld, which looks identical
  // to "nothing is indexed".
  verifiers.set(
    JIRA_KNOWLEDGE_PROVIDER,
    createJiraAccessVerifier((userEmail) => atlassianCredentialFor(userEmail, ATLASSIAN))
  );
  verifiers.set(
    CONFLUENCE_KNOWLEDGE_PROVIDER,
    createConfluenceAccessVerifier((userEmail) =>
      atlassianCredentialFor(userEmail, ATLASSIAN_CONFLUENCE)
    )
  );

  // why: Drive documents are the one Microsoft surface where ownership is not
  // the ACL, since a file is shared. So this asks Graph live on the caller's
  // own grant. Registered unconditionally for the same reason as the pair
  // above.
  verifiers.set(
    SHAREPOINT_KNOWLEDGE_PROVIDER,
    createSharepointAccessVerifier((userEmail) => microsoftCredentialFor(userEmail))
  );

  return verifiers;
}

/**
 * why: the gate hands verifiers an email (the identity spine's key), while
 * grants are keyed by subject, so every credential lookup below goes
 * through the subject.
 */
async function subjectOf(userEmail: string): Promise<string | null> {
  return (await getDataStore().identities.findByEmail(userEmail))?.subject ?? null;
}

/**
 * security: anything missing returns null, which denies. A user who has not
 * connected the product cannot be shown its content on the index's word
 * alone. No token is read here: the delegate describes the grant (for the
 * cloud id) and authenticates the fetcher itself.
 */
async function atlassianCredentialFor(
  userEmail: string,
  provider: string
): Promise<{ auth: AuthedFetch; cloudId: string } | null> {
  const subject = await subjectOf(userEmail);
  if (!subject) return null;

  const described = await delegateGrants().describe({ provider, subject });
  if (!described.ok) return null;
  const site = readAtlassianMetadata(described.val.metadata);
  if (!site.cloudId) return null;
  return {
    auth: grantFetch({ provider, accountId: described.val.accountId }),
    cloudId: site.cloudId,
  };
}

/**
 * why: the delegate's fetcher refreshes the hour-long Graph token before a
 * call and retries once on a 401, so freshness is not checked here. The
 * scope check stays: returning null on a missing Files.Read.All denies at
 * once, which is cheaper than 20 sub-request 403s and gives one place to
 * see why a user's SharePoint results are empty.
 */
async function microsoftCredentialFor(userEmail: string): Promise<{ auth: AuthedFetch } | null> {
  const subject = await subjectOf(userEmail);
  if (!subject) return null;

  const described = await delegateGrants().describe({ provider: MICROSOFT, subject });
  if (!described.ok) return null;
  const { accountId, grantedScopes, requestedScopes } = described.val;

  const scopes = grantedScopes ?? requestedScopes;
  if (!scopes.includes('Files.Read.All')) {
    logger.info(
      "{actor}'s Microsoft grant lacks Files.Read.All, so SharePoint and OneDrive results are withheld from their knowledge search",
      {
        component: 'knowledge/verify',
        ...(await whoIs(subject)),
        accountId,
      }
    );
    return null;
  }

  return { auth: grantFetch({ provider: MICROSOFT, accountId }) };
}

function formatDistance(distance: number): string {
  return Number.isFinite(distance) ? distance.toFixed(3) : String(distance);
}

/**
 * why: the stored `provider` is a connector's name and the finer split is
 * `metadata.kind`, each connector with its own vocabulary. Mapping here
 * means a caller never has to know either, and the storage names stay free
 * to change.
 *
 * invariant: nothing from Outlook is here. Mail, calendar and To Do are
 * personal and are never indexed; the outlook_* tools read them live.
 */
const SOURCE_FILTERS: Record<string, { provider: string; kind?: string }> = {
  zoom: { provider: 'zoom' },
  webex: { provider: 'webex' },
  confluence: { provider: 'confluence' },
  jira: { provider: 'jira' },
  // why: Drive documents have their own provider key rather than 'microsoft',
  // because the provider column selects the ACL verifier and these need the
  // live one, not the ownership check. No `kind` pin: 'doc' is the only kind
  // stored there.
  sharepoint: { provider: 'sharepoint' },
  // invariant: authored notes (knowledge_create_note) are private to their
  // author.
  notes: { provider: 'note' },
};

export const KNOWLEDGE_SOURCE_NAMES = Object.keys(SOURCE_FILTERS);

/**
 * why: results are labelled in the vocabulary the `sources` argument
 * accepts, so a caller can narrow a follow-up query by copying the token
 * back. The storage provider alone cannot do that where it is a connector
 * name, not a source a person would type.
 */
function sourceNameOf(hit: KnowledgeHit): string {
  const kind = typeof hit.metadata.kind === 'string' ? hit.metadata.kind : undefined;
  for (const [name, filter] of Object.entries(SOURCE_FILTERS)) {
    if (filter.provider !== hit.provider) continue;
    if (filter.kind === undefined || filter.kind === kind) return name;
  }
  return hit.provider;
}

/**
 * why: each name keeps its own kind and the pairs are OR-ed. An earlier
 * version handed back separate provider and kind lists, which the SQL then
 * AND-ed: selecting a kinded source plus Jira had to drop the kind to keep
 * Jira, and silently widened the kinded source to every kind its provider
 * stored.
 */
export function sourceFiltersFor(sources: readonly string[]): SourceFilter[] {
  return sources
    .map((source) => SOURCE_FILTERS[source])
    .filter((filter): filter is { provider: string; kind?: string } => Boolean(filter))
    .map((filter) =>
      filter.kind ? { provider: filter.provider, kind: filter.kind } : { provider: filter.provider }
    );
}

/**
 * why: the relevance word is graded against the org's cutoff when one is
 * set (see relevanceOf), so it means the same whichever embedding model the
 * org runs; the raw distance stays for comparing within one list. "keyword
 * match" is said because a hit the lexical arm found may show a poor
 * distance while the match is exact.
 */
function matchNote(hit: KnowledgeHit, maxDistance: number | null): string {
  const grade = RELEVANCE_LABELS[relevanceOf(hit.distance, maxDistance)].toLowerCase();
  const keyword = hit.matched === 'lexical' || hit.matched === 'both' ? ', keyword match' : '';
  return ` (${grade}, distance ${formatDistance(hit.distance)}${keyword})`;
}

/**
 * why: one renderer for both paths so search and browse cannot drift in
 * shape. `browsing` changes only the wording: ordering is by recency there,
 * and a distance of 0 labelled as a match score would be a lie.
 */
function renderHits(
  result: { hits: KnowledgeHit[]; elided: number; unverified: number; weak?: number },
  browsing: boolean,
  maxDistance: number | null
): string {
  const { hits, elided, unverified } = result;
  const weak = result.weak ?? 0;
  const lines: string[] = [];
  if (hits.length === 0) {
    lines.push(browsing ? 'Nothing indexed yet for those filters.' : 'No accessible results.');
  } else {
    lines.push(
      browsing
        ? `${hits.length} most recent indexed item(s), newest first:`
        : `${hits.length} result(s), best match first:`
    );
    for (const [index, hit] of hits.entries()) {
      const excerpt = hit.content.length <= 500 ? hit.content : `${hit.content.slice(0, 499)}…`;
      lines.push(
        '',
        `${index + 1}. ${titleOf(hit.metadata) || '(untitled)'}` +
          (hit.sourceAt ? ` — ${hit.sourceAt}` : '') +
          ` — ${sourceNameOf(hit)}` +
          ` — [${hit.provider}:${hit.refId}]` +
          (browsing ? '' : matchNote(hit, maxDistance)),
        excerpt
      );
    }
  }
  // why: said even when nothing came back, because "no results" and "only
  // weak results, hidden" call for different next moves (rephrase or give
  // up). The advice to rephrase is for the empty case only: beside a list of
  // good hits it reads as "search again", and a model that obeys it searches
  // again on every call, since some candidate is always past the cutoff.
  if (weak > 0) {
    lines.push(
      '',
      `${weak} weaker match(es) omitted: beyond the organization's relevance cutoff.` +
        (hits.length === 0
          ? ' Rephrase, quote an exact identifier, or narrow with `sources` to see closer matches.'
          : '')
    );
  }
  // why: refusal and timeout are different facts and are worded differently.
  // The gate owns that phrasing so every surface says the same thing.
  const withheld = withheldNote(elided, unverified);
  if (withheld) lines.push('', withheld.trim());
  return lines.join('\n');
}

export async function registerKnowledgeTools(
  server: McpServer,
  context: MCPToolContext
): Promise<void> {
  server.registerTool(
    'search_knowledge',
    {
      title: 'Knowledge · Read — Search org knowledge',
      description:
        'Search over what Renkei has indexed from connected tools — ' +
        'Outlook tasks, Confluence, Jira, Zoom, WebEx and SharePoint, as far as ' +
        'each has been indexed — plus your own notes (knowledge_create_note). Mail and ' +
        'calendar are never indexed; use the outlook_* tools to read them live. Matches by ' +
        "meaning AND by exact words, so a ticket key, file name or person's name in the " +
        'query finds the item that carries it; quote a phrase to require it. One result ' +
        'per document, best match first; ask for as many as you need in one call (k up ' +
        'to 10) rather than searching repeatedly. Results are ' +
        'verified against the source system for YOUR access before disclosure — ' +
        'anything you cannot open at the source is withheld and reported as a count.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        query: z
          .string()
          .max(2000)
          .describe(
            'What to search for, in natural language. Leave EMPTY to browse the most recent ' +
              'indexed items instead of searching — useful with `sources` to answer "what is in ' +
              'here?" or "what came in lately from Confluence?"'
          ),
        k: z
          .number()
          .int()
          .min(1)
          .max(10)
          .optional()
          .describe('Maximum results to return (1-10, default 5)'),
        sources: z
          .array(z.enum(['zoom', 'webex', 'confluence', 'jira', 'sharepoint', 'notes']))
          .optional()
          .describe('Only search these sources (default: everything indexed)'),
        after: z
          .string()
          .optional()
          .describe(
            'Only items dated on/after this ISO-8601 time. Items the connector never dated are excluded.'
          ),
        before: z
          .string()
          .optional()
          .describe('Only items dated before this ISO-8601 time. Undated items are excluded.'),
      }),
    },
    async (args: Record<string, unknown>) => {
      logger.debug('{caller} called search_knowledge', {
        component: 'mcp/tool',
        ...callerFields(context),
        tool: 'search_knowledge',
      });

      const query = typeof args.query === 'string' ? args.query : '';
      const k = typeof args.k === 'number' ? Math.min(Math.max(Math.trunc(args.k), 1), 10) : 5;

      // security: no recorded email means nothing can be verified, so nothing is
      // disclosed.
      const userEmail = context.userEmail;
      if (!userEmail) {
        return {
          content: [
            {
              type: 'text' as const,
              text:
                'Renkei has no email on record for your identity, so access to ' +
                'knowledge results cannot be verified. Sign in to Renkei again to refresh it.',
            },
          ],
          isError: true,
        };
      }

      const sources = Array.isArray(args.sources)
        ? args.sources.filter((source): source is string => typeof source === 'string')
        : [];
      const sourceFilters = sourceFiltersFor(sources);
      const verifiers = await buildKnowledgeVerifiers();
      // invariant: Jira, Confluence and SharePoint are searched only in the
      // sources this person added. A caller with no subject on record has none.
      const memberScopes = await memberScopesFor(context.subject ?? '');

      // why: no query answers with the newest indexed items rather than an error.
      // It needs no embedder, so "what's in here?" works even before an org
      // configures one.
      if (!query.trim()) {
        const recent = await listRecentKnowledge({
          log: logger,
          userEmail,
          k,
          verifiers,
          memberScopes,
          ...(sourceFilters.length > 0 ? { sources: sourceFilters } : {}),
          ...(typeof args.after === 'string' && args.after ? { after: args.after } : {}),
          ...(typeof args.before === 'string' && args.before ? { before: args.before } : {}),
        });
        if (!recent.ok) {
          return {
            content: [{ type: 'text' as const, text: 'The knowledge store could not be read.' }],
            isError: true,
          };
        }
        return { content: [{ type: 'text' as const, text: renderHits(recent.val, true, null) }] };
      }

      const knowledge = await resolveKnowledge();
      if (!knowledge) {
        return {
          content: [
            {
              type: 'text' as const,
              text: 'The knowledge layer is not configured for this organization (no embedding provider).',
            },
          ],
          isError: true,
        };
      }

      const searched = await searchKnowledge({
        log: logger,
        userEmail,
        query,
        k,
        embedder: knowledge.embedder,
        maxDistance: knowledge.maxDistance,
        // why: a model asked for k results wants k documents, not k pieces of the
        // longest one.
        perDocument: true,
        verifiers,
        memberScopes,
        ...(sourceFilters.length > 0 ? { sources: sourceFilters } : {}),
        ...(typeof args.after === 'string' && args.after ? { after: args.after } : {}),
        ...(typeof args.before === 'string' && args.before ? { before: args.before } : {}),
      });
      if (!searched.ok) {
        const reason =
          searched.err.type === 'EMBEDDING_FAILED'
            ? 'The embedding provider could not process the query.'
            : 'The knowledge store could not be searched.';
        return { content: [{ type: 'text' as const, text: reason }], isError: true };
      }
      // why: a slow search is one of three things: the embedding endpoint, the
      // query (an exact scan, until the corpus earns an ANN index) or a
      // provider's access check. Only the split says which; the tool_calls row
      // keeps the total.
      logger.info(
        "{caller}'s knowledge search returned {hits} hit(s) for k={k} ({elided} elided, {weak} weak)",
        {
          component: 'mcp/tool',
          ...callerFields(context),
          k,
          hits: searched.val.hits.length,
          elided: searched.val.elided,
          weak: searched.val.weak,
          ...searched.val.timings,
        }
      );

      return {
        content: [
          { type: 'text' as const, text: renderHits(searched.val, false, knowledge.maxDistance) },
        ],
      };
    }
  );

  registerKnowledgeNoteTools(server, context);
}
