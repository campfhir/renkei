/**
 * Live results for the Library: the person's words asked of their
 * connected tools as well as of the index, on their own grant.
 *
 * The index holds what a person chose to index. Their tools hold more: a
 * Jira project they never added, a file from last week in a library
 * nobody indexed. Each tool is asked with its own search, as the person,
 * so what comes back is what they may open there; only titles, snippets
 * and links pass through, and nothing is stored.
 *
 * Each tool answers inside a time budget of its own. One that does not is
 * reported as such, with no results, rather than left out: a list that
 * silently lacks Jira reads as "Jira has nothing".
 *
 * The parsing is pure and tested with what the vendors answer
 * (live-search.test.ts); `searchLive` makes the calls.
 */

import { ATLASSIAN, ATLASSIAN_CONFLUENCE, MICROSOFT } from '@renkei/provider-grants';
import { readAtlassianMetadata } from '@renkei/provider-grants';
import { atlassianFetch } from '@renkei/connector-atlassian';
import { graphRequest, sharepointRefId } from '@renkei/connector-microsoft';
import { htmlToText } from '@renkei/email-sanitizer';
import { delegateGrants, grantFetch, type AuthedFetch } from '@renkei/delegate-client';
import { isRecord, isString, recordOrNull } from '@renkei/guards';
import { withoutFiller } from './query-words';

/**
 * What is asked live. `microsoft` is files (OneDrive and SharePoint);
 * `mail` and `events` are Outlook and `teams` is Teams' chats and
 * channels, none of which is indexed, so live is the only way the
 * Library finds them.
 */
export const LIVE_SOURCES = ['microsoft', 'mail', 'events', 'teams', 'jira', 'confluence'] as const;
export type LiveSourceId = (typeof LIVE_SOURCES)[number];

/** One thing a tool found. `provider` and `refId` are the index's own, to tell what it already holds. */
export interface LiveHit {
  provider: 'sharepoint' | 'jira' | 'confluence' | 'mail' | 'event' | 'teams';
  refId: string;
  title: string;
  snippet: string;
  url: string | null;
  /** Where it sits there: a project, a space, a site. */
  where: string;
  /** A file from a person's own drive rather than a library. */
  onedrive?: boolean;
  updatedAt: string | null;
}

export interface LiveSourceAnswer {
  id: LiveSourceId;
  /** `timeout`: no answer inside the budget. `failed`: the tool refused or broke. */
  status: 'ok' | 'timeout' | 'failed';
  hits: LiveHit[];
}

/** How long each tool has to answer. A search is waited on; a slow tool is not. */
export const LIVE_BUDGET_MS = 4_000;
/** Results asked of each tool. */
export const LIVE_LIMIT = 8;

function str(value: unknown): string {
  return isString(value) ? value.trim() : '';
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/**
 * A vendor's excerpt as plain text: highlight tags and entities off, on one
 * line. Tags are taken off by a scan and entities decoded once
 * (`htmlToText`), so no order of replacements can leave a tag behind.
 */
export function plainSnippet(raw: string): string {
  const marked = raw.replace(/<ddd\s*\/>/g, '…').replace(/@@@(?:end)?hl@@@/g, '');
  return htmlToText(marked).replace(/\s+/g, ' ').trim();
}

/** The words as a quoted string inside JQL or CQL: no quote or backslash can end it early. */
function quoted(query: string): string {
  return `"${query.replace(/[\\"]/g, ' ').trim()}"`;
}

/** Where Microsoft serves SharePoint from, by cloud. */
const SHAREPOINT_DOMAINS = ['sharepoint.com', 'sharepoint.us', 'sharepoint.de', 'sharepoint.cn'];

/**
 * A person's own drive, by the host Microsoft serves it from: the tenant's
 * `-my` SharePoint host, or consumer OneDrive. The host is compared whole,
 * label by label, never searched for a piece of a name.
 */
function isOneDriveUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === '1drv.ms' || host === 'onedrive.live.com') return true;
    const [tenant, ...rest] = host.split('.');
    return tenant.endsWith('-my') && SHAREPOINT_DOMAINS.includes(rest.join('.'));
  } catch {
    return false;
  }
}

