/**
 * The Sources tab of Knowledge (sources/sources-list.tsx): the Jira
 * projects, Confluence spaces, SharePoint libraries and OneDrive a person
 * keeps indexed, as last loaded, the filter over them, the "Index a source"
 * picker, and what is in flight.
 *
 * The component makes the calls and dispatches what the person did and
 * what the server answered; what the page says of a source (its status,
 * how much of it is searchable, when it was last checked), the four
 * figures above the list, which actions a row offers and what each one
 * says when it is done are here, and tested in sources.model.test.ts.
 */

export type WatchProvider = 'jira' | 'confluence' | 'sharepoint';

/**
 * What a person calls a source's kind. A OneDrive is watched as a drive,
 * the way a SharePoint library is (provider `sharepoint`), and is a kind
 * of its own on the page.
 */
export type SourceKind = WatchProvider | 'onedrive';

/** What the page knows of the person's grants, by the connection each manager reads through. */
export interface SourceConnections {
  jira: boolean;
  confluence: boolean;
  /** The Microsoft grant's scopes, null on a grant from before scopes were recorded; no grant, no entry. */
  microsoft?: { scopes: string[] | null };
}

export interface IndexableSource {
  kind: SourceKind;
  title: string;
}

/**
 * SharePoint's library picker needs Sites.Read.All on the grant: without
 * it listing sites and the background sweep can only end in a 403. A grant
 * from before scopes were recorded is offered it, and the picker's own
 * error does the explaining.
 */
function readsSharePoint(microsoft: SourceConnections['microsoft']): boolean {
  if (!microsoft) return false;
  return microsoft.scopes === null || microsoft.scopes.includes('Sites.Read.All');
}

/**
 * A person's own OneDrive is read on Files.Read, which every wider Files
 * scope carries; it needs nothing of SharePoint's.
 */
function readsOneDrive(microsoft: SourceConnections['microsoft']): boolean {
  if (!microsoft) return false;
  return microsoft.scopes === null || microsoft.scopes.some((scope) => scope.startsWith('Files.'));
}

/** The kinds of source this person can add, in the order the picker offers them. */
export function indexableSources(connections: SourceConnections): IndexableSource[] {
  const sources: IndexableSource[] = [];
  if (connections.jira) sources.push({ kind: 'jira', title: 'Jira' });
  if (connections.confluence) sources.push({ kind: 'confluence', title: 'Confluence' });
  if (readsSharePoint(connections.microsoft)) {
    sources.push({ kind: 'sharepoint', title: 'SharePoint' });
  }
  if (readsOneDrive(connections.microsoft)) sources.push({ kind: 'onedrive', title: 'OneDrive' });
  return sources;
}

// ——— the list ———

/** One watched scope, as GET /api/watches answers it. */
export interface Source {
  provider: WatchProvider;
  scopeKey: string;
  scopeLabel: string | null;
  /** Graph's kind of drive: `personal` or `business` is a OneDrive. Absent on anything else. */
  driveType?: string | null;
  enabled: boolean;
  lastSyncedAt: string | null;
  /** In the index and findable now. */
  indexedObjects: number;
  /** Read from the tool, not yet indexed. */
  queuedObjects: number;
  syncStatus: string;
}

/** One choice in the picker: a project or space, or a library of the chosen site. */
export interface SourceOption {
  key: string;
  label: string;
  hint: string;
}

/** The "Index a source" picker while it is open. */
export interface Picker {
  provider: WatchProvider;
  /** null until the list answers; SharePoint never loads one (its site picker asks for its own). */
  options: SourceOption[] | null;
  /** Why the list could not be read; the key is then typed instead. */
  optionsError: string | null;
  choice: string;
  typedKey: string;
}

export interface SourcesState {
  /**
   * As the page read them on the server, then as last read again. null
   * only where the server could not read them, until a read answers:
   * "Nothing indexed yet." must not show before then.
   */
  sources: Source[] | null;
  /** The kinds the list is narrowed to; none means every kind. */
  filter: readonly SourceKind[];
  picker: Picker | null;
  /** The source whose Remove is waiting for its confirmation, by row id. */
  removing: string | null;
  busy: boolean;
  notice: string | null;
}

