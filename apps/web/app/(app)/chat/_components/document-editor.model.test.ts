import type { DocumentOutline, OutlinePart } from '@renkei/document-edit/pure';
import {
  FILE_THREAD,
  columnWidths,
  canRedo,
  canUndo,
  undoRequest,
  threadName,
  NOTES_FIELD,
  askPrompt,
  canComment,
  commentRequest,
  commentsOn,
  openComments,
  canMove,
  canRemove,
  canRestore,
  cellText,
  canRestoreOriginal,
  unsavedBack,
  canSaveBack,
  chartPlaces,
  conflictText,
  saveBackLabel,
  chartSpecOf,
  editable,
  editorReducer,
  fieldText,
  initEditor,
  isResult,
  listNumber,
  nextRequest,
  openPart,
  saving,
  shownIndent,
  shownLayout,
  shownOutline,
  shownParts,
  statusLine,
  supports,
  versionAuthor,
  type EditorAction,
  type CommentRow,
  type EditorState,
  type VersionRow,
} from './document-editor.model';

const slide = (id: string, title: string, body = '', notes = ''): OutlinePart => ({
  id,
  label: title,
  layout: 'content',
  fields: [
    { id: 'f0', role: 'title', text: title },
    { id: 'f1', role: 'body', text: body },
  ],
  notes,
  grid: null,
  editable: true,
});

const deck = (...parts: OutlinePart[]): DocumentOutline => ({
  kind: 'slides',
  parts,
  layouts: [
    { id: 'content', name: 'Title and Content' },
    { id: 'section', name: 'Section Header' },
  ],
  supports: ['move', 'remove', 'duplicate', 'add', 'setText', 'setNotes', 'setLayout'],
});

const three = () => deck(slide('a', 'Intro'), slide('b', 'Body', 'One\nTwo'), slide('c', 'End'));

const fold = (state: EditorState, ...actions: EditorAction[]) =>
  actions.reduce(editorReducer, state);

const opened = (outline = three(), canEdit = true) =>
  fold(initEditor('deck.pptx'), {
    type: 'loaded',
    file: { version: 3, outline, filename: 'deck.pptx', canEdit },
  });

const titles = (state: EditorState) => shownParts(state).map((part) => part.label);

const versions: VersionRow[] = [
  {
    version: 3,
    summary: 'Moved slide 3 to 1',
    authorName: null,
    authorKind: 'person',
    sizeBytes: 10,
    createdAt: '2026-01-03T00:00:00Z',
    current: true,
  },
  {
    version: 2,
    summary: 'Edited slide 2',
    authorName: null,
    authorKind: 'model',
    sizeBytes: 10,
    createdAt: '2026-01-02T00:00:00Z',
    current: false,
  },
  {
    version: 1,
    summary: 'Original',
    authorName: 'Ada Lovelace',
    authorKind: 'model',
    sizeBytes: 10,
    createdAt: '2026-01-01T00:00:00Z',
    current: false,
  },
];

describe('opening a file', () => {
  it('says it is opening until the outline answers, then which version it is', () => {
    expect(statusLine(initEditor('deck.pptx'))).toBe('Opening…');
    expect(statusLine(opened())).toBe('Version 3');
    expect(titles(opened())).toEqual(['Intro', 'Body', 'End']);
  });

  it('a file that will not open says why and offers nothing to change', () => {
    const failed = fold(initEditor('deck.pptx'), { type: 'loadFailed', error: 'Not a deck.' });
    expect(failed.status).toBe('failed');
    expect(failed.error).toBe('Not a deck.');
    expect(editable(failed)).toBe(false);
  });

  it('someone the file is shared with reads it and changes nothing', () => {
    const shared = opened(three(), false);
    expect(editable(shared)).toBe(false);
    expect(supports(shared, 'move')).toBe(false);
    const after = fold(
      shared,
      { type: 'typed', part: 'a', field: 'f0', text: 'Mine now' },
      { type: 'committed', part: 'a', field: 'f0' },
      { type: 'removed', part: 'a' },
      { type: 'moved', part: 'a', by: 1 }
    );
    expect(nextRequest(after)).toBeNull();
    expect(fieldText(after, 'a', 'f0')).toBe('Intro');
  });
});

describe('changing text', () => {
  it('what is typed shows at once and is sent when the field is left', () => {
    const typed = fold(opened(), { type: 'typed', part: 'b', field: 'f0', text: 'Middle' });
    expect(fieldText(typed, 'b', 'f0')).toBe('Middle');
    expect(nextRequest(typed)).toBeNull();
    const left = fold(typed, { type: 'committed', part: 'b', field: 'f0' });
    expect(nextRequest(left)).toEqual({
      baseVersion: 3,
      ops: [{ op: 'setText', part: 'b', field: 'f0', text: 'Middle' }],
    });
    expect(statusLine(left)).toBe('Saving…');
  });

  it('a field left as it was sends nothing', () => {
    const state = fold(
      opened(),
      { type: 'typed', part: 'b', field: 'f0', text: 'Bodx' },
      { type: 'typed', part: 'b', field: 'f0', text: 'Body' },
      { type: 'committed', part: 'b', field: 'f0' },
      { type: 'committed', part: 'c', field: 'f0' }
    );
    expect(nextRequest(state)).toBeNull();
    expect(saving(state)).toBe(false);
  });

  it('speaker notes are their own change', () => {
    const state = fold(
      opened(),
      { type: 'typed', part: 'a', field: NOTES_FIELD, text: 'Welcome everyone.' },
      { type: 'committed', part: 'a', field: NOTES_FIELD }
    );
    expect(nextRequest(state)?.ops).toEqual([
      { op: 'setNotes', part: 'a', text: 'Welcome everyone.' },
    ]);
  });

  it('the words typed stay on screen while the change is out, and after it lands', () => {
    const out = fold(
      opened(),
      { type: 'typed', part: 'b', field: 'f0', text: 'Middle' },
      { type: 'committed', part: 'b', field: 'f0' },
      { type: 'sent' }
    );
    expect(fieldText(out, 'b', 'f0')).toBe('Middle');
    const landed = fold(out, {
      type: 'saved',
      version: 4,
      outline: deck(slide('a', 'Intro'), slide('b', 'Middle', 'One\nTwo'), slide('c', 'End')),
    });
    expect(fieldText(landed, 'b', 'f0')).toBe('Middle');
    expect(landed.drafts).toEqual({});
    expect(statusLine(landed)).toBe('Version 4');
  });
});

