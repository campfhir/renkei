import {
  ago,
  canAdd,
  filterOptions,
  indexableSources,
  addLabel,
  addableNow,
  initSources,
  keepsReading,
  keyToAdd,
  removalOf,
  sourceRows,
  sourceTotals,
  sourcesReducer,
  type Source,
  type SourcesAction,
  type SourcesState,
} from './sources.model';

const titles = (connections: Parameters<typeof indexableSources>[0]) =>
  indexableSources(connections).map((source) => source.title);

describe('the sources a person can add to knowledge', () => {
  it('offers nothing to someone with no connection', () => {
    expect(titles({ jira: false, confluence: false })).toEqual([]);
  });

  it('offers each connected source, Jira first', () => {
    expect(
      titles({ jira: true, confluence: true, microsoft: { scopes: ['Sites.Read.All'] } })
    ).toEqual(['Jira', 'Confluence', 'SharePoint']);
    expect(
      titles({ jira: true, confluence: false, microsoft: { scopes: ['Files.Read.All'] } })
    ).toEqual(['Jira', 'OneDrive']);
    expect(titles({ jira: false, confluence: true })).toEqual(['Confluence']);
  });

  it('offers SharePoint only with Sites.Read.All granted, or on an old grant', () => {
    expect(
      titles({ jira: false, confluence: false, microsoft: { scopes: ['Chat.Read'] } })
    ).toEqual([]);
    expect(titles({ jira: false, confluence: false, microsoft: { scopes: null } })).toEqual([
      'SharePoint',
      'OneDrive',
    ]);
  });

  it('offers OneDrive on any Files scope, with nothing of SharePoint’s', () => {
    const offered = (scopes: string[]) =>
      titles({ jira: false, confluence: false, microsoft: { scopes } });
    expect(offered(['Files.Read'])).toEqual(['OneDrive']);
    expect(offered(['Files.Read', 'Files.ReadWrite'])).toEqual(['OneDrive']);
    expect(offered(['Sites.Read.All', 'Files.Read.All'])).toEqual(['SharePoint', 'OneDrive']);
    expect(offered(['Sites.Read.All'])).toEqual(['SharePoint']);
  });

  it('the button names a project, a space or a library, and OneDrive by itself', () => {
    const labels = indexableSources({
      jira: true,
      confluence: true,
      microsoft: { scopes: ['Sites.Read.All', 'Files.Read'] },
    }).map(addLabel);
    expect(labels).toEqual(['Jira project', 'Confluence space', 'SharePoint library', 'OneDrive']);
  });
});

const NOW = Date.parse('2026-12-05T12:00:00Z');
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function source(over: Partial<Source> = {}): Source {
  return {
    provider: 'jira',
    scopeKey: 'ENG',
    scopeLabel: 'Engineering',
    enabled: true,
    lastSyncedAt: minutesAgo(4),
    indexedObjects: 1342,
    queuedObjects: 0,
    syncStatus: 'idle',
    ...over,
  };
}

const fold = (actions: SourcesAction[], from: SourcesState = initSources(null)) =>
  actions.reduce(sourcesReducer, from);
const loaded = (...sources: Source[]) => fold([{ type: 'loaded', sources }]);
const only = (over: Partial<Source> = {}) => sourceRows(loaded(source(over)), NOW)[0];

