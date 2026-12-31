/**
 * The Library's search: what the person asked for, the answers, and what
 * the page says of them. The index answers first: a list of documents,
 * best match first, one line of each; a press opens the whole document in
 * a dialog. The person's connected tools answer after, each in its own
 * time: what they found that the index does not hold is listed under it,
 * and a tool that did not answer is said so. The component makes the calls
 * and renders; nothing here reads the clock or the network.
 */

import { isRecord } from '@renkei/guards';
import { parseBlocks, withoutEchoedTitle } from './content-blocks';
import { detailRows, type DetailRow } from './detail-rows';
import type { LiveHit, LiveSourceAnswer, LiveSourceId } from '@/lib/library/live-search';
import {
  LIBRARY_KINDS,
  asksIndex,
  kindOfLive,
  kindOfSource,
  liveOfKinds,
  sourcesOfKinds,
} from './kinds';

/** One indexed passage, as the search answers it. */
export interface KnowledgeSearchHit {
  provider: string;
  refId: string;
  content: string;
  metadata: Record<string, unknown>;
  distance: number;
  /** Fused rank score, larger is better: what ordered the list. */
  score: number;
  /** Which retrieval arm(s) found it; `lexical` means the words matched, not the vector. */
  matched: 'semantic' | 'lexical' | 'both' | 'none';
  /** The item's LLM-extracted search terms; empty when enrichment did not run for it. */
  keywords: string[];
  /**
   * The distance as a grade, computed on the server against the org's
   * configured cutoff, so the same distance reads the same whichever
   * embedding model the org runs.
   */
  relevance: 'strong' | 'good' | 'possible' | 'weak';
  /** The source document's own date, when the connector recorded one. */
  sourceAt: string | null;
}

/** What the page can narrow by: the same knobs search_knowledge exposes. */
export interface KnowledgeSearchFilters {
  /** Source names from KNOWLEDGE_SOURCE_NAMES; empty means everything. */
  sources?: string[];
  /** ISO-8601; undated items are excluded when either bound is set. */
  after?: string;
  before?: string;
  /** Keep the matches beyond the organization's relevance cutoff too. */
  weak?: boolean;
}

export interface KnowledgeSearchResult {
  hits: KnowledgeSearchHit[];
  elided: number;
  /** Of `elided`, how many the source failed to answer for in time. */
  unverified?: number;
  error: string | null;
  /** The cookie named no live session: the page should send them to sign in. */
  signedOut?: boolean;
  /** True when these are the newest items rather than matches for a query. */
  browsing?: boolean;
  /** Semantic-only candidates dropped for lying beyond the org's relevance cutoff. */
  weak?: number;
}

export const K_OPTIONS = [10, 20, 30];

export const DATE_PRESETS: { id: string; label: string; days: number | null }[] = [
  { id: 'any', label: 'Any time', days: null },
  { id: '7', label: 'Last 7 days', days: 7 },
  { id: '30', label: 'Last 30 days', days: 30 },
  { id: '90', label: 'Last 90 days', days: 90 },
  { id: '365', label: 'Last year', days: 365 },
];

export interface SearchState {
  query: string;
  /** The kind chosen (kinds.ts), as a list of one; none is every kind. */
  kinds: string[];
  date: string;
  k: number;
  /** Whether the matches beyond the relevance cutoff are asked for too. */
  weak: boolean;
  busy: boolean;
  result: KnowledgeSearchResult | null;
  /** The query `result` answers: what the highlights mark. */
  answered: string;
  /** The words last sent: an answer to older words is not this search's. */
  asked: string;
  /** Whether the person's tools are still being asked. */
  liveBusy: boolean;
  /** What each connected tool answered for `asked`; null before they have. */
  live: LiveSourceAnswer[] | null;
  /** The document open in the dialog, by its key. */
  open: string | null;
  /** Why "Ask about this" did not open a chat, shown in the dialog. */
  askError: string | null;
}

export type SearchAction =
  | { type: 'queryChanged'; query: string }
  /** A tab pressed: one kind, or null for All. */
  | { type: 'kindChosen'; kind: string | null }
  | { type: 'dateChanged'; date: string }
  | { type: 'kChanged'; k: number }
  | { type: 'weakAsked' }
  | { type: 'sent'; query: string; live: boolean }
  | { type: 'answered'; query: string; result: KnowledgeSearchResult }
  | { type: 'liveAnswered'; query: string; answers: LiveSourceAnswer[] }
  | { type: 'opened'; key: string }
  | { type: 'closed' }
  | { type: 'askFailed'; error: string };