describe('one request at a time', () => {
  it('changes made while one is out wait, then go together against the new version', () => {
    const out = fold(opened(), { type: 'duplicated', part: 'a' }, { type: 'sent' });
    expect(out.sending).toEqual([{ op: 'duplicate', part: 'a' }]);
    const more = fold(
      out,
      { type: 'removed', part: 'c' },
      { type: 'typed', part: 'b', field: 'f1', text: 'One' },
      { type: 'committed', part: 'b', field: 'f1' }
    );
    expect(nextRequest(more)).toBeNull();
    const landed = fold(more, {
      type: 'saved',
      version: 4,
      outline: deck(
        slide('a', 'Intro'),
        slide('a2', 'Intro'),
        slide('b', 'Body', 'One\nTwo'),
        slide('c', 'End')
      ),
    });
    expect(nextRequest(landed)).toEqual({
      baseVersion: 4,
      ops: [
        { op: 'remove', part: 'c' },
        { op: 'setText', part: 'b', field: 'f1', text: 'One' },
      ],
    });
    // What was typed since is not lost to the answer.
    expect(fieldText(landed, 'b', 'f1')).toBe('One');
  });

  it('a refused change puts the screen back to the file and says why', () => {
    const refused = fold(
      opened(),
      { type: 'typed', part: 'b', field: 'f0', text: 'Middle' },
      { type: 'committed', part: 'b', field: 'f0' },
      { type: 'sent' },
      { type: 'removed', part: 'c' },
      { type: 'saveFailed', error: 'The file could not be saved.', stale: false }
    );
    expect(refused.notice).toBe('The file could not be saved.');
    expect(fieldText(refused, 'b', 'f0')).toBe('Body');
    expect(titles(refused)).toEqual(['Intro', 'Body', 'End']);
    expect(nextRequest(refused)).toBeNull();
    expect(editable(refused)).toBe(true);
    expect(fold(refused, { type: 'noticeDismissed' }).notice).toBeNull();
  });

  it('a file that changed elsewhere takes no more changes until it is read again', () => {
    const stale = fold(
      opened(),
      { type: 'removed', part: 'c' },
      { type: 'sent' },
      { type: 'saveFailed', error: 'The file has changed since you opened it.', stale: true }
    );
    expect(editable(stale)).toBe(false);
    expect(nextRequest(fold(stale, { type: 'removed', part: 'a' }))).toBeNull();
    const reread = fold(stale, {
      type: 'loaded',
      file: { version: 5, outline: three(), filename: 'deck.pptx', canEdit: true },
    });
    expect(editable(reread)).toBe(true);
    expect(reread.notice).toBeNull();
  });
});

describe('arranging parts', () => {
  it('a move shows at once and is sent as the place it lands', () => {
    const state = fold(opened(), { type: 'moved', part: 'c', by: -1 });
    expect(titles(state)).toEqual(['Intro', 'End', 'Body']);
    expect(nextRequest(state)?.ops).toEqual([{ op: 'move', part: 'c', to: 1 }]);
  });

  it('the first part does not move up, nor the last down', () => {
    const state = opened();
    expect(canMove(state, 'a', -1)).toBe(false);
    expect(canMove(state, 'a', 1)).toBe(true);
    expect(canMove(state, 'c', 1)).toBe(false);
    expect(nextRequest(fold(state, { type: 'moved', part: 'a', by: -1 }))).toBeNull();
  });

  it('a part dropped on another takes its place', () => {
    const state = fold(
      opened(),
      { type: 'dragStarted', part: 'a' },
      { type: 'draggedOver', part: 'c' },
      { type: 'dropped' }
    );
    expect(titles(state)).toEqual(['Body', 'End', 'Intro']);
    expect(nextRequest(state)?.ops).toEqual([{ op: 'move', part: 'a', to: 2 }]);
    expect(state.drag).toBeNull();
  });

  it('a drag let go over nothing, or over itself, changes nothing', () => {
    const nowhere = fold(opened(), { type: 'dragStarted', part: 'a' }, { type: 'dragEnded' });
    expect(nextRequest(nowhere)).toBeNull();
    const itself = fold(
      opened(),
      { type: 'dragStarted', part: 'a' },
      { type: 'draggedOver', part: 'a' },
      { type: 'dropped' }
    );
    expect(nextRequest(itself)).toBeNull();
  });

  it('two moves in a row each count from where the first left things', () => {
    const state = fold(
      opened(),
      { type: 'moved', part: 'c', by: -1 },
      { type: 'moved', part: 'c', by: -1 }
    );
    expect(titles(state)).toEqual(['End', 'Intro', 'Body']);
    expect(nextRequest(state)?.ops).toEqual([
      { op: 'move', part: 'c', to: 1 },
      { op: 'move', part: 'c', to: 0 },
    ]);
  });

  it('a removed part goes at once; the last part cannot be removed', () => {
    const state = fold(opened(), { type: 'removed', part: 'b' }, { type: 'removed', part: 'c' });
    expect(titles(state)).toEqual(['Intro']);
    expect(canRemove(state)).toBe(false);
    expect(nextRequest(fold(state, { type: 'removed', part: 'a' }))?.ops).toHaveLength(2);
  });

  it('adding, duplicating and a new layout are sent as asked', () => {
    const state = fold(
      opened(),
      { type: 'added', after: 'a' },
      { type: 'duplicated', part: 'b' },
      { type: 'layoutChosen', part: 'c', layout: 'section' },
      { type: 'layoutChosen', part: 'a', layout: 'content' }
    );
    expect(nextRequest(state)?.ops).toEqual([
      { op: 'add', after: 'a' },
      { op: 'duplicate', part: 'b' },
      { op: 'setLayout', part: 'c', layout: 'section' },
    ]);
  });

  it('a kind of file that does not take a change does not offer it', () => {
    const document: DocumentOutline = {
      ...three(),
      kind: 'document',
      supports: ['setText', 'move'],
    };
    const state = opened(document);
    expect(supports(state, 'duplicate')).toBe(false);
    expect(canRemove(state)).toBe(false);
    expect(nextRequest(fold(state, { type: 'duplicated', part: 'a' }))).toBeNull();
    expect(nextRequest(fold(state, { type: 'renamed', part: 'a', name: 'New' }))).toBeNull();
  });
});