describe('what a source says of itself', () => {
  it('an indexed source is up to date, with its items and when it was checked', () => {
    expect(only()).toMatchObject({
      name: 'Engineering',
      kindLabel: 'Jira project ENG',
      statusLabel: 'Up to date',
      tone: 'green',
      searchable: '1,342 issues',
      detail: 'Checked 4 minutes ago',
    });
  });

  it('one with items still to index is indexing, and counts them against the whole', () => {
    expect(only({ indexedObjects: 310, queuedObjects: 5490 })).toMatchObject({
      statusLabel: 'Indexing',
      tone: 'blue',
      searchable: '310 of 5,800 issues',
    });
  });

  it('one never read yet is indexing, and says when the first pass comes', () => {
    expect(only({ lastSyncedAt: null, indexedObjects: 0 })).toMatchObject({
      statusLabel: 'Indexing',
      searchable: '0 issues',
      detail: 'The first pass runs within a few minutes',
    });
  });

  it('a failing source has stopped updating and says what to check, in Renkei’s words', () => {
    expect(only({ syncStatus: 'error' })).toMatchObject({
      statusLabel: 'Stopped updating',
      tone: 'amber',
      detail:
        'Renkei could not read it. Check Jira is still connected on Connectors; it is tried again every few minutes.',
    });
  });

  it('a source the person stopped is stopped, not failing, whatever its last pass said', () => {
    expect(only({ enabled: false, syncStatus: 'error' })).toMatchObject({
      statusLabel: 'Stopped',
      tone: 'neutral',
      detail: 'Last checked 4 minutes ago',
    });
  });

  it('names a Confluence space and a SharePoint library without their ids', () => {
    expect(
      only({ provider: 'confluence', scopeKey: '98311', scopeLabel: 'Handbook' })
    ).toMatchObject({
      kindLabel: 'Confluence space',
      searchable: '1,342 pages',
    });
    expect(
      only({ provider: 'sharepoint', scopeKey: 'b!x', scopeLabel: 'Ops / Policies' })
    ).toMatchObject({ kindLabel: 'SharePoint library', searchable: '1,342 files' });
  });

  it('a source with no name goes by its key, said once', () => {
    expect(only({ scopeLabel: null })).toMatchObject({ name: 'ENG', kindLabel: 'Jira project' });
  });

  it('says how long ago in whole minutes, hours and days', () => {
    expect(ago(minutesAgo(0), NOW)).toBe('just now');
    expect(ago(minutesAgo(1), NOW)).toBe('1 minute ago');
    expect(ago(minutesAgo(60), NOW)).toBe('1 hour ago');
    expect(ago(minutesAgo(60 * 24 * 3), NOW)).toBe('3 days ago');
  });
});

describe('what a row offers', () => {
  it('a source being read can be stopped; a stopped one can be resumed', () => {
    expect(only()).toMatchObject({ canStop: true, canResume: false });
    expect(only({ enabled: false })).toMatchObject({ canStop: false, canResume: true });
  });
});

describe('the list', () => {
  const state = loaded(
    source({ provider: 'sharepoint', scopeKey: 'd1', scopeLabel: 'Policies' }),
    source({ scopeKey: 'OPS', scopeLabel: 'Operations', indexedObjects: 310, queuedObjects: 5490 }),
    source({ provider: 'confluence', scopeKey: '7', scopeLabel: 'Handbook', indexedObjects: 412 }),
    source({ scopeKey: 'SUP', scopeLabel: 'Support', syncStatus: 'error', indexedObjects: 310 }),
    source()
  );

  it('shows Jira first, then Confluence, then SharePoint, each by name', () => {
    expect(sourceRows(state, NOW).map((row) => row.name)).toEqual([
      'Engineering',
      'Operations',
      'Support',
      'Handbook',
      'Policies',
    ]);
  });

  it('counts sources being kept up to date, what is searchable, what is left, and what needs attention', () => {
    expect(sourceTotals(state)).toEqual({
      upToDate: 4,
      searchable: 1342 + 310 + 412 + 310 + 1342,
      indexing: 5490,
      needsAttention: 1,
    });
  });

  it('a stopped source is neither kept up to date nor in need of attention', () => {
    expect(sourceTotals(loaded(source({ enabled: false, syncStatus: 'error' })))).toMatchObject({
      upToDate: 0,
      needsAttention: 0,
    });
  });

  it('offers a filter for each kind the person has, with how many', () => {
    expect(filterOptions(state).map((option) => [option.label, option.count, option.on])).toEqual([
      ['Jira', 3, false],
      ['Confluence', 1, false],
      ['SharePoint', 1, false],
    ]);
    expect(filterOptions(loaded(source())).map((option) => option.label)).toEqual(['Jira']);
  });

  it('narrows to the kinds pressed, and the figures above stay whole', () => {
    const narrowed = fold([{ type: 'filterToggled', kind: 'confluence' }], state);
    expect(sourceRows(narrowed, NOW).map((row) => row.name)).toEqual(['Handbook']);
    expect(sourceTotals(narrowed).upToDate).toBe(4);
    const two = fold([{ type: 'filterToggled', kind: 'sharepoint' }], narrowed);
    expect(sourceRows(two, NOW)).toHaveLength(2);
    expect(
      sourceRows(fold([{ type: 'filterToggled', kind: 'confluence' }], two), NOW)
    ).toHaveLength(1);
    expect(sourceRows(fold([{ type: 'filterCleared' }], two), NOW)).toHaveLength(5);
  });

  it('a failed first load reads as no sources; a later one keeps what is on screen', () => {
    expect(fold([{ type: 'loadFailed' }]).sources).toEqual([]);
    expect(fold([{ type: 'loadFailed' }], state).sources).toHaveLength(5);
  });
});