function driveHit(item: Record<string, unknown>, snippet: string): LiveHit | null {
  const parent = recordOrNull(item.parentReference);
  const itemId = str(item.id);
  const driveId = str(parent?.driveId);
  const name = str(item.name);
  // A folder is not a document; an item with no drive cannot be told from an indexed one.
  if (!itemId || !driveId || !name || isRecord(item.folder)) return null;
  const url = str(item.webUrl) || null;
  const personal = url ? isOneDriveUrl(url) : false;
  return {
    provider: 'sharepoint',
    refId: sharepointRefId(driveId, itemId),
    title: name,
    snippet,
    url,
    // A search hit names its drive by id only; the title and link say the rest.
    where: '',
    ...(personal ? { onedrive: true } : {}),
    updatedAt: str(item.lastModifiedDateTime) || null,
  };
}

/** Graph's `/search/query` answer for drive items. */
export function graphSearchHits(body: unknown): LiveHit[] {
  const hits: LiveHit[] = [];
  for (const response of list(recordOrNull(body)?.value)) {
    for (const container of list(response.hitsContainers)) {
      for (const hit of list(container.hits)) {
        const resource = recordOrNull(hit.resource);
        const found = resource ? driveHit(resource, plainSnippet(str(hit.summary))) : null;
        if (found) hits.push(found);
      }
    }
  }
  return hits;
}

/** Graph's `/me/drive/root/search` answer: the person's own drive, which has no excerpts. */
export function driveSearchHits(body: unknown): LiveHit[] {
  return list(recordOrNull(body)?.value)
    .map((item) => driveHit(item, ''))
    .filter((hit): hit is LiveHit => hit !== null)
    .map((hit) => ({ ...hit, onedrive: true }));
}

/** The hits of a Graph `/search/query` answer, each with its resource. */
function graphHitsOf(
  body: unknown
): { hit: Record<string, unknown>; resource: Record<string, unknown> }[] {
  return list(recordOrNull(body)?.value)
    .flatMap((response) => list(response.hitsContainers))
    .flatMap((container) => list(container.hits))
    .flatMap((hit) => {
      const resource = recordOrNull(hit.resource);
      return resource ? [{ hit, resource }] : [];
    });
}

/** Graph writes an event's time without its zone beside it; search answers in UTC. */
function utc(dateTime: string): string | null {
  if (!dateTime) return null;
  return /(Z|[+-]\d\d:?\d\d)$/.test(dateTime) ? dateTime : `${dateTime}Z`;
}

/** Graph's `/search/query` answer for messages. */
export function mailSearchHits(body: unknown): LiveHit[] {
  return graphHitsOf(body).flatMap(({ hit, resource }) => {
    const id = str(hit.hitId) || str(resource.id);
    if (!id) return [];
    const from = recordOrNull(recordOrNull(resource.from)?.emailAddress);
    return [
      {
        provider: 'mail' as const,
        refId: id,
        title: str(resource.subject) || '(no subject)',
        snippet: plainSnippet(str(hit.summary) || str(resource.bodyPreview)),
        url: str(resource.webLink) || null,
        where: str(from?.name) || str(from?.address),
        updatedAt: str(resource.receivedDateTime) || str(resource.sentDateTime) || null,
      },
    ];
  });
}

/** Graph's `/search/query` answer for calendar events: dated by when the event starts. */
export function eventSearchHits(body: unknown): LiveHit[] {
  return graphHitsOf(body).flatMap(({ hit, resource }) => {
    const id = str(hit.hitId) || str(resource.id);
    if (!id) return [];
    return [
      {
        provider: 'event' as const,
        refId: id,
        title: str(resource.subject) || '(no title)',
        snippet: plainSnippet(str(hit.summary) || str(resource.bodyPreview)),
        url: str(resource.webLink) || null,
        where: str(recordOrNull(resource.location)?.displayName),
        updatedAt: utc(str(recordOrNull(resource.start)?.dateTime)),
      },
    ];
  });
}

/**
 * Graph's `/search/query` answer for Teams messages, in chats and channels
 * alike. A message has no title of its own, so it is named by what it
 * says, as a WebEx message is.
 */
export function teamsSearchHits(body: unknown): LiveHit[] {
  return graphHitsOf(body).flatMap(({ hit, resource }) => {
    const id = str(hit.hitId) || str(resource.id);
    if (!id) return [];
    const from = recordOrNull(resource.from);
    const sender =
      str(recordOrNull(from?.emailAddress)?.name) || str(recordOrNull(from?.user)?.displayName);
    const said = plainSnippet(str(hit.summary) || str(recordOrNull(resource.body)?.content));
    return [
      {
        provider: 'teams' as const,
        refId: id,
        title: str(resource.subject) || said || '(no text)',
        snippet: str(resource.subject) ? said : '',
        url: str(resource.webLink) || null,
        where: sender,
        updatedAt: str(resource.createdDateTime) || str(resource.lastModifiedDateTime) || null,
      },
    ];
  });
}