describe('versions', () => {
  const listed = () => fold(opened(), { type: 'versionsLoaded', versions });

  it('an earlier version is looked at, not changed', () => {
    const viewing = fold(listed(), { type: 'versionChosen', version: 1 });
    expect(viewing.viewing).toBe(1);
    expect(statusLine(viewing)).toBe('Version 1');
    expect(editable(viewing)).toBe(false);
    expect(canRestore(viewing)).toBe(true);
    expect(nextRequest(fold(viewing, { type: 'removed', part: 'a' }))).toBeNull();
  });

  it('choosing the newest goes back to the file as it is', () => {
    const back = fold(
      listed(),
      { type: 'versionChosen', version: 1 },
      { type: 'versionChosen', version: 3 }
    );
    expect(back.viewing).toBeNull();
    expect(editable(back)).toBe(true);
    expect(canRestore(back)).toBe(false);
  });

  it('a restore is one press; a refusal says why and can be tried again', () => {
    const sent = fold(listed(), { type: 'versionChosen', version: 2 }, { type: 'restoreSent' });
    expect(canRestore(sent)).toBe(false);
    const refused = fold(sent, { type: 'restoreFailed', error: 'The file store refused.' });
    expect(refused.notice).toBe('The file store refused.');
    expect(canRestore(refused)).toBe(true);
  });

  it('only the owner restores', () => {
    const shared = fold(
      opened(three(), false),
      { type: 'versionsLoaded', versions },
      { type: 'versionChosen', version: 1 }
    );
    expect(canRestore(shared)).toBe(false);
    expect(fold(shared, { type: 'restoreSent' }).restoring).toBe(false);
  });

  it('a saved change makes the list out of date', () => {
    const saved = fold(
      listed(),
      { type: 'removed', part: 'c' },
      { type: 'sent' },
      {
        type: 'saved',
        version: 4,
        outline: deck(slide('a', 'Intro'), slide('b', 'Body')),
      }
    );
    expect(saved.versions).toBeNull();
  });

  it('names who made a version, and the assistant as acting for them', () => {
    expect(versions.map(versionAuthor)).toEqual([
      'You',
      'Assistant, for you',
      'Assistant, for Ada Lovelace',
    ]);
  });
});

describe('looking at an earlier version', () => {
  it('shows that version’s parts once they are read, and the file’s again on the way back', () => {
    const listed = fold(opened(), { type: 'versionsLoaded', versions });
    const chosen = fold(listed, { type: 'versionChosen', version: 1 });
    // Until it is read there is nothing of it to show.
    expect(shownOutline(chosen)).toBeNull();
    const old = deck(slide('a', 'Draft intro'));
    const read = fold(chosen, { type: 'versionOpened', version: 1, outline: old });
    expect(titles(read)).toEqual(['Draft intro']);
    expect(fieldText(read, 'a', 'f0')).toBe('Draft intro');
    const back = fold(read, { type: 'versionChosen', version: 3 });
    expect(titles(back)).toEqual(['Intro', 'Body', 'End']);
  });

  it('an answer for a version no longer asked for is dropped', () => {
    const listed = fold(opened(), { type: 'versionsLoaded', versions });
    const state = fold(
      listed,
      { type: 'versionChosen', version: 1 },
      { type: 'versionChosen', version: 2 },
      { type: 'versionOpened', version: 1, outline: deck(slide('a', 'Old')) }
    );
    expect(shownOutline(state)).toBeNull();
  });
});

describe('a file whose parts are named by their place', () => {
  const paragraph = (id: string, text: string): OutlinePart => ({
    id,
    label: text,
    layout: 'Normal',
    fields: [{ id: 't', role: 'paragraph', text }],
    notes: null,
    grid: null,
    editable: true,
  });
  const memo = (...parts: OutlinePart[]): DocumentOutline => ({
    kind: 'document',
    parts,
    layouts: [{ id: 'Normal', name: 'Normal' }],
    supports: ['move', 'remove', 'duplicate', 'add', 'setText', 'setLayout'],
  });

  it('what was typed and what waits follow a part to its new name when a change lands', () => {
    const start = opened(
      memo(paragraph('b0', 'One'), paragraph('b1', 'Two'), paragraph('b2', 'Three'))
    );
    const out = fold(start, { type: 'removed', part: 'b0' }, { type: 'sent' });
    // While the removal is out: words typed in one paragraph, another moved, a third change on a part that goes.
    const busy = fold(
      out,
      { type: 'typed', part: 'b2', field: 't', text: 'Three!' },
      { type: 'duplicated', part: 'b1' },
      { type: 'added', after: 'b2' }
    );
    const landed = fold(busy, {
      type: 'saved',
      version: 4,
      outline: memo(paragraph('b0', 'Two'), paragraph('b1', 'Three')),
      moved: { b0: null, b1: 'b0', b2: 'b1' },
    });
    expect(fieldText(landed, 'b1', 't')).toBe('Three!');
    expect(nextRequest(landed)).toEqual({
      baseVersion: 4,
      ops: [
        { op: 'duplicate', part: 'b0' },
        { op: 'add', after: 'b1' },
      ],
    });
  });

  it('a change waiting on a part that is gone is dropped', () => {
    const start = opened(memo(paragraph('b0', 'One'), paragraph('b1', 'Two')));
    const busy = fold(
      start,
      { type: 'duplicated', part: 'b0' },
      { type: 'sent' },
      { type: 'layoutChosen', part: 'b1', layout: 'Other' }
    );
    const landed = fold(busy, {
      type: 'saved',
      version: 4,
      outline: memo(paragraph('b0', 'One')),
      moved: { b1: null },
    });
    expect(nextRequest(landed)).toBeNull();
  });
});