export type SourcesAction =
  | { type: 'loaded'; sources: Source[] }
  /** A load failed: what is on screen stays, and an empty first load reads as no sources. */
  | { type: 'loadFailed' }
  | { type: 'filterToggled'; kind: SourceKind }
  | { type: 'filterCleared' }
  | { type: 'pickerOpened'; provider: WatchProvider }
  | { type: 'pickerClosed' }
  | { type: 'optionsLoaded'; options: SourceOption[] }
  | { type: 'optionsFailed'; error: string }
  | { type: 'choiceChanged'; choice: string }
  | { type: 'typedKeyChanged'; value: string }
  /** A change went out. */
  | { type: 'sent' }
  | { type: 'added'; kind: SourceKind; created: boolean }
  | { type: 'stopped' }
  | { type: 'resumed' }
  | { type: 'rebuilt'; kind: SourceKind; purged: number; discarded: number }
  /** Remove was pressed on a row: nothing goes until it is confirmed. */
  | { type: 'removeAsked'; id: string }
  | { type: 'removeCancelled' }
  | { type: 'removed'; kind: SourceKind }
  /** A change was refused; the list stays as it was. */
  | { type: 'failed'; error: string };

/** The page as it arrives: the sources the server read, nothing narrowed, open or in flight. */
export function initSources(sources: Source[] | null): SourcesState {
  return { sources, filter: [], picker: null, removing: null, busy: false, notice: null };
}

/** What a kind's sources and their items are called. */
const WORDS: Record<SourceKind, { tool: string; one: string; many: string; items: string }> = {
  jira: { tool: 'Jira', one: 'project', many: 'projects', items: 'issues' },
  confluence: { tool: 'Confluence', one: 'space', many: 'spaces', items: 'pages' },
  sharepoint: { tool: 'SharePoint', one: 'library', many: 'libraries', items: 'files' },
  // A person has one, and it has no name of its own.
  onedrive: { tool: 'OneDrive', one: 'OneDrive', many: 'OneDrives', items: 'files' },
};

export function sourceWords(kind: SourceKind): (typeof WORDS)[SourceKind] {
  return WORDS[kind];
}

/** The kind a source is on the page: a drive Graph calls personal or business is a OneDrive. */
export function kindOfSource(source: Pick<Source, 'provider' | 'driveType'>): SourceKind {
  const onedrive = source.driveType === 'personal' || source.driveType === 'business';
  return source.provider === 'sharepoint' && onedrive ? 'onedrive' : source.provider;
}

/** What the button that adds one says: "Jira project", "SharePoint library", "OneDrive". */
export function addLabel(source: IndexableSource): string {
  return source.kind === 'onedrive' ? source.title : `${source.title} ${WORDS[source.kind].one}`;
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
        filter: state.filter.includes(action.kind)
          ? state.filter.filter((kind) => kind !== action.kind)
          : [...state.filter, action.kind],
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
          : action.kind === 'onedrive'
            ? 'Your OneDrive was already being indexed.'
            : `That ${WORDS[action.kind].one} was already being indexed.`,
      };
    case 'stopped':
      // Only the reading stops: without saying so, stopping looks like a delete.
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
          `. Re-reading ${action.kind === 'onedrive' ? 'your OneDrive' : `this ${WORDS[action.kind].one}`} from scratch; nothing was changed in ${WORDS[action.kind].tool}.`,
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
        notice: `Removed from your knowledge. Nothing changed in ${WORDS[action.kind].tool}.`,
      };
    case 'failed':
      // A refused removal closes its question: the answer is the notice.
      return { ...state, busy: false, removing: null, notice: action.error };
  }
}

/** Whether the picker's "Start indexing" can be pressed: something chosen, or a key typed. */
export function canAdd(state: SourcesState): boolean {
  const picker = state.picker;
  if (!picker || state.busy) return false;
  return (picker.optionsError !== null ? picker.typedKey.trim() : picker.choice) !== '';
}

/** The key "Start indexing" sends. */
export function keyToAdd(picker: Picker): string {
  return picker.optionsError !== null ? picker.typedKey.trim() : picker.choice;
}

export type SourceStatus = 'up-to-date' | 'indexing' | 'failing' | 'stopped';

/**
 * Stopped by the person comes first: a source they stopped is not failing,
 * whatever its last pass said. A failing source says so even with work
 * queued, since that is what wants doing. One never read yet, or with
 * items still to index, is indexing.
 */
export function statusOf(source: Source): SourceStatus {
  if (!source.enabled) return 'stopped';
  if (source.syncStatus === 'error') return 'failing';
  if (source.lastSyncedAt === null || source.queuedObjects > 0) return 'indexing';
  return 'up-to-date';
}

/**
 * Whether the list is read again on a timer: only while something on it is
 * still moving. That is a list the server could not read, a source never
 * read yet or in the middle of a pass, and one with items waiting to be
 * indexed (a stopped source's queue still drains). A list at rest is left
 * alone until the person changes it or comes back to the page.
 */
