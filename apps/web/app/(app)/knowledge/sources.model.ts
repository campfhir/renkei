export type WatchProvider = 'jira' | 'confluence' | 'sharepoint';

export interface SourceConnections {
  jira: boolean;
  confluence: boolean;
  /** invariant: null on a grant from before scopes were recorded; no grant, no entry. */
  microsoft?: { scopes: string[] | null };
}

export interface IndexableSource {
  provider: WatchProvider;
  title: string;
}

/**
 * vendor: SharePoint's library picker needs Sites.Read.All on the grant.
 * Without it, listing sites and the background sweep can only end in a 403.
 *
 * why: a grant from before scopes were recorded is offered it, and the picker's
 * own error does the explaining.
 */
function readsSharePoint(microsoft: SourceConnections['microsoft']): boolean {
  if (!microsoft) return false;
  return microsoft.scopes === null || microsoft.scopes.includes('Sites.Read.All');
}

export function indexableSources(connections: SourceConnections): IndexableSource[] {
  const sources: IndexableSource[] = [];
  if (connections.jira) sources.push({ provider: 'jira', title: 'Jira' });
  if (connections.confluence) sources.push({ provider: 'confluence', title: 'Confluence' });
  if (readsSharePoint(connections.microsoft)) {
    sources.push({ provider: 'sharepoint', title: 'SharePoint' });
  }
  return sources;
}

export interface Source {
  provider: WatchProvider;
  scopeKey: string;
  scopeLabel: string | null;
  enabled: boolean;
  lastSyncedAt: string | null;
  /** invariant: in the index and findable now. */
  indexedObjects: number;
  /** invariant: read from the tool, not yet indexed. */
  queuedObjects: number;
  syncStatus: string;
}

export interface SourceOption {
  key: string;
  label: string;
  hint: string;
}

export interface Picker {
  provider: WatchProvider;
  /**
   * invariant: null until the list answers; SharePoint never loads one (its
   * site picker asks for its own).
   */
  options: SourceOption[] | null;
  /** invariant: set when the list could not be read; the key is then typed instead. */
  optionsError: string | null;
  choice: string;
  typedKey: string;
}

export interface SourcesState {
  /**
   * why: null until the first load answers, so "Nothing indexed yet." does not
   * flash before then.
   */
  sources: Source[] | null;
  /** invariant: none means every kind. */
  filter: readonly WatchProvider[];
  picker: Picker | null;
  /** invariant: the row id of the source whose Remove is waiting for its confirmation. */
  removing: string | null;
  busy: boolean;
  notice: string | null;
}

export type SourcesAction =
  | { type: 'loaded'; sources: Source[] }
  /** invariant: what is on screen stays, and an empty first load reads as no sources. */
  | { type: 'loadFailed' }
  | { type: 'filterToggled'; provider: WatchProvider }
  | { type: 'filterCleared' }
  | { type: 'pickerOpened'; provider: WatchProvider }
  | { type: 'pickerClosed' }
  | { type: 'optionsLoaded'; options: SourceOption[] }
  | { type: 'optionsFailed'; error: string }
  | { type: 'choiceChanged'; choice: string }
  | { type: 'typedKeyChanged'; value: string }
  | { type: 'sent' }
  | { type: 'added'; provider: WatchProvider; created: boolean }
  | { type: 'stopped' }
  | { type: 'resumed' }
  | { type: 'rebuilt'; provider: WatchProvider; purged: number; discarded: number }
  /** invariant: nothing goes until it is confirmed. */
  | { type: 'removeAsked'; id: string }
  | { type: 'removeCancelled' }
  | { type: 'removed'; provider: WatchProvider }
  /** invariant: the list stays as it was. */
  | { type: 'failed'; error: string };

export const initialSources: SourcesState = {
  sources: null,
  filter: [],
  picker: null,
  removing: null,
  busy: false,
  notice: null,
};

const WORDS: Record<WatchProvider, { tool: string; one: string; many: string; items: string }> = {
  jira: { tool: 'Jira', one: 'project', many: 'projects', items: 'issues' },
  confluence: { tool: 'Confluence', one: 'space', many: 'spaces', items: 'pages' },
  sharepoint: { tool: 'SharePoint', one: 'library', many: 'libraries', items: 'files' },
};

export function sourceWords(provider: WatchProvider): (typeof WORDS)[WatchProvider] {
  return WORDS[provider];
}

function count(value: number): string {
  return value.toLocaleString('en-US');
}