describe('a OneDrive', () => {
  const onedrive = (over: Partial<Source> = {}) =>
    source({
      provider: 'sharepoint',
      scopeKey: 'b!drive-ada',
      scopeLabel: 'OneDrive',
      driveType: 'business',
      ...over,
    });
  const library = source({
    provider: 'sharepoint',
    scopeKey: 'b!drive-plans',
    scopeLabel: 'Engineering / Plans',
  });

  it('is a kind of its own, though it is watched the way a library is', () => {
    expect(sourceRows(loaded(onedrive()), NOW)[0]).toMatchObject({
      provider: 'sharepoint',
      kind: 'onedrive',
      name: 'OneDrive',
      kindLabel: 'Your files',
      searchable: '1,342 files',
    });
    expect(sourceRows(loaded(onedrive({ driveType: 'personal' })), NOW)[0]?.kind).toBe('onedrive');
  });

  it('a drive that says nothing of its kind, or says library, is a SharePoint library', () => {
    expect(sourceRows(loaded(library), NOW)[0]).toMatchObject({
      kind: 'sharepoint',
      kindLabel: 'SharePoint library',
    });
    expect(sourceRows(loaded({ ...library, driveType: 'documentLibrary' }), NOW)[0]?.kind).toBe(
      'sharepoint'
    );
  });

  it('comes after the libraries and has a filter of its own', () => {
    const state = loaded(onedrive(), library, source());
    expect(sourceRows(state, NOW).map((row) => row.kind)).toEqual([
      'jira',
      'sharepoint',
      'onedrive',
    ]);
    expect(filterOptions(state).map((option) => [option.label, option.count])).toEqual([
      ['Jira', 1],
      ['SharePoint', 1],
      ['OneDrive', 1],
    ]);
    const narrowed = fold([{ type: 'filterToggled', kind: 'onedrive' }], state);
    expect(sourceRows(narrowed, NOW).map((row) => row.name)).toEqual(['OneDrive']);
  });

  it('is offered until the person has it: there is only one', () => {
    const addable = indexableSources({
      jira: true,
      confluence: false,
      microsoft: { scopes: ['Sites.Read.All', 'Files.Read'] },
    });
    const kinds = (state: SourcesState) => addableNow(addable, state).map((each) => each.kind);
    expect(kinds(loaded(library))).toEqual(['jira', 'sharepoint', 'onedrive']);
    expect(kinds(loaded(library, onedrive()))).toEqual(['jira', 'sharepoint']);
  });

  it('says what happened in its own words', () => {
    expect(fold([{ type: 'added', kind: 'onedrive', created: false }]).notice).toBe(
      'Your OneDrive was already being indexed.'
    );
    expect(fold([{ type: 'rebuilt', kind: 'onedrive', purged: 4, discarded: 0 }]).notice).toBe(
      'Cleared 4 indexed item(s). Re-reading your OneDrive from scratch; nothing was changed in OneDrive.'
    );
    expect(fold([{ type: 'removed', kind: 'onedrive' }]).notice).toBe(
      'Removed from your knowledge. Nothing changed in OneDrive.'
    );
    expect(
      removalOf(
        fold([{ type: 'removeAsked', id: 'sharepoint:b!drive-ada' }], loaded(onedrive())),
        NOW
      )?.tool
    ).toBe('OneDrive');
  });

  it('a failing one points at the Microsoft connection', () => {
    expect(sourceRows(loaded(onedrive({ syncStatus: 'error' })), NOW)[0]?.detail).toMatch(
      /^Renkei could not read it\. Check Microsoft is still connected on Connectors/
    );
  });
});