/** Jira's `/search/jql` answer. */
export function jiraSearchHits(body: unknown, siteUrl: string): LiveHit[] {
  const site = siteUrl.replace(/\/+$/, '');
  return list(recordOrNull(body)?.issues).flatMap((issue) => {
    const key = str(issue.key);
    const fields = recordOrNull(issue.fields);
    if (!key) return [];
    const status = str(recordOrNull(fields?.status)?.name);
    return [
      {
        provider: 'jira' as const,
        refId: key,
        title: `${key} ${str(fields?.summary)}`.trim(),
        snippet: status,
        url: site ? `${site}/browse/${key}` : null,
        where: str(recordOrNull(fields?.project)?.name),
        updatedAt: str(fields?.updated) || null,
      },
    ];
  });
}

/** Confluence's `/rest/api/search` answer. */
export function confluenceSearchHits(body: unknown, siteUrl: string): LiveHit[] {
  const record = recordOrNull(body);
  const base = str(recordOrNull(record?._links)?.base) || `${siteUrl.replace(/\/+$/, '')}/wiki`;
  return list(record?.results).flatMap((result) => {
    const content = recordOrNull(result.content);
    const id = str(content?.id);
    if (!id) return [];
    const path = str(result.url) || str(recordOrNull(content?._links)?.webui);
    return [
      {
        provider: 'confluence' as const,
        refId: id,
        title: plainSnippet(str(result.title) || str(content?.title)),
        snippet: plainSnippet(str(result.excerpt)),
        url: path && siteUrl ? `${base}${path}` : null,
        where: str(recordOrNull(recordOrNull(result.resultGlobalContainer))?.title),
        updatedAt: str(result.lastModified) || null,
      },
    ];
  });
}

// ——— the calls ———

/** A person's grant on one tool: a fetcher that acts as them, and what the grant says of itself. */
export interface LiveGrant {
  auth: AuthedFetch;
  cloudId: string;
  siteUrl: string;
  scopes: readonly string[];
}

export type LiveGrantLookup = (provider: string, subject: string) => Promise<LiveGrant | null>;

/** The person's own grant from the delegate; null when they have not connected the tool. */
export const grantOf: LiveGrantLookup = async (provider, subject) => {
  const described = await delegateGrants().describe({ provider, subject });
  if (!described.ok) return null;
  const site = readAtlassianMetadata(described.val.metadata);
  return {
    auth: grantFetch({ provider, accountId: described.val.accountId }),
    cloudId: site.cloudId,
    siteUrl: site.siteUrl,
    scopes: described.val.grantedScopes ?? described.val.requestedScopes,
  };
};

class LiveFailure extends Error {}