describe('a workbook', () => {
  const sheet = (id: string, name: string, rows: string[][]): OutlinePart => ({
    id,
    label: name,
    layout: null,
    fields: [],
    notes: null,
    grid: { columns: ['A', 'B'], firstRow: 1, rows, truncated: false },
    editable: true,
  });
  const book = (): DocumentOutline => ({
    kind: 'workbook',
    parts: [
      sheet('1', 'Sales', [
        ['Region', 'Units'],
        ['EMEA', '1200'],
      ]),
      sheet('2', 'Notes', [['Checked', '']]),
    ],
    layouts: [],
    supports: ['move', 'remove', 'add', 'rename', 'setText'],
  });

  it('shows the first sheet, then the one chosen, and the first again when that one goes', () => {
    const start = opened(book());
    expect(openPart(start)?.label).toBe('Sales');
    const notes = fold(start, { type: 'partOpened', part: '2' });
    expect(openPart(notes)?.label).toBe('Notes');
    expect(openPart(fold(notes, { type: 'removed', part: '2' }))?.label).toBe('Sales');
    expect(openPart(fold(start, { type: 'partOpened', part: 'nope' }))?.label).toBe('Sales');
  });

  it('a cell is a field by its address: typed, left, sent', () => {
    const start = opened(book());
    expect(fieldText(start, '1', 'B2')).toBe('1200');
    const typed = fold(
      start,
      { type: 'typed', part: '1', field: 'B2', text: '1500' },
      { type: 'committed', part: '1', field: 'B2' }
    );
    expect(nextRequest(typed)?.ops).toEqual([
      { op: 'setText', part: '1', field: 'B2', text: '1500' },
    ]);
  });

  it('an empty cell left empty sends nothing; one past the grid can be filled', () => {
    const start = opened(book());
    const same = fold(
      start,
      { type: 'typed', part: '2', field: 'B1', text: '' },
      { type: 'committed', part: '2', field: 'B1' }
    );
    expect(nextRequest(same)).toBeNull();
    const far = fold(
      start,
      { type: 'typed', part: '2', field: 'D9', text: 'x' },
      { type: 'committed', part: '2', field: 'D9' }
    );
    expect(nextRequest(far)?.ops).toHaveLength(1);
  });

  it('a sheet is renamed to something else that says something', () => {
    const start = opened(book());
    expect(nextRequest(fold(start, { type: 'renamed', part: '1', name: ' Q4 ' }))?.ops).toEqual([
      { op: 'rename', part: '1', name: 'Q4' },
    ]);
    expect(nextRequest(fold(start, { type: 'renamed', part: '1', name: 'Sales' }))).toBeNull();
    expect(nextRequest(fold(start, { type: 'renamed', part: '1', name: '  ' }))).toBeNull();
  });
});

describe('comments', () => {
  const comment = (id: string, partId: string | null, body: string, over = {}): CommentRow => ({
    id,
    partId,
    anchor: 'Slide',
    body,
    authorName: null,
    mine: true,
    resolved: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...over,
  });
  const commented = () =>
    fold(opened(), {
      type: 'commentsLoaded',
      comments: [
        comment('1', 'b', 'Tighten this'),
        comment('2', 'b', 'Done already', { resolved: true }),
        comment('3', null, 'Nice deck'),
        comment('4', 'zz', 'On a slide since removed'),
      ],
    });

  it('a part shows its own; the file’s thread also holds those whose part is gone', () => {
    const state = commented();
    expect(commentsOn(state, 'b').map((row) => row.id)).toEqual(['1', '2']);
    expect(openComments(state, 'b')).toBe(1);
    expect(commentsOn(state, FILE_THREAD).map((row) => row.id)).toEqual(['3', '4']);
    expect(openComments(state, 'a')).toBe(0);
  });

  it('a thread opens, closes, and gives way to another', () => {
    const open = fold(commented(), { type: 'threadToggled', thread: 'b' });
    expect(open.thread).toBe('b');
    expect(fold(open, { type: 'threadToggled', thread: 'b' }).thread).toBeNull();
    expect(fold(open, { type: 'threadToggled', thread: 'a' }).thread).toBe('a');
  });

  it('a comment is posted once it says something, and its box empties', () => {
    const start = commented();
    expect(commentRequest(start, 'b', 'Slide 2')).toBeNull();
    const blank = fold(start, { type: 'commentTyped', thread: 'b', text: '   ' });
    expect(commentRequest(blank, 'b', 'Slide 2')).toBeNull();
    const typed = fold(start, { type: 'commentTyped', thread: 'b', text: ' Fix the date ' });
    expect(commentRequest(typed, 'b', 'Slide 2')).toEqual({
      partId: 'b',
      anchor: 'Slide 2',
      body: 'Fix the date',
    });
    expect(fold(typed, { type: 'commentSent', thread: 'b' }).commentDrafts).toEqual({});
  });

  it('a comment on the file as a whole names no part', () => {
    const typed = fold(commented(), { type: 'commentTyped', thread: FILE_THREAD, text: 'Ship it' });
    expect(commentRequest(typed, FILE_THREAD, 'The file')?.partId).toBeNull();
  });

  it('a refused comment is back in its box, with why', () => {
    const state = fold(
      commented(),
      { type: 'commentTyped', thread: 'b', text: 'Fix the date' },
      { type: 'commentSent', thread: 'b' },
      { type: 'commentFailed', thread: 'b', text: 'Fix the date', error: 'Not saved.' }
    );
    expect(state.commentDrafts.b).toBe('Fix the date');
    expect(state.notice).toBe('Not saved.');
  });

  it('someone the file is shared with comments, though they change nothing', () => {
    const reader = fold(opened(three(), false), { type: 'commentTyped', thread: 'a', text: 'Hi' });
    expect(canComment(reader)).toBe(true);
    expect(commentRequest(reader, 'a', 'Slide 1')).not.toBeNull();
  });

  it('nothing is commented on an earlier version', () => {
    const viewing = fold(
      commented(),
      { type: 'versionsLoaded', versions },
      { type: 'versionChosen', version: 1 },
      { type: 'commentTyped', thread: 'b', text: 'Hi' }
    );
    expect(canComment(viewing)).toBe(false);
    expect(commentRequest(viewing, 'b', 'Slide 2')).toBeNull();
  });

  it('comments follow a part an edit renamed, and go to the file when it is removed', () => {
    const state = fold(
      commented(),
      { type: 'threadToggled', thread: 'b' },
      { type: 'removed', part: 'a' },
      { type: 'sent' },
      { type: 'saved', version: 4, outline: deck(slide('b2', 'Body')), moved: { b: 'b2', a: null } }
    );
    expect(commentsOn(state, 'b2').map((row) => row.id)).toEqual(['1', '2']);
    expect(state.thread).toBe('b2');
  });

  it('the open comments are handed to the chat by where their parts are now', () => {
    const name = (index: number) => `Slide ${index + 1}`;
    expect(askPrompt(commented(), name)).toBe(
      'Please update deck.pptx to address these comments, changing nothing else:\n' +
        '- Slide 2: Tighten this\n- The file: Nice deck\n- The file: On a slide since removed'
    );
    expect(askPrompt(opened(), name)).toBeNull();
  });
});

