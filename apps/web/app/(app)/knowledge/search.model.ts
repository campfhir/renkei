/**
 * The Knowledge search page: what the person asked for, the answer, and
 * what the page says of it. The results are a list of documents, best
 * match first, one line of each; a press opens the whole document in a
 * dialog. The component makes the call and renders; nothing here reads the
 * clock or the network.
 */

import { parseBlocks, withoutEchoedTitle } from './content-blocks';
import { detailRows, type DetailRow } from './detail-rows';
import { SOURCE_OPTIONS } from './source-options';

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
  /** Source option ids, in the order chosen; none is every source. */
  sources: string[];
  date: string;
  k: number;
  /** Whether the matches beyond the relevance cutoff are asked for too. */
  weak: boolean;
  busy: boolean;
  result: KnowledgeSearchResult | null;
  /** The query `result` answers: what the highlights mark. */
  answered: string;
  /** The document open in the dialog, by its key. */
  open: string | null;
  /** Why "Ask about this" did not open a chat, shown in the dialog. */
  askError: string | null;
}

export type SearchAction =
  | { type: 'queryChanged'; query: string }
  | { type: 'sourcesChanged'; sources: string[] }
  | { type: 'dateChanged'; date: string }
  | { type: 'kChanged'; k: number }
  | { type: 'weakAsked' }
  | { type: 'sent' }
  | { type: 'answered'; query: string; result: KnowledgeSearchResult }
  | { type: 'opened'; key: string }
  | { type: 'closed' }
  | { type: 'askFailed'; error: string };

export const initialSearch: SearchState = {
  query: '',
  sources: [],
  date: 'any',
  k: 10,
  weak: false,
  busy: false,
  result: null,
  answered: '',
  open: null,
  askError: null,
};

export function searchReducer(state: SearchState, action: SearchAction): SearchState {
  switch (action.type) {
    case 'queryChanged':
      // Other words are another search: the weaker matches were asked for of this one.
      return { ...state, query: action.query, weak: false };
    case 'sourcesChanged':
      return { ...state, sources: action.sources };
    case 'dateChanged':
      return { ...state, date: action.date };
    case 'kChanged':
      return { ...state, k: action.k };
    case 'weakAsked':
      // Asked of the words that were answered: the box says those again.
      return { ...state, weak: true, query: state.answered };
    case 'sent':
      return { ...state, busy: true };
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
  state: Pick<SearchState, 'sources' | 'date' | 'k' | 'weak'>,
  query: string,
  now: number
): { query: string; k: number; filters: KnowledgeSearchFilters } {
  const days = DATE_PRESETS.find((preset) => preset.id === state.date)?.days ?? null;
  return {
    query,
    k: state.k,
    filters: {
      sources: state.sources,
      ...(days === null ? {} : { after: new Date(now - days * 24 * 3600 * 1000).toISOString() }),
      ...(state.weak ? { weak: true } : {}),
    },
  };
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
  artifact: { label: 'File', tone: 'orange', option: 'files' },
};

export type SourceTone = 'purple' | 'blue' | 'teal' | 'indigo' | 'green' | 'orange' | 'neutral';

/** A drive Graph calls personal or business is the person's OneDrive, not a library. */
function fromOneDrive(hit: Pick<KnowledgeSearchHit, 'provider' | 'metadata'>): boolean {
  const driveType = str(hit.metadata.driveType);
  return hit.provider === 'sharepoint' && (driveType === 'personal' || driveType === 'business');
}

/** What a hit's source is called: its provider's name, and OneDrive for a file from one. */
function sourceOf(hit: Pick<KnowledgeSearchHit, 'provider' | 'metadata'>) {
  const provider = providerOf(hit.provider);
  return fromOneDrive(hit) ? { ...provider, label: 'OneDrive' } : provider;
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
const OPEN_OWN: Record<string, string> = { note: 'Open note', artifact: 'Open file' };
const OWN_FOOT: Record<string, string> = {
  note: 'Your own note.',
  artifact: 'Found by its name and summary.',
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

/** Query words worth marking: short filler words would light up everything. */
export function highlightTerms(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((term) => term.length > 2)
    ),
  ];
}

export interface TextPart {
  text: string;
  /** Whether this run is one of the query's words. */
  hit: boolean;
}

/**
 * A text cut into runs, the query's words marked. Terms are escaped before
 * they reach a RegExp: the query is what a person typed and must never
 * compile as a pattern.
 */
export function markedParts(text: string, terms: readonly string[]): TextPart[] {
  if (terms.length === 0) return text ? [{ text, hit: false }] : [];
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // split() with ONE capture group puts the captured separators at odd
  // indices: that parity is the match test.
  return text
    .split(new RegExp(`(${escaped.join('|')})`, 'gi'))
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
  const narrowed = state.sources.length > 0 || state.date !== 'any';
  if (result.browsing) {
    return narrowed
      ? 'Nothing indexed yet for those filters.'
      : 'Nothing indexed for you yet. Add a source on the Sources tab.';
  }
  return narrowed ? 'No accessible results for those filters.' : 'No accessible results.';
}

/** How many weaker matches were left out, when there are some to ask for. */
export function weakHidden(state: SearchState): string | null {
  const weak = state.result?.weak ?? 0;
  if (weak === 0 || state.weak) return null;
  return `${plural(weak, 'weaker match', 'weaker matches')} hidden.`;
}

/**
 * The source box's options, each with how many of the results are its own.
 * While the box narrows the search, a source left out has no results to
 * count, so it says nothing rather than "none".
 */
export function sourceOptions(state: SearchState): { id: string; label: string; note?: string }[] {
  const groups = groupByDocument(state.result?.hits ?? []);
  const counted = state.result !== null && !state.result.error;
  return SOURCE_OPTIONS.map((option) => {
    if (!counted || (state.sources.length > 0 && !state.sources.includes(option.id))) return option;
    const count = groups.filter((group) => providerOf(group.best.provider).option === option.id);
    return { ...option, note: count.length === 0 ? 'none' : plural(count.length, 'result') };
  });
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