describe('the list as the page arrives', () => {
  it('shows the sources the server read, with nothing narrowed, open or in flight', () => {
    const state = initSources([source(), source({ provider: 'confluence', scopeKey: '98311' })]);
    expect(sourceRows(state, NOW).map((row) => row.id)).toEqual(['jira:ENG', 'confluence:98311']);
    expect(sourceTotals(state)).toMatchObject({ upToDate: 2, searchable: 2684 });
    expect(state).toMatchObject({ filter: [], picker: null, removing: null, busy: false });
    expect(state.notice).toBeNull();
  });

  it('someone with no sources is told so at once', () => {
    expect(initSources([]).sources).toEqual([]);
  });
});

describe('reading the list again', () => {
  const reads = (...sources: Source[]) => keepsReading(initSources(sources));

  it('a list at rest is not read again: nothing indexed, or every source up to date', () => {
    expect(reads()).toBe(false);
    expect(reads(source(), source({ scopeKey: 'OPS' }))).toBe(false);
  });

  it('is read while a source has items waiting to be indexed', () => {
    expect(reads(source(), source({ scopeKey: 'OPS', queuedObjects: 12 }))).toBe(true);
  });

  it('is read while a source is in the middle of a pass, or has never been read', () => {
    expect(reads(source({ syncStatus: 'syncing' }))).toBe(true);
    expect(reads(source({ lastSyncedAt: null }))).toBe(true);
  });

  it('a failing source is not watched: it says what to check', () => {
    expect(reads(source({ syncStatus: 'error' }))).toBe(false);
  });

  it('a stopped source is left alone, unless its queue is still draining', () => {
    expect(reads(source({ enabled: false, lastSyncedAt: null }))).toBe(false);
    expect(reads(source({ enabled: false, syncStatus: 'syncing' }))).toBe(false);
    expect(reads(source({ enabled: false, queuedObjects: 3 }))).toBe(true);
  });

  it('stops once the last source has settled', () => {
    const busy = initSources([source({ queuedObjects: 3 })]);
    expect(keepsReading(busy)).toBe(true);
    expect(keepsReading(fold([{ type: 'loaded', sources: [source()] }], busy))).toBe(false);
  });

  it('a list the server could not read is read until it answers, or fails', () => {
    expect(keepsReading(initSources(null))).toBe(true);
    expect(keepsReading(fold([{ type: 'loadFailed' }]))).toBe(false);
  });
});

describe('indexing a source', () => {
  const open = fold([{ type: 'pickerOpened', provider: 'jira' }]);

  it('Start indexing waits for a choice', () => {
    expect(canAdd(open)).toBe(false);
    const listed = fold(
      [{ type: 'optionsLoaded', options: [{ key: 'ENG', label: 'Engineering', hint: 'ENG' }] }],
      open
    );
    expect(canAdd(listed)).toBe(false);
    const chosen = fold([{ type: 'choiceChanged', choice: 'ENG' }], listed);
    expect(canAdd(chosen)).toBe(true);
    expect(keyToAdd(chosen.picker!)).toBe('ENG');
  });

  it('where the list cannot be read, a typed key is sent instead, trimmed', () => {
    const refused = fold([{ type: 'optionsFailed', error: 'Could not list projects.' }], open);
    expect(refused.picker?.optionsError).toBe('Could not list projects.');
    expect(canAdd(fold([{ type: 'typedKeyChanged', value: '  ' }], refused))).toBe(false);
    const typed = fold([{ type: 'typedKeyChanged', value: ' OPS ' }], refused);
    expect(canAdd(typed)).toBe(true);
    expect(keyToAdd(typed.picker!)).toBe('OPS');
  });

  it('nothing can be started while a change is in flight', () => {
    const chosen = fold([{ type: 'choiceChanged', choice: 'ENG' }, { type: 'sent' }], open);
    expect(canAdd(chosen)).toBe(false);
  });

  it('a started source closes the picker and says the first pass is coming', () => {
    const added = fold([{ type: 'sent' }, { type: 'added', kind: 'jira', created: true }], open);
    expect(added).toMatchObject({ picker: null, busy: false });
    expect(added.notice).toMatch(/Indexing started/);
  });

  it('one already indexed says so', () => {
    const added = fold([{ type: 'added', kind: 'confluence', created: false }], open);
    expect(added.notice).toBe('That space was already being indexed.');
  });

  it('a refused start keeps the picker open and shows why', () => {
    const failed = fold(
      [{ type: 'sent' }, { type: 'failed', error: 'Jira refused that project (403).' }],
      open
    );
    expect(failed.picker).not.toBeNull();
    expect(failed).toMatchObject({ busy: false, notice: 'Jira refused that project (403).' });
  });
});