describe('a workbook’s tabs', () => {
  const sheet = (id: string, name: string): OutlinePart => ({
    id,
    label: name,
    layout: null,
    fields: [],
    notes: null,
    grid: { columns: ['A'], firstRow: 1, rows: [['']], truncated: false },
    editable: true,
  });
  const book = (
    supports: DocumentOutline['supports'] = ['rename', 'setText']
  ): DocumentOutline => ({
    kind: 'workbook',
    parts: [sheet('1', 'Sales'), sheet('2', 'Notes')],
    layouts: [],
    supports,
  });

  it('a press on another tab opens it; a press on the open one edits its name', () => {
    const start = opened(book());
    const notes = fold(start, { type: 'tabPressed', part: '2' });
    expect(openPart(notes)?.label).toBe('Notes');
    expect(notes.renaming).toBeNull();
    expect(fold(notes, { type: 'tabPressed', part: '2' }).renaming).toEqual({
      part: '2',
      name: 'Notes',
    });
    // The first sheet is the open one before any press.
    expect(fold(start, { type: 'tabPressed', part: '1' }).renaming?.part).toBe('1');
  });

  it('the name typed is the sheet’s when it is left, unless it is the same or empty', () => {
    const naming = fold(opened(book()), { type: 'renameStarted', part: '2' });
    expect(openPart(naming)?.id).toBe('2');
    const done = fold(naming, { type: 'renameTyped', name: 'Checks ' }, { type: 'renameDone' });
    expect(done.renaming).toBeNull();
    expect(nextRequest(done)?.ops).toEqual([{ op: 'rename', part: '2', name: 'Checks' }]);
    expect(nextRequest(fold(naming, { type: 'renameDone' }))).toBeNull();
    expect(
      nextRequest(fold(naming, { type: 'renameTyped', name: ' ' }, { type: 'renameDone' }))
    ).toBeNull();
  });

  it('Escape leaves the name as it was; another tab pressed drops the edit', () => {
    const naming = fold(
      opened(book()),
      { type: 'renameStarted', part: '1' },
      { type: 'renameTyped', name: 'Other' }
    );
    const cancelled = fold(naming, { type: 'renameCancelled' });
    expect(cancelled.renaming).toBeNull();
    expect(nextRequest(cancelled)).toBeNull();
    expect(fold(naming, { type: 'tabPressed', part: '2' }).renaming).toBeNull();
  });

  it('a file that takes no rename opens its tabs and edits no name', () => {
    const start = opened(book(['setText']));
    expect(fold(start, { type: 'tabPressed', part: '1' }).renaming).toBeNull();
    expect(fold(start, { type: 'renameStarted', part: '1' }).renaming).toBeNull();
  });
});