export function keepsReading(state: SourcesState): boolean {
  if (state.sources === null) return true;
  return state.sources.some(
    (source) =>
      source.queuedObjects > 0 ||
      (source.enabled && (source.lastSyncedAt === null || source.syncStatus === 'syncing'))
  );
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

/** How long ago, in words: "just now", "4 minutes ago", "3 days ago". */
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
  /** Unique on the page: a key is only unique within its kind. */
  id: string;
  provider: WatchProvider;
  kind: SourceKind;
  scopeKey: string;
  name: string;
  /** "Jira project ENG": the kind in words, and the key where it is one a person knows. */
  kindLabel: string;
  status: SourceStatus;
  statusLabel: string;
  tone: 'green' | 'blue' | 'amber' | 'neutral';
  /** "1,342 issues", or "310 of 5,800 issues" while more are being indexed. */
  searchable: string;
  /** When it was last checked, or why it stopped. */
  detail: string;
  canStop: boolean;
  canResume: boolean;
  /** Read it through this person's own connection instead (not SharePoint, which always is). */
}

/**
 * A Jira project's key is how people name it; a Confluence space's id and a
 * SharePoint library's drive id are not, so those go unsaid.
 */
function kindLabelOf(source: Source): string {
  const kind = kindOfSource(source);
  if (kind === 'onedrive') return 'Your files';
  const words = WORDS[kind];
  const key = source.provider === 'jira' && source.scopeLabel ? ` ${source.scopeKey}` : '';
  return `${words.tool} ${words.one}${key}`;
}

/**
 * "Of" counts the work that exists (indexed and queued), not what the sweep
 * has read: that counter re-counts every item its overlap window re-reads,
 * so a finished source would look stuck short of it for good.
 */
function searchableOf(source: Source): string {
  const items = WORDS[kindOfSource(source)].items;
  return source.queuedObjects > 0
    ? `${count(source.indexedObjects)} of ${count(source.indexedObjects + source.queuedObjects)} ${items}`
    : `${count(source.indexedObjects)} ${items}`;
}

function detailOf(source: Source, status: SourceStatus, now: number): string {
  // In Renkei's words, never the vendor's error: the connection that failed
  // may be somebody else's, and who else has a source is not shown.
  if (status === 'failing') {
    const tool = kindOfSource(source) === 'onedrive' ? 'Microsoft' : WORDS[source.provider].tool;
    return `Renkei could not read it. Check ${tool} is still connected on Connectors; it is tried again every few minutes.`;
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
    kind: kindOfSource(source),
    scopeKey: source.scopeKey,
    name: source.scopeLabel || source.scopeKey,
    kindLabel: kindLabelOf(source),
    status,
    statusLabel: STATUS[status].label,
    tone: STATUS[status].tone,
    searchable: searchableOf(source),
    detail: detailOf(source, status, now),
    canStop: status !== 'stopped',
    canResume: status === 'stopped',
  };
}

const ORDER: readonly SourceKind[] = ['jira', 'confluence', 'sharepoint', 'onedrive'];

/** The rows on the page: the kinds the filter keeps, Jira first, each kind by name. */
export function sourceRows(state: SourcesState, now: number): SourceRow[] {
  const kept = (state.sources ?? []).filter(
    (source) => state.filter.length === 0 || state.filter.includes(kindOfSource(source))
  );
  return kept
    .map((source) => rowOf(source, now))
    .sort(
      (a, b) =>
        ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    );
}

/**
 * The source the confirmation is asking about, or null: its row, and the
 * tool nothing changes in. A source that has left the list meanwhile is
 * not asked about.
 */
export function removalOf(
  state: SourcesState,
  now: number
): { row: SourceRow; tool: string } | null {
  if (state.removing === null) return null;
  const row = (state.sources ?? [])
    .map((source) => rowOf(source, now))
    .find((each) => each.id === state.removing);
  return row ? { row, tool: WORDS[row.kind].tool } : null;
}

/** The four figures above the list, over every source whatever the filter. */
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

/** The filter's pills: each kind the person has a source of, with how many. */
export function filterOptions(
  state: SourcesState
): { kind: SourceKind; label: string; count: number; on: boolean }[] {
  const sources = state.sources ?? [];
  return ORDER.map((kind) => ({
    kind,
    label: WORDS[kind].tool,
    count: sources.filter((source) => kindOfSource(source) === kind).length,
    on: state.filter.includes(kind),
  })).filter((option) => option.count > 0);
}

/**
 * The kinds the "Index a" buttons offer now: everything the person's
 * connections allow, less the OneDrive they already have (there is one).
 */
export function addableNow(addable: IndexableSource[], state: SourcesState): IndexableSource[] {
  const hasOneDrive = (state.sources ?? []).some((source) => kindOfSource(source) === 'onedrive');
  return addable.filter((source) => source.kind !== 'onedrive' || !hasOneDrive);
}