export const initialSearch: SearchState = {
  query: '',
  kinds: [],
  date: 'any',
  k: 10,
  weak: false,
  busy: false,
  result: null,
  answered: '',
  asked: '',
  liveBusy: false,
  live: null,
  open: null,
  askError: null,
};

export function searchReducer(state: SearchState, action: SearchAction): SearchState {
  switch (action.type) {
    case 'queryChanged':
      // Other words are another search: the weaker matches were asked for of this one.
      return { ...state, query: action.query, weak: false };
    case 'kindChosen':
      return { ...state, kinds: action.kind === null ? [] : [action.kind] };
    case 'dateChanged':
      return { ...state, date: action.date };
    case 'kChanged':
      return { ...state, k: action.k };
    case 'weakAsked':
      // Asked of the words that were answered: the box says those again.
      return { ...state, weak: true, query: state.answered };
    case 'sent':
      // What the tools said of the search before is not this one's.
      return { ...state, busy: true, asked: action.query, liveBusy: action.live, live: null };
    case 'answered':
      // The list is another list: a document open over the old one closes.
      return {
        ...state,
        busy: false,
        result: action.result,
        answered: action.query,
        open: null,
        askError: null,
      };
    case 'liveAnswered':
      // A slow tool answering words the person has moved on from is dropped.
      if (action.query !== state.asked) return state;
      return { ...state, liveBusy: false, live: action.answers };
    case 'opened':
      return { ...state, open: action.key, askError: null };
    case 'closed':
      return { ...state, open: null, askError: null };
    case 'askFailed':
      // The document stays open: the person may copy it instead.
      return { ...state, askError: action.error };
  }
}

/** Search needs words; without them the page browses the newest items by itself. */
export function canSearch(state: SearchState): boolean {
  return !state.busy && state.query.trim() !== '';
}

/** What the search is sent as. `now` is the time the date preset counts back from. */
export function requestOf(
  state: Pick<SearchState, 'kinds' | 'date' | 'k' | 'weak'>,
  query: string,
  now: number
): { query: string; k: number; filters: KnowledgeSearchFilters } {
  const days = DATE_PRESETS.find((preset) => preset.id === state.date)?.days ?? null;
  return {
    query,
    k: state.k,
    filters: {
      sources: sourcesOfKinds(state.kinds),
      ...(days === null ? {} : { after: new Date(now - days * 24 * 3600 * 1000).toISOString() }),
      ...(state.weak ? { weak: true } : {}),
    },
  };
}

/**
 * The tools to ask live for these words, or none: browsing the newest
 * asks nobody, and neither does a search of only `key:value` filters,
 * which are the index's own details.
 */
export function liveRequestOf(state: Pick<SearchState, 'kinds'>, query: string): LiveSourceId[] {
  const words = query
    .split(/\s+/)
    .filter((word) => word !== '' && !/^[\w.-]+:\S/.test(word) && !/^(&&|\|\||[()]+)$/.test(word));
  return words.length === 0 ? [] : liveOfKinds(state.kinds);
}

/**
 * Whether these kinds ask the index at all. With only mail or events
 * pressed they do not: the index holds neither, and the page answers
 * itself with `unindexedAnswer`.
 */
export function indexAsked(state: Pick<SearchState, 'kinds'>): boolean {
  return asksIndex(state.kinds);
}

/** The index's answer for kinds it holds nothing of: no results, and no fault. */
export function unindexedAnswer(query: string): KnowledgeSearchResult {
  return { hits: [], elided: 0, error: null, browsing: query.trim() === '' };
}

// ——— a hit in the person's words ———

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

const PROVIDER: Record<string, { label: string; tone: SourceTone; option: string }> = {
  jira: { label: 'Jira', tone: 'purple', option: 'jira' },
  confluence: { label: 'Confluence', tone: 'blue', option: 'confluence' },
  sharepoint: { label: 'SharePoint', tone: 'teal', option: 'sharepoint' },
  zoom: { label: 'Zoom', tone: 'indigo', option: 'zoom' },
  webex: { label: 'WebEx', tone: 'green', option: 'webex' },
  microsoft: { label: 'Outlook', tone: 'blue', option: 'microsoft' },
  note: { label: 'Note', tone: 'neutral', option: 'notes' },
  // Live only: Outlook is never indexed.
  mail: { label: 'Mail', tone: 'blue', option: 'mail' },
  event: { label: 'Calendar', tone: 'blue', option: 'events' },
  teams: { label: 'Teams', tone: 'purple', option: 'teams' },
  artifact: { label: 'File', tone: 'orange', option: 'files' },
  fileshare: { label: 'Network share', tone: 'orange', option: 'shares' },
};