export function sourcesReducer(state: SourcesState, action: SourcesAction): SourcesState {
  switch (action.type) {
    case 'loaded':
      return { ...state, sources: action.sources };
    case 'loadFailed':
      return { ...state, sources: state.sources ?? [] };
    case 'filterToggled':
      return {
        ...state,
        filter: state.filter.includes(action.provider)
          ? state.filter.filter((provider) => provider !== action.provider)
          : [...state.filter, action.provider],
      };
    case 'filterCleared':
      return { ...state, filter: [] };
    case 'pickerOpened':
      return {
        ...state,
        notice: null,
        picker: {
          provider: action.provider,
          options: null,
          optionsError: null,
          choice: '',
          typedKey: '',
        },
      };
    case 'pickerClosed':
      return { ...state, picker: null };
    case 'optionsLoaded':
      return state.picker
        ? { ...state, picker: { ...state.picker, options: action.options } }
        : state;
    case 'optionsFailed':
      return state.picker
        ? { ...state, picker: { ...state.picker, optionsError: action.error } }
        : state;
    case 'choiceChanged':
      return state.picker
        ? { ...state, picker: { ...state.picker, choice: action.choice } }
        : state;
    case 'typedKeyChanged':
      return state.picker
        ? { ...state, picker: { ...state.picker, typedKey: action.value } }
        : state;
    case 'sent':
      return { ...state, busy: true, notice: null };
    case 'added':
      return {
        ...state,
        busy: false,
        picker: null,
        notice: action.created
          ? 'Indexing started. The first pass runs within a few minutes.'
          : `That ${WORDS[action.provider].one} was already being indexed.`,
      };
    case 'stopped':
      // why: only the reading stops. Without saying so, stopping looks like a
      // delete.
      return {
        ...state,
        busy: false,
        notice: 'Stopped updating. What was already indexed stays searchable.',
      };
    case 'resumed':
      return {
        ...state,
        busy: false,
        notice: 'Updating again. The next pass runs within a few minutes.',
      };
    case 'rebuilt':
      return {
        ...state,
        busy: false,
        notice:
          `Cleared ${count(action.purged)} indexed item(s)` +
          (action.discarded > 0
            ? `, and discarded ${count(action.discarded)} queued update(s) that would have rebuilt them`
            : '') +
          `. Re-reading this ${WORDS[action.provider].one} from scratch; nothing was changed in ${WORDS[action.provider].tool}.`,
      };
    case 'removeAsked':
      return { ...state, removing: action.id, notice: null };
    case 'removeCancelled':
      return { ...state, removing: null };
    case 'removed':
      return {
        ...state,
        busy: false,
        removing: null,
        notice: `Removed from your knowledge. Nothing changed in ${WORDS[action.provider].tool}.`,
      };
    case 'failed':
      // why: a refused removal closes its question; the answer is the notice.
      return { ...state, busy: false, removing: null, notice: action.error };
  }
}

export function canAdd(state: SourcesState): boolean {
  const picker = state.picker;
  if (!picker || state.busy) return false;
  return (picker.optionsError !== null ? picker.typedKey.trim() : picker.choice) !== '';
}

export function keyToAdd(picker: Picker): string {
  return picker.optionsError !== null ? picker.typedKey.trim() : picker.choice;
}

export type SourceStatus = 'up-to-date' | 'indexing' | 'failing' | 'stopped';

/**
 * why: stopped by the person comes first: a source they stopped is not failing,
 * whatever its last pass said. A failing source says so even with work queued,
 * since that is what wants doing.
 *
 * invariant: one never read yet, or with items still to index, is indexing.
 */
export function statusOf(source: Source): SourceStatus {
  if (!source.enabled) return 'stopped';
  if (source.syncStatus === 'error') return 'failing';
  if (source.lastSyncedAt === null || source.queuedObjects > 0) return 'indexing';
  return 'up-to-date';
}

const STATUS: Record<
  SourceStatus,
  { label: string; tone: 'green' | 'blue' | 'amber' | 'neutral' }
> = {
  'up-to-date': { label: 'Up to date', tone: 'green' },
  indexing: { label: 'Indexing', tone: 'blue' },
  failing: { label: 'Stopped updating', tone: 'amber' },
  stopped: { label: 'Stopped', tone: 'neutral' },
};

/** example: "just now", "4 minutes ago", "3 days ago". */
export function ago(iso: string, now: number): string {
  const elapsed = now - new Date(iso).getTime();
  const minutes = Number.isFinite(elapsed) ? Math.floor(elapsed / 60_000) : 0;
  if (minutes < 1) return 'just now';
  const [value, unit] =
    minutes < 60
      ? [minutes, 'minute']
      : minutes < 60 * 24
        ? [Math.floor(minutes / 60), 'hour']
        : [Math.floor(minutes / (60 * 24)), 'day'];
  return `${value} ${unit}${value === 1 ? '' : 's'} ago`;
}