describe('what a change says when it is done', () => {
  it('stopping says what was indexed stays searchable', () => {
    expect(fold([{ type: 'sent' }, { type: 'stopped' }]).notice).toMatch(/stays searchable/);
  });

  it('a rebuild says what was cleared, and that the tool was not touched', () => {
    expect(fold([{ type: 'rebuilt', kind: 'jira', purged: 1342, discarded: 0 }]).notice).toBe(
      'Cleared 1,342 indexed item(s). Re-reading this project from scratch; nothing was changed in Jira.'
    );
    expect(fold([{ type: 'rebuilt', kind: 'sharepoint', purged: 2, discarded: 3 }]).notice).toMatch(
      /discarded 3 queued update\(s\).*this library.*in SharePoint/
    );
  });

  it('sending a change clears the last notice', () => {
    expect(fold([{ type: 'stopped' }, { type: 'sent' }])).toMatchObject({
      busy: true,
      notice: null,
    });
  });
});

describe('removing a source', () => {
  const state = loaded(source(), source({ scopeKey: 'OPS', scopeLabel: 'Operations' }));

  it('Remove asks first, naming the source and the tool nothing changes in', () => {
    expect(removalOf(state, NOW)).toBeNull();
    const asked = fold([{ type: 'removeAsked', id: 'jira:OPS' }], state);
    expect(removalOf(asked, NOW)).toMatchObject({ row: { name: 'Operations' }, tool: 'Jira' });
    expect(asked.sources).toHaveLength(2);
  });

  it('Cancel leaves everything as it was', () => {
    const cancelled = fold(
      [{ type: 'removeAsked', id: 'jira:OPS' }, { type: 'removeCancelled' }],
      state
    );
    expect(removalOf(cancelled, NOW)).toBeNull();
    expect(cancelled.notice).toBeNull();
  });

  it('a removed source closes the question and says the tool was not touched', () => {
    const removed = fold(
      [
        { type: 'removeAsked', id: 'jira:OPS' },
        { type: 'sent' },
        { type: 'removed', kind: 'jira' },
      ],
      state
    );
    expect(removed).toMatchObject({
      removing: null,
      busy: false,
      notice: 'Removed from your knowledge. Nothing changed in Jira.',
    });
  });

  it('a refused removal closes the question and shows why; the source stays', () => {
    const failed = fold(
      [
        { type: 'removeAsked', id: 'jira:OPS' },
        { type: 'sent' },
        { type: 'failed', error: 'Could not remove it.' },
      ],
      state
    );
    expect(failed).toMatchObject({ removing: null, notice: 'Could not remove it.' });
    expect(sourceRows(failed, NOW)).toHaveLength(2);
  });

  it('a source that left the list meanwhile is not asked about', () => {
    const gone = fold(
      [
        { type: 'removeAsked', id: 'jira:OPS' },
        { type: 'loaded', sources: [source()] },
      ],
      state
    );
    expect(removalOf(gone, NOW)).toBeNull();
  });
});