export type SourceTone = 'purple' | 'blue' | 'teal' | 'indigo' | 'green' | 'orange' | 'neutral';

/** A drive Graph calls personal or business is the person's OneDrive, not a library. */
function fromOneDrive(hit: Pick<KnowledgeSearchHit, 'provider' | 'metadata'>): boolean {
  return hit.provider === 'sharepoint' && str(hit.metadata.kind) === 'onedrive';
}

/** What a hit's source is called: its provider's name, and OneDrive for a file from one. */
function sourceOf(hit: Pick<KnowledgeSearchHit, 'provider' | 'metadata'>) {
  const provider = providerOf(hit.provider);
  return fromOneDrive(hit) ? { ...provider, label: 'OneDrive', option: 'onedrive' } : provider;
}

function providerOf(provider: string) {
  return (
    PROVIDER[provider] ?? {
      label: provider.charAt(0).toUpperCase() + provider.slice(1),
      tone: 'neutral' as const,
      option: provider,
    }
  );
}

/** A human title for a passage, from whichever metadata field the connector set. */
function titleOf(hit: KnowledgeSearchHit): string {
  const named = str(hit.metadata.subject) || str(hit.metadata.topic) || str(hit.metadata.title);
  if (named) return named;
  const firstLine = hit.content.split('\n', 1)[0]?.trim() ?? '';
  return firstLine.length > 100 ? `${firstLine.slice(0, 99)}…` : firstLine || '(untitled)';
}

/** Where in its tool a document sits: "Support · SUP-2291 · Resolved". */
function whereOf(hit: KnowledgeSearchHit): string {
  const meta = hit.metadata;
  const parts = (() => {
    switch (hit.provider) {
      case 'jira':
        return [str(meta.project), str(meta.ticket), str(meta.status)];
      case 'confluence':
        return [str(meta.space)];
      case 'sharepoint':
        // A OneDrive has no site or library: where a file sits is its folder.
        if (fromOneDrive(hit))
          return [str(meta.path).split('/').slice(0, -1).filter(Boolean).join(' / ')];
        return [[str(meta.site), str(meta.library)].filter(Boolean).join(' / ')];
      case 'zoom':
        return [str(meta.kind) === 'summary' ? 'Meeting summary' : '', str(meta.host)];
      case 'webex':
        return [str(meta.room)];
      case 'note':
        return ['My notes'];
      case 'artifact':
        return ['My files'];
      case 'fileshare':
        return [str(meta.shareName), str(meta.folder)];
      default:
        return [];
    }
  })();
  return parts.filter(Boolean).join(' · ');
}

/** The document's own date. Prefers the real column; metadata is the fallback for older rows. */
function dateOf(hit: KnowledgeSearchHit): string | null {
  return (
    hit.sourceAt ||
    str(hit.metadata.when) ||
    str(hit.metadata.created) ||
    str(hit.metadata.startTime) ||
    null
  );
}

/**
 * `url` is what the connectors record for Jira issues, Confluence pages
 * and SharePoint files alike; the older per-provider keys follow, so
 * passages indexed before it keep their link.
 */
function linkOf(hit: KnowledgeSearchHit): string | null {
  const meta = hit.metadata;
  return str(meta.url) || str(meta.webLink) || str(meta.note_link) || str(meta.join_url) || null;
}

const RELEVANCE: Record<KnowledgeSearchHit['relevance'], string> = {
  strong: 'Strong match',
  good: 'Good match',
  possible: 'Possible match',
  weak: 'Weak match',
};

// ——— documents ———

/** What Renkei itself holds has no tool to open it in or to check it against. */
const OPEN_OWN: Record<string, string> = {
  note: 'Open note',
  artifact: 'Open file',
  fileshare: 'Open file',
};
const OWN_FOOT: Record<string, string> = {
  note: 'Your own note.',
  artifact: 'Found by its name and summary.',
  fileshare: 'Found by its name and folder.',
};

/** One document, with every passage of it that matched. */
export interface DocumentGroup {
  key: string;
  best: KnowledgeSearchHit;
  others: KnowledgeSearchHit[];
}