describe('a document’s blocks', () => {
  const block = (id: string, text: string, layout: string, indent = 0): OutlinePart => ({
    id,
    label: text,
    layout,
    fields: [{ id: 't', role: 'paragraph', text }],
    notes: null,
    grid: null,
    editable: true,
    indent,
  });
  const memo = (...parts: OutlinePart[]): DocumentOutline => ({
    kind: 'document',
    parts,
    layouts: [
      { id: 'paragraph', name: 'Text' },
      { id: 'numbered', name: 'Numbered list' },
    ],
    supports: ['move', 'setText', 'setLayout', 'indent'],
  });

  it('a block turned into another kind is drawn as it at once, and sent once', () => {
    const start = opened(memo(block('b0', 'One', 'paragraph')));
    const turned = fold(start, { type: 'layoutChosen', part: 'b0', layout: 'numbered' });
    expect(shownLayout(turned, shownParts(turned)[0])).toBe('numbered');
    const again = fold(turned, { type: 'layoutChosen', part: 'b0', layout: 'numbered' });
    expect(nextRequest(again)?.ops).toEqual([{ op: 'setLayout', part: 'b0', layout: 'numbered' }]);
  });

  it('a block is set in and out a step at a time, not past either end', () => {
    const start = opened(
      memo(block('b0', 'One', 'paragraph'), block('b1', 'Deep', 'paragraph', 8))
    );
    expect(nextRequest(fold(start, { type: 'indented', part: 'b0', by: -1 }))).toBeNull();
    expect(nextRequest(fold(start, { type: 'indented', part: 'b1', by: 1 }))).toBeNull();
    const twice = fold(
      start,
      { type: 'indented', part: 'b0', by: 1 },
      { type: 'indented', part: 'b0', by: 1 }
    );
    expect(shownIndent(twice, shownParts(twice)[0])).toBe(2);
    expect(nextRequest(twice)?.ops).toHaveLength(2);
    // Two steps in and three out: the third has nowhere to go.
    const out = fold(
      twice,
      { type: 'indented', part: 'b0', by: -1 },
      { type: 'indented', part: 'b0', by: -1 },
      { type: 'indented', part: 'b0', by: -1 }
    );
    expect(nextRequest(out)?.ops).toHaveLength(4);
  });

  it('numbered blocks count along their run, each level on its own', () => {
    const state = opened(
      memo(
        block('b0', 'First', 'numbered'),
        block('b1', 'Second', 'numbered'),
        block('b2', 'Under second', 'numbered', 1),
        block('b3', 'Third', 'numbered'),
        block('b4', 'A break', 'paragraph'),
        block('b5', 'Starts again', 'numbered')
      )
    );
    expect(['b0', 'b1', 'b2', 'b3', 'b4', 'b5'].map((id) => listNumber(state, id))).toEqual([
      1,
      2,
      1,
      3,
      null,
      1,
    ]);
  });
});

describe('a sheet of formulas', () => {
  const book = (): DocumentOutline => ({
    kind: 'workbook',
    parts: [
      {
        id: '1',
        label: 'Sales',
        layout: null,
        fields: [],
        notes: null,
        grid: {
          columns: ['A', 'B'],
          firstRow: 1,
          rows: [
            ['12', '0.5'],
            ['=A1*2', ''],
          ],
          values: [
            ['12', '50%'],
            ['24', ''],
          ],
          truncated: false,
        },
        editable: true,
      },
    ],
    layouts: [],
    supports: ['setText'],
  });

  it('a cell shows what its formula comes to, and the formula with the caret in it', () => {
    const start = opened(book());
    expect(cellText(start, '1', 'A2')).toBe('24');
    expect(isResult(start, '1', 'A2')).toBe(true);
    expect(cellText(start, '1', 'B1')).toBe('50%');
    expect(isResult(start, '1', 'B1')).toBe(false);
    const inside = fold(start, { type: 'cellEntered', part: '1', field: 'A2' });
    expect(cellText(inside, '1', 'A2')).toBe('=A1*2');
    expect(cellText(inside, '1', 'A1')).toBe('12');
    // Left as it was: the result again, and nothing to send.
    const left = fold(inside, { type: 'committed', part: '1', field: 'A2' });
    expect(cellText(left, '1', 'A2')).toBe('24');
    expect(nextRequest(left)).toBeNull();
  });

  it('a formula typed stays on screen as typed until the file answers with its result', () => {
    const typed = fold(
      opened(book()),
      { type: 'cellEntered', part: '1', field: 'A2' },
      { type: 'typed', part: '1', field: 'A2', text: '=A1*3' },
      { type: 'committed', part: '1', field: 'A2' }
    );
    expect(cellText(typed, '1', 'A2')).toBe('=A1*3');
    expect(nextRequest(typed)?.ops).toEqual([
      { op: 'setText', part: '1', field: 'A2', text: '=A1*3' },
    ]);
  });

  it('a sheet with no results listed shows what its cells hold', () => {
    const outline = book();
    delete outline.parts[0].grid!.values;
    expect(cellText(opened(outline), '1', 'A2')).toBe('=A1*2');
  });
});

describe('a sheet’s chart', () => {
  const chart = {
    title: 'Revenue',
    kind: 'bar' as const,
    type: 'Bar',
    categories: ['North', 'South'],
    series: [
      { name: 'Units', values: [12, null] },
      { name: 'Units', values: [3, 4] },
    ],
  };

  it('is drawn from its categories and series, two of one name told apart', () => {
    expect(chartSpecOf(chart)).toMatchObject({
      kind: 'bar',
      title: 'Revenue',
      columns: ['Category', 'Units', 'Units (2)'],
      rows: [
        ['North', 12, 3],
        ['South', null, 4],
      ],
      x: 'Category',
      series: ['Units', 'Units (2)'],
    });
  });

  it('sits over the cells it is anchored to; one pinned to none goes under the grid', () => {
    const grid = {
      columns: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      firstRow: 1,
      rows: Array.from({ length: 30 }, () => Array.from({ length: 8 }, () => '')),
      truncated: false,
    };
    const sheet: OutlinePart = {
      id: '1',
      label: 'Sales',
      layout: null,
      fields: [],
      notes: null,
      grid,
      editable: true,
      charts: [
        { ...chart, at: { row: 2, column: 3, rows: 12, columns: 4 } },
        chart,
        { ...chart, at: { row: 400, column: 3, rows: 12, columns: 4 } },
        { ...chart, kind: null, type: 'Scatter', at: { row: 20, column: 0, rows: 12, columns: 4 } },
      ],
    };
    const { placed, below } = chartPlaces(sheet);
    // Past the row numbers' gutter and three columns; under the header and one row.
    expect(placed[0]).toMatchObject({ left: 2.5 + 3 * 7, top: 2 + 2, width: 28, height: 24 });
    // A chart that is only named takes one row.
    expect(placed[1]).toMatchObject({ left: 2.5, top: 2 + 19 * 2, height: 2 });
    const { reach } = chartPlaces(sheet);
    expect(reach).toEqual({ width: 2.5 + 3 * 7 + 28, height: 2 + 19 * 2 + 2 });
    expect(below).toHaveLength(2);
  });

  it('a pie is its first series; a kind that is not drawn has no request', () => {
    expect(chartSpecOf({ ...chart, kind: 'donut' })?.series).toEqual(['Units']);
    expect(chartSpecOf({ ...chart, kind: null, type: 'Scatter' })).toBeNull();
  });
});