async function askMicrosoft(
  grant: LiveGrant,
  query: string,
  limit: number
): Promise<LiveHit[] | null> {
  // A grant with no Files scope cannot read a drive: it is not asked.
  if (!grant.scopes.some((scope) => scope.startsWith('Files.') || scope === 'Sites.Read.All')) {
    return null;
  }
  // Search across everything the person can open needs the wide scopes;
  // on Files.Read alone it is their own drive that is searched.
  const wide = grant.scopes.some(
    (scope) => scope === 'Files.Read.All' || scope === 'Sites.Read.All'
  );
  if (wide) {
    const answer = await graphRequest(grant.auth, '/search/query', {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            entityTypes: ['driveItem'],
            query: { queryString: withoutFiller(query) },
            from: 0,
            size: limit,
          },
        ],
      }),
      lane: 'interactive',
      timeoutMs: LIVE_BUDGET_MS,
    });
    if (!answer.ok) throw new LiveFailure(answer.err.message);
    return graphSearchHits(answer.val);
  }
  const q = encodeURIComponent(query.replace(/'/g, "''"));
  const answer = await graphRequest(
    grant.auth,
    `/me/drive/root/search(q='${q}')?$top=${limit}&$select=id,name,webUrl,lastModifiedDateTime,parentReference,folder`,
    { lane: 'interactive', timeoutMs: LIVE_BUDGET_MS }
  );
  if (!answer.ok) throw new LiveFailure(answer.err.message);
  return driveSearchHits(answer.val);
}

/** One entity type asked of Graph search, or null when the grant cannot read it at all. */
async function askOutlook(
  grant: LiveGrant,
  query: string,
  limit: number,
  entity: 'message' | 'event' | 'chatMessage',
  scopes: readonly string[]
): Promise<unknown | null> {
  if (!grant.scopes.some((granted) => scopes.some((scope) => granted.startsWith(scope))))
    return null;
  const answer = await graphRequest(grant.auth, '/search/query', {
    method: 'POST',
    body: JSON.stringify({
      // Graph reads every word as one to find: "and" would have to be in the item.
      requests: [
        {
          entityTypes: [entity],
          query: { queryString: withoutFiller(query) },
          from: 0,
          size: limit,
        },
      ],
    }),
    lane: 'interactive',
    timeoutMs: LIVE_BUDGET_MS,
  });
  if (!answer.ok) throw new LiveFailure(answer.err.message);
  return answer.val;
}

async function askMail(grant: LiveGrant, query: string, limit: number): Promise<LiveHit[] | null> {
  const body = await askOutlook(grant, query, limit, 'message', ['Mail.']);
  return body === null ? null : mailSearchHits(body);
}

async function askEvents(
  grant: LiveGrant,
  query: string,
  limit: number
): Promise<LiveHit[] | null> {
  const body = await askOutlook(grant, query, limit, 'event', ['Calendars.']);
  return body === null ? null : eventSearchHits(body);
}

/** Chats stand on one consent and channels on another: either is enough to ask. */
async function askTeams(grant: LiveGrant, query: string, limit: number): Promise<LiveHit[] | null> {
  const body = await askOutlook(grant, query, limit, 'chatMessage', [
    'Chat.Read',
    'ChannelMessage.Read',
  ]);
  return body === null ? null : teamsSearchHits(body);
}

async function askJira(grant: LiveGrant, query: string, limit: number): Promise<LiveHit[]> {
  const answer = await atlassianFetch({
    product: 'jira',
    cloudId: grant.cloudId,
    auth: grant.auth,
    path: '/rest/api/3/search/jql',
    method: 'POST',
    json: {
      jql: `text ~ ${quoted(query)} ORDER BY updated DESC`,
      fields: ['summary', 'status', 'project', 'updated'],
      maxResults: limit,
    },
    lane: 'interactive',
  });
  if (!answer.ok) throw new LiveFailure(answer.error);
  return jiraSearchHits(answer.body, grant.siteUrl);
}

async function askConfluence(grant: LiveGrant, query: string, limit: number): Promise<LiveHit[]> {
  const cql = encodeURIComponent(`type = page AND text ~ ${quoted(query)}`);
  const answer = await atlassianFetch({
    product: 'confluence',
    cloudId: grant.cloudId,
    auth: grant.auth,
    path: `/wiki/rest/api/search?cql=${cql}&limit=${limit}`,
    lane: 'interactive',
  });
  if (!answer.ok) throw new LiveFailure(answer.error);
  return confluenceSearchHits(answer.body, grant.siteUrl);
}

const ASK: Record<
  LiveSourceId,
  {
    provider: string;
    /** Null when the grant does not reach this at all: left out, as a tool not connected is. */
    ask: (grant: LiveGrant, query: string, limit: number) => Promise<LiveHit[] | null>;
  }
> = {
  microsoft: { provider: MICROSOFT, ask: askMicrosoft },
  mail: { provider: MICROSOFT, ask: askMail },
  events: { provider: MICROSOFT, ask: askEvents },
  teams: { provider: MICROSOFT, ask: askTeams },
  jira: { provider: ATLASSIAN, ask: askJira },
  confluence: { provider: ATLASSIAN_CONFLUENCE, ask: askConfluence },
};

const TIMED_OUT = Symbol('timed out');

export interface LiveSearchRequest {
  subject: string;
  query: string;
  /** The tools to ask; one the person has not connected is left out of the answer. */
  sources: readonly LiveSourceId[];
  /** ISO-8601: results last changed before this are left out. */
  after?: string;
  budgetMs?: number;
  limit?: number;
  grants?: LiveGrantLookup;
  /** Told of a tool that failed or timed out, for the log. */
  onProblem?: (id: LiveSourceId, status: 'timeout' | 'failed', error: string) => void;
}

/**
 * Ask each connected tool, side by side, each under its own budget. The
 * answer names every tool that was asked, in the order given.
 */
export async function searchLive(request: LiveSearchRequest): Promise<LiveSourceAnswer[]> {
  const query = request.query.trim();
  if (!query || !request.subject) return [];
  const budgetMs = request.budgetMs ?? LIVE_BUDGET_MS;
  const limit = request.limit ?? LIVE_LIMIT;
  const lookup = request.grants ?? grantOf;
  const after = request.after ? Date.parse(request.after) : NaN;

  const answers = await Promise.all(
    request.sources.map(async (id): Promise<LiveSourceAnswer | null> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const budget = new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), budgetMs);
      });
      try {
        // Finding the grant is inside the budget too: the delegate is a call away.
        const asked = (async () => {
          const grant = await lookup(ASK[id].provider, request.subject);
          return grant ? ASK[id].ask(grant, query, limit) : null;
        })();
        // A call that loses to the budget still ends; its failure is nobody's to handle.
        asked.catch(() => undefined);
        const hits = await Promise.race([asked, budget]);
        if (hits === TIMED_OUT) {
          request.onProblem?.(id, 'timeout', `no answer within ${budgetMs}ms`);
          return { id, status: 'timeout', hits: [] };
        }
        if (hits === null) return null;
        const kept = Number.isNaN(after)
          ? hits
          : hits.filter((hit) => hit.updatedAt !== null && Date.parse(hit.updatedAt) >= after);
        return { id, status: 'ok', hits: kept.slice(0, limit) };
      } catch (error) {
        request.onProblem?.(id, 'failed', error instanceof Error ? error.message : String(error));
        return { id, status: 'failed', hits: [] };
      } finally {
        clearTimeout(timer);
      }
    })
  );
  return answers.filter((answer): answer is LiveSourceAnswer => answer !== null);
}