/** The document a passage belongs to: passage refIds are `${refId}#0001`. */
function documentRefOf(hit: KnowledgeSearchHit): string {
  const hash = hit.refId.lastIndexOf('#');
  return hash > 0 ? hit.refId.slice(0, hash) : hit.refId;
}

/**
 * Collapse passage-level hits into documents: a long page split across
 * five passages is one result, shown by its best-ranked passage.
 *
 * The server's order is kept: it is a fusion of meaning and exact words,
 * and a passage found by its words may sit far in vector space and still
 * be the answer. Re-sorting by distance here would undo exactly that.
 */
export function groupByDocument(hits: readonly KnowledgeSearchHit[]): DocumentGroup[] {
  const groups = new Map<string, DocumentGroup>();
  for (const hit of hits) {
    const key = `${hit.provider}:${documentRefOf(hit)}`;
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, { key, best: hit, others: [] });
    } else if (hit.score > existing.best.score) {
      existing.others.push(existing.best);
      existing.best = hit;
    } else {
      existing.others.push(hit);
    }
  }
  return [...groups.values()];
}

// ——— highlights ———

/** Words the search itself drops: marking them would light up every passage. */
const FILLER = new Set([
  'and',
  'are',
  'but',
  'for',
  'from',
  'has',
  'have',
  'not',
  'that',
  'the',
  'this',
  'was',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'will',
  'with',
  'you',
  'your',
]);

/** Query words worth marking: short and filler words would light up everything. */
export function highlightTerms(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((term) => term.length > 2 && !FILLER.has(term))
    ),
  ];
}

export interface TextPart {
  text: string;
  /** Whether this run is one of the query's words. */
  hit: boolean;
}

/**
 * A text cut into runs, the query's words marked where a word starts with
 * one ("holiday" in "holidays", never "and" in "Wanda"). Terms are escaped
 * before they reach a RegExp: the query is what a person typed and must
 * never compile as a pattern.
 */
export function markedParts(text: string, terms: readonly string[]): TextPart[] {
  if (terms.length === 0) return text ? [{ text, hit: false }] : [];
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // split() with ONE capture group puts the captured separators at odd
  // indices: that parity is the match test.
  return text
    .split(new RegExp(`(?<![\\p{L}\\p{N}])(${escaped.join('|')})`, 'giu'))
    .map((part, index) => ({ text: part, hit: index % 2 === 1 }))
    .filter((part) => part.text !== '');
}

const EXCERPT_CHARS = 180;
/** How much of the excerpt comes before the first of the query's words. */
const EXCERPT_LEAD = 50;

/**
 * One line of a document for the list: its text without its own title and
 * headings' hashes, on one line, starting a little before the first of the
 * query's words so the reason it was found is in view.
 */