export interface SourceRow {
  /** why: a key is only unique within its kind. */
  id: string;
  provider: WatchProvider;
  scopeKey: string;
  name: string;
  /**
   * example: "Jira project ENG". The key is given only where it is one a person
   * knows.
   */
  kind: string;
  status: SourceStatus;
  statusLabel: string;
  tone: 'green' | 'blue' | 'amber' | 'neutral';
  /** example: "1,342 issues", or "310 of 5,800 issues" while more are being indexed. */
  searchable: string;
  detail: string;
  canStop: boolean;
  canResume: boolean;
}

/**
 * why: a Jira project's key is how people name it; a Confluence space's id and
 * a SharePoint library's drive id are not, so those go unsaid.
 */
function kindOf(source: Source): string {
  const words = WORDS[source.provider];
  const key = source.provider === 'jira' && source.scopeLabel ? ` ${source.scopeKey}` : '';
  return `${words.tool} ${words.one}${key}`;
}

/**
 * why: "of" counts the work that exists (indexed and queued), not what the
 * sweep has read. That counter re-counts every item its overlap window
 * re-reads, so a finished source would look stuck short of it for good.
 */
function searchableOf(source: Source): string {
  const items = WORDS[source.provider].items;
  return source.queuedObjects > 0
    ? `${count(source.indexedObjects)} of ${count(source.indexedObjects + source.queuedObjects)} ${items}`
    : `${count(source.indexedObjects)} ${items}`;
}

function detailOf(source: Source, status: SourceStatus, now: number): string {
  // security: in Renkei's words, never the vendor's error. The connection that
  // failed may be somebody else's, and who else has a source is not shown.
  if (status === 'failing') {
    return `Renkei could not read it. Check ${WORDS[source.provider].tool} is still connected on Connectors; it is tried again every few minutes.`;
  }
  if (source.lastSyncedAt === null) {
    return status === 'stopped' ? 'Never read' : 'The first pass runs within a few minutes';
  }
  return `${status === 'stopped' ? 'Last checked' : 'Checked'} ${ago(source.lastSyncedAt, now)}`;
}

function rowOf(source: Source, now: number): SourceRow {
  const status = statusOf(source);
  return {
    id: `${source.provider}:${source.scopeKey}`,
    provider: source.provider,
    scopeKey: source.scopeKey,
    name: source.scopeLabel || source.scopeKey,
    kind: kindOf(source),
    status,
    statusLabel: STATUS[status].label,
    tone: STATUS[status].tone,
    searchable: searchableOf(source),
    detail: detailOf(source, status, now),
    canStop: status !== 'stopped',
    canResume: status === 'stopped',
  };
}

const ORDER: readonly WatchProvider[] = ['jira', 'confluence', 'sharepoint'];

export function sourceRows(state: SourcesState, now: number): SourceRow[] {
  const kept = (state.sources ?? []).filter(
    (source) => state.filter.length === 0 || state.filter.includes(source.provider)
  );
  return kept
    .map((source) => rowOf(source, now))
    .sort(
      (a, b) =>
        ORDER.indexOf(a.provider) - ORDER.indexOf(b.provider) ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    );
}

/** invariant: a source that has left the list meanwhile is not asked about. */
export function removalOf(
  state: SourcesState,
  now: number
): { row: SourceRow; tool: string } | null {
  if (state.removing === null) return null;
  const row = (state.sources ?? [])
    .map((source) => rowOf(source, now))
    .find((each) => each.id === state.removing);
  return row ? { row, tool: WORDS[row.provider].tool } : null;
}

/** invariant: over every source, whatever the filter. */
export function sourceTotals(state: SourcesState): {
  upToDate: number;
  searchable: number;
  indexing: number;
  needsAttention: number;
} {
  const sources = state.sources ?? [];
  const statuses = sources.map(statusOf);
  return {
    upToDate: statuses.filter((status) => status === 'up-to-date' || status === 'indexing').length,
    searchable: sources.reduce((sum, source) => sum + source.indexedObjects, 0),
    indexing: sources.reduce((sum, source) => sum + source.queuedObjects, 0),
    needsAttention: statuses.filter((status) => status === 'failing').length,
  };
}

export function filterOptions(
  state: SourcesState
): { provider: WatchProvider; label: string; count: number; on: boolean }[] {
  const sources = state.sources ?? [];
  return ORDER.map((provider) => ({
    provider,
    label: WORDS[provider].tool,
    count: sources.filter((source) => source.provider === provider).length,
    on: state.filter.includes(provider),
  })).filter((option) => option.count > 0);
}