/**
 * Whether search_knowledge asks the tools live as well, as the Library's
 * page does. Off unless the deployment sets `KNOWLEDGE_LIVE_SEARCH=1`: a
 * model searches far more often than a person, and each search is then a
 * request to every connected tool.
 */
export function liveSearchInTools(): boolean {
  return process.env.KNOWLEDGE_LIVE_SEARCH === '1';
}

/** What search_knowledge asks live: not mail, events or Teams messages, which a model reads with the outlook_* and teams_* tools. */
const TOOL_LIVE_SOURCES: readonly LiveSourceId[] = ['microsoft', 'jira', 'confluence'];

/** The tools asked for a choice of index source names (search_knowledge's `sources`); none is all. */
export function liveSourcesFor(sources: readonly string[]): LiveSourceId[] {
  if (sources.length === 0) return [...TOOL_LIVE_SOURCES];
  const asked = new Set<LiveSourceId>();
  for (const source of sources) {
    if (source === 'sharepoint' || source === 'onedrive') asked.add('microsoft');
    if (source === 'jira' || source === 'confluence') asked.add(source);
  }
  return TOOL_LIVE_SOURCES.filter((id) => asked.has(id));
}

const LIVE_NAME: Record<LiveSourceId, string> = {
  microsoft: 'Microsoft 365',
  mail: 'Outlook mail',
  events: 'Outlook calendar',
  teams: 'Teams',
  jira: 'Jira',
  confluence: 'Confluence',
};

/**
 * The live answers as lines for a model, under the index's results:
 * what each tool found that the index did not answer with (`held` is the
 * index's `provider:ref` of each document), and which tool did not answer.
 * Empty when there is nothing to add.
 */
export function renderLiveAnswers(
  answers: readonly LiveSourceAnswer[],
  held: ReadonlySet<string>
): string {
  const lines: string[] = [];
  for (const answer of answers) {
    if (answer.status !== 'ok') {
      lines.push(
        `${LIVE_NAME[answer.id]} ${answer.status === 'timeout' ? 'did not answer in time' : 'could not be searched'}; its live results are missing.`
      );
      continue;
    }
    for (const hit of answer.hits) {
      if (held.has(`${hit.provider}:${hit.refId}`)) continue;
      lines.push(
        `- ${hit.title} — ${hit.onedrive ? 'onedrive' : hit.provider}` +
          (hit.where ? ` — ${hit.where}` : '') +
          (hit.url ? ` — ${hit.url}` : '') +
          (hit.snippet ? `\n  ${hit.snippet}` : '')
      );
    }
  }
  if (lines.length === 0) return '';
  return [
    'Live from your connected tools (not indexed; titles and snippets only, open the link or use the tool to read one):',
    ...lines,
  ].join('\n');
}