function excerptOf(hit: KnowledgeSearchHit, title: string, terms: readonly string[]): string {
  const flat = withoutEchoedTitle(parseBlocks(hit.content), title)
    .map((block) => block.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const lower = flat.toLowerCase();
  const first = terms
    .map((term) => lower.indexOf(term))
    .filter((at) => at >= 0)
    .sort((a, b) => a - b)[0];
  const start = first === undefined || first <= EXCERPT_LEAD ? 0 : first - EXCERPT_LEAD;
  const cut = flat.slice(start, start + EXCERPT_CHARS);
  return `${start > 0 ? '…' : ''}${cut}${start + EXCERPT_CHARS < flat.length ? '…' : ''}`;
}

// ——— what the page shows ———

export interface ResultRow {
  key: string;
  source: string;
  tone: SourceTone;
  where: string;
  /** The document's date as recorded, for the page to print in the reader's own format. */
  date: string | null;
  title: string;
  excerpt: TextPart[];
  /** "Strong match · your words appear · 3 passages" */
  match: string;
  open: boolean;
}

function rowOf(group: DocumentGroup, terms: readonly string[], open: string | null): ResultRow {
  const hit = group.best;
  const provider = sourceOf(hit);
  const title = titleOf(hit);
  const passages = group.others.length + 1;
  const worded = [hit, ...group.others].some(
    (each) => each.matched === 'lexical' || each.matched === 'both'
  );
  return {
    key: group.key,
    source: provider.label,
    tone: provider.tone,
    where: whereOf(hit),
    date: dateOf(hit),
    title,
    excerpt: markedParts(excerptOf(hit, title, terms), terms),
    match: [
      RELEVANCE[hit.relevance],
      worded ? 'your words appear' : '',
      passages > 1 ? `${passages} passages` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    open: group.key === open,
  };
}

/** The results, one row a document, in the server's order. */
export function resultRows(state: SearchState): ResultRow[] {
  const terms = highlightTerms(state.answered);
  return groupByDocument(state.result?.hits ?? []).map((group) => rowOf(group, terms, state.open));
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** The line over the list: how many, and in what order. */
export function summaryOf(state: SearchState): string | null {
  const groups = groupByDocument(state.result?.hits ?? []);
  if (!state.result || state.result.error || groups.length === 0) return null;
  return state.result.browsing
    ? `The ${plural(groups.length, 'most recent item')}, newest first`
    : `${plural(groups.length, 'result')}, best match first`;
}

/** What the page says in place of a list, or null when there is one (or no answer yet). */
export function emptyText(state: SearchState): string | null {
  const result = state.result;
  if (!result || result.error || result.hits.length > 0) return null;
  const narrowed = state.kinds.length > 0 || state.date !== 'any';
  if (result.browsing) {
    // Mail is found by words only: there is no newest to browse.
    if (!indexAsked(state)) return 'Search to find mail.';
    return narrowed
      ? 'Nothing indexed yet for those filters.'
      : 'Nothing indexed for you yet. Add a source under Sources.';
  }
  // The tools may still find it, or have: the list under says so itself.
  if (state.liveBusy || liveSections(state).some((section) => section.rows.length > 0)) return null;
  return narrowed ? 'No accessible results for those filters.' : 'No accessible results.';
}

/** How many weaker matches were left out, when there are some to ask for. */
export function weakHidden(state: SearchState): string | null {
  const weak = state.result?.weak ?? 0;
  if (weak === 0 || state.weak) return null;
  return `${plural(weak, 'weaker match', 'weaker matches')} hidden.`;
}

/** A kind's tab: whether it is the one chosen, and how many of the results are its own. */
export interface KindTab {
  /** Null is All. */
  id: string | null;
  label: string;
  chosen: boolean;
  /** Said beside the label when there is something to count. */
  count: number | null;
  /** In the row at every width, only where there is room, or under More. */
  place: 'row' | 'wide' | 'more';
}

/**
 * The kind tabs: All, then each kind, one chosen at a time. Under All each
 * kind counts its own results, the index's and what the tools added; a
 * chosen kind counts its own, and the others, not searched, say nothing.
 */
export function kindTabs(state: SearchState): KindTab[] {
  const groups = groupByDocument(state.result?.hits ?? []);
  const counted = state.result !== null && !state.result.error;
  const live = liveSections(state);
  const all = state.kinds.length === 0;
  const kinds = LIBRARY_KINDS.map((kind): KindTab => {
    const chosen = state.kinds.includes(kind.id);
    return {
      id: kind.id,
      label: kind.label,
      chosen,
      count:
        counted && (all || chosen)
          ? groups.filter((group) => kindOfSource(sourceOf(group.best).option) === kind.id).length +
            live
              .filter((section) => kindOfLive(section.id) === kind.id)
              .reduce((sum, section) => sum + section.rows.length, 0)
          : null,
      place: kind.place,
    };
  });
  return [{ id: null, label: 'All', chosen: all, count: null, place: 'row' }, ...kinds];
}

/**
 * What the More button says: the chosen kind when that kind is under it,
 * so what narrows the list is never out of sight. `phone` is the label
 * where the row is short and the `wide` kinds are under More too.
 */
export function moreTab(tabs: readonly KindTab[]): {
  label: string;
  chosen: boolean;
  phoneLabel: string;
  phoneChosen: boolean;
} {
  const chosen = tabs.find((tab) => tab.chosen);
  const under = chosen?.place === 'more';
  const phoneUnder = under || chosen?.place === 'wide';
  return {
    label: under && chosen ? chosen.label : 'More',
    chosen: under,
    phoneLabel: phoneUnder && chosen ? chosen.label : 'More',
    phoneChosen: phoneUnder,
  };
}

// ——— what the person's tools found ———

const LIVE_NAME: Record<LiveSourceId, string> = {
  microsoft: 'Microsoft 365',
  mail: 'Outlook mail',
  events: 'Outlook calendar',
  teams: 'Teams',
  jira: 'Jira',
  confluence: 'Confluence',
};

const LIVE_IDS: ReadonlySet<string> = new Set(Object.keys(LIVE_NAME));

/** The live route's answer, read from the wire: anything that is not one is no answer. */
export function liveAnswersOf(body: unknown): LiveSourceAnswer[] {
  const sources = isRecord(body) && Array.isArray(body.sources) ? body.sources : [];
  return sources.filter(
    (source): source is LiveSourceAnswer =>
      isRecord(source) &&
      LIVE_IDS.has(String(source.id)) &&
      (source.status === 'ok' || source.status === 'timeout' || source.status === 'failed') &&
      Array.isArray(source.hits)
  );
}

/** One thing a tool found that the index does not hold: a line that leads to it there. */
export interface LiveRow {
  key: string;
  source: string;
  tone: SourceTone;
  where: string;
  date: string | null;
  title: string;
  snippet: TextPart[];
  href: string | null;
}

export interface LiveSection {
  id: LiveSourceId;
  name: string;
  /** Why there are no rows from a tool that did not answer; null when it did. */
  problem: string | null;
  rows: LiveRow[];
}

function liveRowOf(hit: LiveHit, terms: readonly string[]): LiveRow {
  const provider = hit.onedrive
    ? { ...providerOf(hit.provider), label: 'OneDrive' }
    : providerOf(hit.provider);
  return {
    key: `${hit.provider}:${hit.refId}`,
    source: provider.label,
    tone: provider.tone,
    where: hit.where,
    date: hit.updatedAt,
    title: hit.title,
    snippet: markedParts(hit.snippet, terms),
    href: hit.url,
  };
}

/**
 * What each tool found, less what the index already answered with (the
 * same document under the same ref). A tool with nothing more to add is
 * left out; one that did not answer stays, saying so.
 */
export function liveSections(state: SearchState): LiveSection[] {
  const held = new Set(groupByDocument(state.result?.hits ?? []).map((group) => group.key));
  const terms = highlightTerms(state.asked);
  return (state.live ?? [])
    .map((answer) => ({
      id: answer.id,
      name: LIVE_NAME[answer.id],
      problem:
        answer.status === 'timeout'
          ? `${LIVE_NAME[answer.id]} did not answer in time.`
          : answer.status === 'failed'
            ? `${LIVE_NAME[answer.id]} could not be searched.`
            : null,
      rows: answer.hits.map((hit) => liveRowOf(hit, terms)).filter((row) => !held.has(row.key)),
    }))
    .filter((section) => section.problem !== null || section.rows.length > 0);
}

export interface DocumentSection {
  key: string;
  text: string;
}

export interface DocumentDetail {
  key: string;
  source: string;
  tone: SourceTone;
  where: string;
  title: string;
  /** "Open in Jira", with where it leads, when the connector recorded a link. */
  link: { label: string; href: string } | null;
  fields: DetailRow[];
  /** The document's matching passages, in the document's own order. */
  sections: DocumentSection[];
  /** Every passage as one text, for Copy. */
  text: string;
  foot: string;
  /** The question "Ask about this" puts in a new chat's message box. */
  question: string;
}

/** What only someone tracing a result wants: after the document's own fields. */
const TRACE = new Set(['Reference', 'Match distance']);

/** The document's fields: its own first, then the ones for tracing a result. */
function fieldsOf(hit: KnowledgeSearchHit): DetailRow[] {
  // The badge already names the source.
  const rows = detailRows(hit).filter((row) => row.label !== 'Source');
  return [
    ...rows.filter((row) => !TRACE.has(row.label)),
    ...rows.filter((row) => TRACE.has(row.label)),
  ];
}

/** The document open in the dialog, or null. */
export function openDocument(state: SearchState): DocumentDetail | null {
  const group = groupByDocument(state.result?.hits ?? []).find((each) => each.key === state.open);
  if (!group) return null;
  const hit = group.best;
  const provider = sourceOf(hit);
  const title = titleOf(hit);
  const href = linkOf(hit);
  const passages = [hit, ...group.others].sort((a, b) =>
    a.refId < b.refId ? -1 : a.refId > b.refId ? 1 : 0
  );
  return {
    key: group.key,
    source: provider.label,
    tone: provider.tone,
    where: whereOf(hit),
    title,
    link: href ? { label: OPEN_OWN[hit.provider] ?? `Open in ${provider.label}`, href } : null,
    fields: fieldsOf(hit),
    sections: passages.map((passage) => ({ key: passage.refId, text: passage.content })),
    text: passages.map((passage) => passage.content).join('\n\n'),
    foot: OWN_FOOT[hit.provider] ?? `Checked against ${provider.label} for your access just now.`,
    question: `About “${title}” (${provider.label}${whereOf(hit) ? `, ${whereOf(hit)}` : ''}): `,
  };
}