describe('a file copied from SharePoint', () => {
  const source = {
    connector: 'sharepoint' as const,
    webUrl: 'https://contoso.sharepoint.com/sites/ops/deck.pptx',
    savedVersion: null,
  };
  const copied = (canEdit = true) =>
    fold(initEditor('deck.pptx'), {
      type: 'loaded',
      file: { version: 3, outline: three(), filename: 'deck.pptx', canEdit, source },
    });

  it('can be saved back by its owner; a file of here, or one only looked at, has no such press', () => {
    expect(saveBackLabel(copied())).toBe('Save to SharePoint');
    expect(canSaveBack(copied())).toBe(true);
    expect(saveBackLabel(opened())).toBeNull();
    expect(canSaveBack(opened())).toBe(false);
    expect(saveBackLabel(copied(false))).toBeNull();
    expect(canSaveBack(copied(false))).toBe(false);
  });

  it('waits for a change on its way before it goes back', () => {
    const typed = fold(
      copied(),
      { type: 'typed', part: 'a', field: 'title', text: 'Welcome' },
      { type: 'committed', part: 'a', field: 'title' }
    );
    expect(canSaveBack(typed)).toBe(false);
    expect(fold(typed, { type: 'saveBackStarted' }).savingBack).toBe(false);
  });

  it('says it is saved once it is, until the file changes again', () => {
    const going = fold(copied(), { type: 'saveBackStarted' });
    expect(saveBackLabel(going)).toBe('Saving to SharePoint…');
    expect(canSaveBack(going)).toBe(false);
    // Saved, the file is in step with the original and numbered from there again.
    const saved = fold(going, { type: 'savedBack', version: 1 });
    expect(saved.version).toBe(1);
    expect(saveBackLabel(saved)).toBe('Saved to SharePoint');
    expect(canSaveBack(saved)).toBe(false);
    const changed = { ...saved, version: 2 };
    expect(saveBackLabel(changed)).toBe('Save to SharePoint');
    expect(canSaveBack(changed)).toBe(true);
  });

  it('is not written over an original someone changed until its owner says which to keep', () => {
    const asked = fold(copied(), { type: 'saveBackStarted' }, { type: 'saveBackConflicted' });
    expect(conflictText(asked)).toBe(
      'Someone changed this file in SharePoint while you were editing it.'
    );
    expect(canSaveBack(asked)).toBe(false);
    expect(asked.savingBack).toBe(false);

    // Writing over it is a second, deliberate press.
    const over = fold(asked, { type: 'overwriteChosen' });
    expect(over.savingBack).toBe(true);
    const done = fold(over, { type: 'savedBack', version: 1 });
    expect(conflictText(done)).toBeNull();
    expect(saveBackLabel(done)).toBe('Saved to SharePoint');

    // Taking theirs reads the file again: what arrives is in step with the original.
    const theirs = fold(asked, { type: 'originalChosen' });
    expect(theirs.savingBack).toBe(true);
    const arrived = fold(theirs, {
      type: 'loaded',
      file: {
        version: 4,
        outline: three(),
        filename: 'deck.pptx',
        canEdit: true,
        source: { ...source, savedVersion: 4 },
      },
    });
    expect(conflictText(arrived)).toBeNull();
    expect(saveBackLabel(arrived)).toBe('Saved to SharePoint');

    // Left alone, the file stays as it is and can be saved another time.
    const left = fold(asked, { type: 'conflictDismissed' });
    expect(conflictText(left)).toBeNull();
    expect(canSaveBack(left)).toBe(true);
    // Neither choice is offered where nothing was asked.
    expect(fold(copied(), { type: 'overwriteChosen' }).savingBack).toBe(false);
  });

  it('shows the original’s versions, and brings one back only with nothing unsaved to lose', () => {
    const inStep = fold(initEditor('deck.pptx'), {
      type: 'loaded',
      file: {
        version: 1,
        outline: three(),
        filename: 'deck.pptx',
        canEdit: true,
        source: { ...source, savedVersion: 1 },
      },
    });
    expect(statusLine(inStep)).toBe('Versions');
    expect(unsavedBack(inStep)).toBe(false);
    expect(canRestoreOriginal(inStep)).toBe(true);
    const listed = fold(inStep, {
      type: 'originalsLoaded',
      versions: [
        { id: '2.0', by: 'Ada Lovelace', at: '2026-01-02T00:00:00Z', sizeBytes: 10, current: true },
      ],
    });
    expect(listed.originals).toHaveLength(1);

    const edited = { ...listed, version: 2 };
    expect(statusLine(edited)).toBe('Not saved yet');
    expect(unsavedBack(edited)).toBe(true);
    expect(canRestoreOriginal(edited)).toBe(false);
    // A save moves the original on: its versions are asked for again.
    expect(
      fold(edited, { type: 'saveBackStarted' }, { type: 'savedBack', version: 1 }).originals
    ).toBeNull();
    // A file of here keeps its own numbered versions.
    expect(statusLine(opened())).toBe('Version 3');
  });

  describe('undo and redo', () => {
    const first = () => opened().outline?.parts[0].id ?? '';
    /** A change made and answered: the file is at the next version. */
    const changed = (state = opened()) => {
      const out = fold(state, { type: 'removed', part: first() }, { type: 'sent' });
      return fold(out, { type: 'saved', version: out.version + 1, outline: three() });
    };

    it('a change that landed can be taken back to the version it was made to', () => {
      expect(canUndo(opened())).toBe(false);
      const once = changed();
      expect(undoRequest(once)).toEqual({ version: opened().version });
      const twice = changed(once);
      expect(undoRequest(twice)).toEqual({ version: once.version });
    });

    it('undone, a change can be made again, and making it again can be undone', () => {
      const going = fold(changed(), { type: 'undoStarted' });
      expect(canUndo(going)).toBe(false);
      const back = fold(going, { type: 'undid', version: 3, outline: three() });
      expect(back.version).toBe(3);
      expect(canUndo(back)).toBe(false);
      expect(canRedo(back)).toBe(true);

      const again = fold(back, { type: 'redone' });
      expect(nextRequest(again)).toEqual({
        baseVersion: 3,
        ops: [{ op: 'remove', part: first() }],
      });
      const landed = fold(again, { type: 'sent' }, { type: 'saved', version: 4, outline: three() });
      expect(canRedo(landed)).toBe(false);
      expect(undoRequest(landed)).toEqual({ version: 3 });
    });

    it('a new change after an undo leaves nothing to make again', () => {
      const back = fold(
        changed(),
        { type: 'undoStarted' },
        { type: 'undid', version: 3, outline: three() }
      );
      expect(canRedo(fold(back, { type: 'duplicated', part: first() }))).toBe(false);
    });

    it('text still being typed keeps the keys for the browser’s own undo', () => {
      const part = opened().outline?.parts[0];
      const field = part?.fields[0];
      if (!part || !field) throw new Error('fixture');
      const typing = fold(changed(), { type: 'typed', part: part.id, field: field.id, text: 'x' });
      expect(canUndo(typing)).toBe(false);
    });

    it('a refused undo says why and lets the steps go', () => {
      const refused = fold(
        changed(),
        { type: 'undoStarted' },
        { type: 'undoFailed', error: 'No such version' }
      );
      expect(refused.notice).toBe('No such version');
      expect(canUndo(refused)).toBe(false);
    });

    it('nothing is undone in a file that is only read, or while a change is on its way', () => {
      expect(canUndo({ ...changed(), canEdit: false })).toBe(false);
      expect(canUndo(fold(changed(), { type: 'removed', part: first() }))).toBe(false);
    });
  });

  describe('a sheet’s rows, columns and widths', () => {
    const grid = (supports: DocumentOutline['supports'], widths?: (number | null)[]) =>
      fold(initEditor('calls.xlsx'), {
        type: 'loaded',
        file: {
          filename: 'calls.xlsx',
          canEdit: true,
          version: 1,
          outline: {
            kind: 'workbook',
            layouts: [],
            supports,
            parts: [
              {
                id: 's1',
                label: 'Calls',
                layout: null,
                fields: [],
                notes: null,
                editable: true,
                grid: {
                  columns: ['A', 'B', 'C'],
                  firstRow: 1,
                  rows: [['a', 'b', 'c']],
                  truncated: false,
                  ...(widths ? { widths } : {}),
                },
                charts: [
                  {
                    title: 'By day',
                    kind: 'bar',
                    type: 'Bar',
                    categories: [],
                    series: [],
                    at: { row: 1, column: 2, rows: 10, columns: 4 },
                  },
                ],
              },
            ],
          },
        },
      });

    it('changes made at once go out as one request', () => {
      const ops = [
        { op: 'insertRows' as const, part: 's1', at: 1, count: 2 },
        { op: 'setText' as const, part: 's1', field: 'A1', text: 'x' },
      ];
      const state = fold(grid(['setText', 'insertRows']), { type: 'changed', ops });
      expect(nextRequest(state)).toEqual({ baseVersion: 1, ops });
      // One the file does not take stops them all.
      expect(nextRequest(fold(grid(['setText']), { type: 'changed', ops }))).toBeNull();
    });

    it('a column dragged wider is drawn so at once and saved in a workbook', () => {
      const before = grid(['setColumnWidth'], [null, 80, null]);
      const sheet = before.outline!.parts[0];
      expect(columnWidths(before, sheet)).toEqual([112, 80, 112]);
      const sized = fold(before, { type: 'columnSized', part: 's1', column: 0, width: 200.4 });
      expect(columnWidths(sized, sized.outline!.parts[0])).toEqual([200, 80, 112]);
      expect(nextRequest(sized)?.ops).toEqual([
        { op: 'setColumnWidth', part: 's1', column: 1, width: 200 },
      ]);
    });

    it('in a file that keeps no widths it is only drawn so, within what reads', () => {
      const sized = fold(grid(['setText']), {
        type: 'columnSized',
        part: 's1',
        column: 2,
        width: 5,
      });
      expect(columnWidths(sized, sized.outline!.parts[0])).toEqual([112, 112, 32]);
      expect(nextRequest(sized)).toBeNull();
    });

    it('a chart starts where its column does, past the widths before it', () => {
      const state = grid(['setColumnWidth'], [224, null, null]);
      const sheet = state.outline!.parts[0];
      expect(chartPlaces(sheet, columnWidths(state, sheet)).placed[0].left).toBe(2.5 + 14 + 7);
    });

    it('a paste too large to make says so', () => {
      expect(fold(grid(['setText']), { type: 'refused', why: 'Too many cells.' }).notice).toBe(
        'Too many cells.'
      );
    });
  });

  it('one thread is open at a time, named for its part, and Escape closes it', () => {
    const second = opened().outline?.parts[1].id ?? '';
    const open = fold(opened(), { type: 'threadToggled', thread: second });
    expect(threadName(open)).toBe('slide 2');
    expect(threadName(fold(open, { type: 'threadToggled', thread: FILE_THREAD }))).toBe('the file');
    expect(threadName(fold(open, { type: 'threadClosed' }))).toBeNull();
    const shut = opened();
    expect(fold(shut, { type: 'threadClosed' })).toBe(shut);
  });

  it('a refused save says why and can be pressed again', () => {
    const refused = fold(
      copied(),
      { type: 'saveBackStarted' },
      { type: 'saveBackFailed', error: 'The file is locked for editing.' }
    );
    expect(refused.notice).toBe('The file is locked for editing.');
    expect(canSaveBack(refused)).toBe(true);
  });
});
