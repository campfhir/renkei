'use client';

/**
 * A file open beside the chat for small changes: a deck's slides, each
 * drawn as it is with its words under it to change, its notes, its
 * layout, and the presses that move, copy, add and remove it — and the
 * file's versions, any of which can be looked at and brought back.
 *
 * Every change is an operation on the file's own bytes, made on the
 * server with no model in the way (lib/chat/artifact-edit.ts); the
 * picture of a slide is redrawn from the file each change answers with.
 * What a press sends and what may be pressed is the model's
 * (document-editor.model.ts); this fetches, sends and draws.
 *
 * On a wide screen it is a column on the right and the page makes room
 * for it (`--doc-panel`, read by the app layout), so the chat stays in
 * reach; on a phone it is the whole screen.
 */

import { SOURCE_NAME } from '@/lib/chat/artifact-source';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { editableKind } from '@renkei/document-edit/pure';
import FileViewer from './file-viewer';
import { SheetGrid } from './sheet-grid';
import {
  NO_PARTS,
  partSelectionReducer,
  partsClip,
  pastedParagraphs,
} from './document-selection.model';
import {
  Badge,
  Button,
  ChartView,
  Count,
  IconButton,
  Input,
  MenuItem,
  Notice,
  Select,
  Textarea,
  menuClass,
  useMenu,
} from '@renkei/ui';
import { type OutlineChart, type OutlineField, type OutlinePart } from '@renkei/document-edit/pure';
import DownloadLink from '@/components/download-link';
import { Icon, ICONS } from '@/components/icons';
import { chatClient } from '@/lib/chat/client';
import { clientLogger } from '@/lib/client-logger';
import type { AttachmentView } from '@/lib/chat/views';
import { FRAME_DOC, SLIDE, Scaled, withoutMissingParts } from './artifact-inline';
import {
  FILE_THREAD,
  NOTES_FIELD,
  askPrompt,
  canComment,
  commentRequest,
  commentsOn,
  openComments,
  canMove,
  canRemove,
  canRestore,
  canRedo,
  canRestoreOriginal,
  canUndo,
  canSaveBack,
  chartPlaces,
  columnWidths,
  conflictText,
  saveBackLabel,
  chartSpecOf,
  editable,
  editorReducer,
  fieldText,
  listNumber,
  initEditor,
  nextRequest,
  openPart,
  saving,
  shownIndent,
  shownLayout,
  shownOutline,
  shownParts,
  statusLine,
  threadName,
  undoRequest,
  supports,
  versionAuthor,
  type EditorAction,
  type EditorState,
} from './document-editor.model';

const KIND_LABEL = {
  slides: 'Slides',
  document: 'Document',
  workbook: 'Workbook',
  table: 'Table',
} as const;
const KIND_TONE = {
  slides: 'orange',
  document: 'indigo',
  workbook: 'teal',
  table: 'teal',
} as const;
const PART_LABEL = {
  slides: 'Slide',
  document: 'Paragraph',
  workbook: 'Sheet',
  table: 'Table',
} as const;
const FIELD_LABEL: Record<OutlineField['role'], string> = {
  title: 'Title',
  subtitle: 'Subtitle',
  body: 'Body',
  text: 'Text',
  heading: 'Heading',
  paragraph: 'Paragraph',
  cell: 'Cell',
};

/** What the editor asks of the server for comments; the answers go to the reducer. */
interface CommentCalls {
  post: (thread: string, anchor: string) => void;
  resolve: (id: string, resolved: boolean) => void;
  remove: (id: string) => void;
}

/** The press that opens a thread, with how many of its comments are still open. */
function CommentButton({
  state,
  dispatch,
  thread,
  name,
}: {
  state: EditorState;
  dispatch: (action: EditorAction) => void;
  thread: string;
  name: string;
}) {
  const open = openComments(state, thread);
  return (
    <span className="relative">
      <IconButton
        size="sm"
        label={`Comments on ${name}`}
        data-thread-anchor={thread}
        aria-expanded={state.thread === thread}
        onClick={() => dispatch({ type: 'threadToggled', thread })}
      >
        <Icon path={ICONS.chat} className="h-4 w-4" />
      </IconButton>
      {open > 0 ? (
        <Count className="pointer-events-none absolute -top-1 -right-1">{open}</Count>
      ) : null}
    </span>
  );
}

const THREAD_WIDTH = 320;

/**
 * The open thread: what has been said about a part, and a box to say
 * more. It floats over the content beside the press that opened it, and
 * on a phone along the bottom; Escape or a press elsewhere closes it.
 */
function Thread({
  state,
  dispatch,
  calls,
  thread,
  name,
}: {
  state: EditorState;
  dispatch: (action: EditorAction) => void;
  calls: CommentCalls;
  thread: string;
  name: string;
}) {
  const comments = commentsOn(state, thread);
  const draft = state.commentDrafts[thread] ?? '';
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const box = panel.current;
      const anchor = document.querySelector(`[data-thread-anchor="${CSS.escape(thread)}"]`);
      if (!box || !anchor) return;
      const at = anchor.getBoundingClientRect();
      const left = Math.max(
        8,
        Math.min(at.right - THREAD_WIDTH, window.innerWidth - THREAD_WIDTH - 8)
      );
      // Under the press, or above it where the window ends first.
      const under = at.bottom + 6;
      const top =
        under + box.offsetHeight > window.innerHeight - 8 ? at.top - 6 - box.offsetHeight : under;
      box.style.setProperty('--thread-left', `${left}px`);
      box.style.setProperty('--thread-top', `${Math.max(8, top)}px`);
    };
    place();
    const close = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Node) || panel.current?.contains(target)) return;
      // The press that opened it closes it itself.
      if (target instanceof Element && target.closest('[data-thread-anchor]')) return;
      dispatch({ type: 'threadClosed' });
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Only the thread goes: the panel's own Escape, which closes it, stands down.
      event.preventDefault();
      dispatch({ type: 'threadClosed' });
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', key);
    };
  }, [thread, comments.length, dispatch]);
  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={`Comments on ${name}`}
      data-testid="document-editor-thread"
      style={{ width: THREAD_WIDTH }}
      className={`${menuClass()} fixed top-[var(--thread-top,-9999px)] left-[var(--thread-left,0px)] z-30 max-h-[60vh] space-y-2 overflow-y-auto p-3 max-sm:inset-x-2 max-sm:top-auto max-sm:bottom-2 max-sm:!w-auto`}
    >
      {comments.map((comment) => (
        <div key={comment.id} className={`text-sm ${comment.resolved ? 'opacity-60' : ''}`}>
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <span className="font-medium text-gray-700 dark:text-gray-300">
              {comment.authorName ?? 'You'}
            </span>
            <span>{new Date(comment.createdAt).toLocaleString()}</span>
            {comment.resolved ? <Badge tone="green">Resolved</Badge> : null}
            <span className="ml-auto flex items-center gap-0.5">
              <IconButton
                size="sm"
                label={comment.resolved ? 'Reopen comment' : 'Resolve comment'}
                onClick={() => calls.resolve(comment.id, !comment.resolved)}
              >
                <Icon path={comment.resolved ? ICONS.undo : ICONS.check} className="h-4 w-4" />
              </IconButton>
              {comment.mine || state.canEdit ? (
                <IconButton
                  size="sm"
                  label="Delete comment"
                  onClick={() => calls.remove(comment.id)}
                >
                  <Icon path={ICONS.trash} className="h-4 w-4" />
                </IconButton>
              ) : null}
            </span>
          </div>
          <p className="whitespace-pre-wrap text-gray-900 dark:text-gray-100">{comment.body}</p>
        </div>
      ))}
      {canComment(state) ? (
        <div className="flex items-end gap-2">
          <Textarea
            aria-label={`Comment on ${name}`}
            placeholder="Add a comment"
            rows={1}
            value={draft}
            onChange={(event) =>
              dispatch({ type: 'commentTyped', thread, text: event.target.value })
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                calls.post(thread, name);
              }
            }}
          />
          <Button
            size="sm"
            disabled={commentRequest(state, thread, name) === null}
            onClick={() => calls.post(thread, name)}
          >
            Comment
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** One slide of the deck's bytes, drawn in a frame no script runs in. */
function SlidePicture({
  bytes,
  index,
  label,
}: {
  bytes: ArrayBuffer;
  index: number;
  label: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!loaded) return;
    let cancelled = false;
    void (async () => {
      try {
        const doc = frame.current?.contentDocument;
        if (!doc) return;
        const { init } = await import('pptx-preview');
        // The previewer keeps the buffer it is given: each slide has a copy.
        const cleaned = await withoutMissingParts(bytes.slice(0));
        if (cancelled) return;
        doc.body.replaceChildren();
        const previewer = init(doc.body, {
          width: SLIDE.width,
          height: SLIDE.height,
          mode: 'slide',
        });
        await previewer.load(cleaned);
        if (cancelled) return;
        if (index >= previewer.slideCount) throw new Error('no such slide');
        previewer.renderSingleSlide(index);
        setFailed(false);
      } catch (error) {
        if (cancelled) return;
        clientLogger.warn('chat/document-editor', 'a slide could not be drawn', error, { index });
        setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loaded, bytes, index]);
  return (
    <div className="overflow-hidden rounded-sm bg-white shadow-md">
      <Scaled width={SLIDE.width} height={SLIDE.height}>
        <iframe
          ref={frame}
          title={label}
          sandbox="allow-same-origin"
          srcDoc={FRAME_DOC}
          onLoad={() => setLoaded(true)}
          tabIndex={-1}
          data-testid="document-editor-slide"
          className="pointer-events-none block border-0 bg-white"
          style={{ width: SLIDE.width, height: SLIDE.height }}
        />
        {failed ? (
          <div className="absolute inset-0 flex items-center justify-center bg-white text-2xl text-gray-500">
            No picture of this slide
          </div>
        ) : null}
      </Scaled>
    </div>
  );
}

function PartCard({
  state,
  dispatch,
  part,
  number,
  bytes,
  chosen,
}: {
  state: EditorState;
  dispatch: (action: EditorAction) => void;
  part: OutlinePart;
  number: number;
  bytes: ArrayBuffer | null;
  /** One of the slides selected, to copy. */
  chosen: boolean;
}) {
  const outline = shownOutline(state);
  if (!outline) return null;
  const canEdit = editable(state);
  const name = `${PART_LABEL[outline.kind]} ${number}`;
  // The picture is of the file as last saved: the slide's place in it.
  const drawnAt = outline.parts.findIndex((candidate) => candidate.id === part.id);
  const dragged = state.drag?.part === part.id;
  const target = state.drag !== null && state.drag.over === part.id && !dragged;
  return (
    <li
      data-testid="document-editor-part"
      data-part={part.id}
      data-chosen={chosen ? '' : undefined}
      onDragOver={(event) => {
        if (!state.drag) return;
        event.preventDefault();
        if (state.drag.over !== part.id) dispatch({ type: 'draggedOver', part: part.id });
      }}
      onDrop={(event) => {
        event.preventDefault();
        dispatch({ type: 'dropped' });
      }}
      className={`rounded-lg border p-3 ${
        target
          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950'
          : chosen
            ? 'border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/50'
            : 'border-transparent'
      } ${dragged ? 'opacity-50' : ''}`}
    >
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {supports(state, 'move') ? (
          <span
            draggable
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', part.id);
              dispatch({ type: 'dragStarted', part: part.id });
            }}
            onDragEnd={() => dispatch({ type: 'dragEnded' })}
            title={`Drag to move ${name.toLowerCase()}`}
            data-testid="document-editor-handle"
            className="hidden cursor-grab rounded-sm p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 active:cursor-grabbing lg:block dark:hover:bg-gray-900"
          >
            <Icon path={ICONS.more} className="h-4 w-4" />
          </span>
        ) : null}
        <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">{name}</span>
        {outline.layouts.length > 1 && part.layout !== null ? (
          <Select
            uiSize="sm"
            aria-label={`Layout of ${name.toLowerCase()}`}
            value={part.layout}
            disabled={!supports(state, 'setLayout')}
            onChange={(event) =>
              dispatch({ type: 'layoutChosen', part: part.id, layout: event.target.value })
            }
            className="w-auto max-w-44"
          >
            {outline.layouts.map((layout) => (
              <option key={layout.id} value={layout.id}>
                {layout.name}
              </option>
            ))}
          </Select>
        ) : null}
        <span className="ml-auto flex items-center gap-0.5">
          {state.viewing === null ? (
            <CommentButton
              state={state}
              dispatch={dispatch}
              thread={part.id}
              name={name.toLowerCase()}
            />
          ) : null}
        </span>
        {canEdit ? (
          <span className="flex items-center gap-0.5">
            {supports(state, 'move') ? (
              <>
                <IconButton
                  size="sm"
                  label={`Move ${name.toLowerCase()} up`}
                  disabled={!canMove(state, part.id, -1)}
                  onClick={() => dispatch({ type: 'moved', part: part.id, by: -1 })}
                >
                  <Icon path={ICONS.arrowUp} className="h-4 w-4" />
                </IconButton>
                <IconButton
                  size="sm"
                  label={`Move ${name.toLowerCase()} down`}
                  disabled={!canMove(state, part.id, 1)}
                  onClick={() => dispatch({ type: 'moved', part: part.id, by: 1 })}
                >
                  <Icon path={ICONS.arrowDown} className="h-4 w-4" />
                </IconButton>
              </>
            ) : null}
            {supports(state, 'duplicate') ? (
              <IconButton
                size="sm"
                label={`Duplicate ${name.toLowerCase()}`}
                onClick={() => dispatch({ type: 'duplicated', part: part.id })}
              >
                <Icon path={ICONS.copy} className="h-4 w-4" />
              </IconButton>
            ) : null}
            {supports(state, 'add') ? (
              <IconButton
                size="sm"
                label={`Add a ${PART_LABEL[outline.kind].toLowerCase()} after ${name.toLowerCase()}`}
                onClick={() => dispatch({ type: 'added', after: part.id })}
              >
                <Icon path={ICONS.plus} className="h-4 w-4" />
              </IconButton>
            ) : null}
            {supports(state, 'remove') ? (
              <IconButton
                size="sm"
                label={`Remove ${name.toLowerCase()}`}
                disabled={!canRemove(state)}
                onClick={() => dispatch({ type: 'removed', part: part.id })}
              >
                <Icon path={ICONS.trash} className="h-4 w-4" />
              </IconButton>
            ) : null}
          </span>
        ) : null}
      </div>
      {outline.kind === 'slides' && bytes && drawnAt !== -1 ? (
        <SlidePicture bytes={bytes} index={drawnAt} label={name} />
      ) : outline.kind === 'slides' ? (
        <div className="aspect-video w-full rounded-sm bg-white shadow-md" />
      ) : null}
      <div className="mt-3 space-y-2">
        {part.fields.map((field) => {
          // Fields of one kind are told apart by their order among them.
          const alike = part.fields.filter((other) => other.role === field.role);
          const which = alike.length > 1 ? ` ${alike.indexOf(field) + 1}` : '';
          const label = `${FIELD_LABEL[field.role]}${which}, ${name.toLowerCase()}`;
          const value = fieldText(state, part.id, field.id);
          const common = {
            'aria-label': label,
            placeholder: FIELD_LABEL[field.role],
            value,
            readOnly: !supports(state, 'setText'),
            onBlur: () => dispatch({ type: 'committed', part: part.id, field: field.id }),
          };
          return field.role === 'title' || field.role === 'subtitle' ? (
            <Input
              key={field.id}
              {...common}
              onChange={(event) =>
                dispatch({
                  type: 'typed',
                  part: part.id,
                  field: field.id,
                  text: event.target.value,
                })
              }
              className={field.role === 'title' ? 'font-semibold' : undefined}
            />
          ) : (
            <Textarea
              key={field.id}
              {...common}
              rows={Math.min(Math.max(value.split('\n').length, 2), 12)}
              onChange={(event) =>
                dispatch({
                  type: 'typed',
                  part: part.id,
                  field: field.id,
                  text: event.target.value,
                })
              }
            />
          );
        })}
        {part.notes !== null ? (
          <Textarea
            aria-label={`Speaker notes, ${name.toLowerCase()}`}
            placeholder="Speaker notes"
            value={fieldText(state, part.id, NOTES_FIELD)}
            readOnly={!supports(state, 'setNotes')}
            rows={Math.min(
              Math.max(fieldText(state, part.id, NOTES_FIELD).split('\n').length, 1),
              8
            )}
            onChange={(event) =>
              dispatch({
                type: 'typed',
                part: part.id,
                field: NOTES_FIELD,
                text: event.target.value,
              })
            }
            onBlur={() => dispatch({ type: 'committed', part: part.id, field: NOTES_FIELD })}
            className="border-dashed text-gray-600 dark:text-gray-400"
          />
        ) : null}
      </div>
    </li>
  );
}

/** One of a sheet's charts, drawn; a kind that is not drawn is named. */
function SheetChart({ chart, height }: { chart: OutlineChart; height?: number }) {
  const spec = chartSpecOf(chart);
  return spec ? (
    <div data-testid="document-editor-chart">
      <ChartView spec={spec} height={height} />
    </div>
  ) : (
    <p
      data-testid="document-editor-chart"
      className="rounded-md border border-dashed border-gray-300 bg-white px-3 py-1 text-sm text-gray-600 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-400"
    >
      {chart.title ? `${chart.title} · ` : ''}
      {chart.type} chart, kept in the file
    </p>
  );
}

/** A value set as a figure: a number, with its sign, symbol, separators or percent. */

/**
 * A workbook, or a table on its own: the chosen sheet as a grid of cells
 * to type in, and under it, where a spreadsheet keeps them, the sheets
 * as tabs. The open tab pressed again, or its pencil, edits its name in
 * place. A CSV file is one grid and has no tabs. A cell shows what its
 * formula comes to and, with the caret in it, the formula; the sheet's
 * charts are drawn from the same results over the cells they are
 * anchored to, which is why every cell is one size.
 */
function Workbook({
  state,
  dispatch,
}: {
  state: EditorState;
  dispatch: (action: EditorAction) => void;
}) {
  const sheets = shownParts(state);
  const sheet = openPart(state);
  if (!sheet?.grid) return null;
  const grid = sheet.grid;
  const tabbed = shownOutline(state)?.kind === 'workbook';
  const canEdit = editable(state);
  const widths = columnWidths(state, sheet);
  const places = chartPlaces(sheet, widths);
  const chosenClass =
    'bg-white font-semibold text-gray-900 shadow-sm ring-1 ring-gray-200 dark:bg-gray-900 dark:text-gray-100 dark:ring-gray-700';
  return (
    <div className="flex min-h-full flex-col gap-2 px-1 sm:px-0">
      <div className="overflow-auto rounded-md border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-950">
        <div
          className="relative w-max"
          style={{
            minWidth: `${places.reach.width + 1}rem`,
            minHeight: `${places.reach.height + 1}rem`,
          }}
        >
          <SheetGrid state={state} dispatch={dispatch} sheet={{ ...sheet, grid }} widths={widths} />
          {places.placed.map((place, index) => (
            <div
              key={index}
              className="absolute z-10"
              style={{
                left: `${place.left}rem`,
                top: `${place.top}rem`,
                width: `${place.width}rem`,
                minHeight: `${place.height}rem`,
              }}
            >
              {/* The plot fills its place, less the card's own title and edges. */}
              <SheetChart chart={place.chart} height={place.height * 16 - 96} />
            </div>
          ))}
        </div>
      </div>
      {grid.truncated ? (
        <p className="text-xs text-gray-500">
          The first {grid.rows.length} rows and {grid.columns.length} columns.
        </p>
      ) : null}
      {places.below.map((chart, index) => (
        <SheetChart key={index} chart={chart} />
      ))}
      {tabbed ? (
        <div className="sticky -bottom-3 z-10 -mb-3 mt-auto flex items-center gap-1 border-t border-gray-200 bg-gray-50 py-2 dark:border-gray-800 dark:bg-black">
          <div
            role="tablist"
            aria-label="Sheets"
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto p-0.5"
          >
            {sheets.map((part) => {
              const chosen = part.id === sheet.id;
              if (state.renaming?.part === part.id) {
                return (
                  <input
                    key={part.id}
                    aria-label="Sheet name"
                    autoFocus
                    maxLength={31}
                    size={Math.max(state.renaming.name.length, 6)}
                    value={state.renaming.name}
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) =>
                      dispatch({ type: 'renameTyped', name: event.target.value })
                    }
                    onBlur={() => dispatch({ type: 'renameDone' })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') dispatch({ type: 'renameDone' });
                      if (event.key === 'Escape') {
                        // The panel's own Escape closes it; this one only ends the edit.
                        event.preventDefault();
                        dispatch({ type: 'renameCancelled' });
                      }
                    }}
                    className={`shrink-0 rounded-md px-2.5 py-1 text-sm outline-none focus:ring-2 focus:ring-blue-500 ${chosenClass}`}
                  />
                );
              }
              return (
                <span
                  key={part.id}
                  className={`flex shrink-0 items-center rounded-md text-sm ${
                    chosen
                      ? chosenClass
                      : 'text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-900'
                  }`}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={chosen}
                    onClick={() => dispatch({ type: 'tabPressed', part: part.id })}
                    className="rounded-md px-2.5 py-1"
                  >
                    {part.label}
                  </button>
                  {chosen && supports(state, 'rename') ? (
                    <button
                      type="button"
                      aria-label={`Rename ${part.label}`}
                      title="Rename"
                      onClick={() => dispatch({ type: 'renameStarted', part: part.id })}
                      className="mr-1 rounded-sm p-0.5 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                    >
                      <Icon path={ICONS.pencil} className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </span>
              );
            })}
            {supports(state, 'add') ? (
              <IconButton
                size="sm"
                label="Add sheet"
                onClick={() =>
                  dispatch({ type: 'added', after: sheets[sheets.length - 1]?.id ?? null })
                }
              >
                <Icon path={ICONS.plus} className="h-4 w-4" />
              </IconButton>
            ) : null}
          </div>
          <span className="flex shrink-0 items-center gap-0.5">
            {state.viewing === null ? (
              <CommentButton
                state={state}
                dispatch={dispatch}
                thread={sheet.id}
                name={sheet.label}
              />
            ) : null}
            {canEdit ? (
              <>
                <IconButton
                  size="sm"
                  label={`Move ${sheet.label} left`}
                  disabled={!canMove(state, sheet.id, -1)}
                  onClick={() => dispatch({ type: 'moved', part: sheet.id, by: -1 })}
                >
                  <Icon path={ICONS.arrowUp} className="h-4 w-4 -rotate-90" />
                </IconButton>
                <IconButton
                  size="sm"
                  label={`Move ${sheet.label} right`}
                  disabled={!canMove(state, sheet.id, 1)}
                  onClick={() => dispatch({ type: 'moved', part: sheet.id, by: 1 })}
                >
                  <Icon path={ICONS.arrowUp} className="h-4 w-4 rotate-90" />
                </IconButton>
                <IconButton
                  size="sm"
                  label={`Remove ${sheet.label}`}
                  disabled={!canRemove(state)}
                  onClick={() => dispatch({ type: 'removed', part: sheet.id })}
                >
                  <Icon path={ICONS.trash} className="h-4 w-4" />
                </IconButton>
              </>
            ) : null}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** How each kind of block is set: a heading large, a quote behind a rule. */
const BLOCK_TEXT: Record<string, string> = {
  title: 'text-3xl font-bold',
  subtitle: 'text-lg text-gray-500 dark:text-gray-400',
  heading1: 'text-2xl font-bold',
  heading2: 'text-xl font-semibold',
  heading3: 'text-lg font-semibold',
  quote: 'italic text-gray-700 dark:text-gray-300',
};
const BULLETS = ['•', '◦', '▪'];

/** One block's menu: what it turns into, how far in it sits, where it goes. */
function BlockMenu({
  state,
  dispatch,
  part,
  name,
  onClose,
}: {
  state: EditorState;
  dispatch: (action: EditorAction) => void;
  part: OutlinePart;
  name: string;
  onClose: () => void;
}) {
  const outline = shownOutline(state);
  const layout = shownLayout(state, part);
  const act = (action: EditorAction) => {
    dispatch(action);
    onClose();
  };
  const rule = <hr className="my-1 border-gray-200 dark:border-gray-800" />;
  return (
    <div
      role="menu"
      aria-label={`Change ${name}`}
      className={`${menuClass()} absolute top-7 left-0 z-20 w-52`}
    >
      {part.editable && supports(state, 'setLayout')
        ? outline?.layouts.map((kind) => (
            <MenuItem
              key={kind.id}
              role="menuitemradio"
              aria-checked={layout === kind.id}
              onClick={() => act({ type: 'layoutChosen', part: part.id, layout: kind.id })}
            >
              <span className="flex-1">{kind.name}</span>
              {layout === kind.id ? <Icon path={ICONS.check} className="h-4 w-4" /> : null}
            </MenuItem>
          ))
        : null}
      {part.editable && supports(state, 'indent') ? (
        <>
          {rule}
          <MenuItem role="menuitem" onClick={() => act({ type: 'indented', part: part.id, by: 1 })}>
            Indent
          </MenuItem>
          <MenuItem
            role="menuitem"
            disabled={shownIndent(state, part) === 0}
            onClick={() => act({ type: 'indented', part: part.id, by: -1 })}
          >
            Outdent
          </MenuItem>
        </>
      ) : null}
      {rule}
      <MenuItem
        role="menuitem"
        disabled={!canMove(state, part.id, -1)}
        onClick={() => act({ type: 'moved', part: part.id, by: -1 })}
      >
        Move up
      </MenuItem>
      <MenuItem
        role="menuitem"
        disabled={!canMove(state, part.id, 1)}
        onClick={() => act({ type: 'moved', part: part.id, by: 1 })}
      >
        Move down
      </MenuItem>
      {supports(state, 'duplicate') ? (
        <MenuItem role="menuitem" onClick={() => act({ type: 'duplicated', part: part.id })}>
          Duplicate
        </MenuItem>
      ) : null}
      {supports(state, 'add') ? (
        <MenuItem role="menuitem" onClick={() => act({ type: 'added', after: part.id })}>
          Add below
        </MenuItem>
      ) : null}
      <MenuItem role="menuitem" onClick={() => act({ type: 'threadToggled', thread: part.id })}>
        Comment
      </MenuItem>
      <MenuItem
        role="menuitem"
        disabled={!canRemove(state)}
        onClick={() => act({ type: 'removed', part: part.id })}
      >
        Delete
      </MenuItem>
    </div>
  );
}

/**
 * One block of a document, set as it reads: its words are typed in
 * place with no box around them, and the grip beside it — shown when the
 * pointer is over the block or the caret in it — drags it and opens its
 * menu. Someone who only reads the file gets the grip for its comments.
 */
function Block({
  state,
  dispatch,
  part,
  number,
  chosen,
}: {
  state: EditorState;
  dispatch: (action: EditorAction) => void;
  part: OutlinePart;
  number: number;
  /** One of the paragraphs selected, to copy. */
  chosen: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useMenu(menu, root, () => setMenu(false));
  const name = `paragraph ${number}`;
  const canEdit = editable(state);
  const layout = shownLayout(state, part);
  const indent = shownIndent(state, part);
  const field = part.fields[0];
  const dragged = state.drag?.part === part.id;
  const target = state.drag !== null && state.drag.over === part.id && !dragged;
  const open = openComments(state, part.id);
  const numbered = listNumber(state, part.id);
  const marker =
    layout === 'bullet'
      ? BULLETS[indent % BULLETS.length]
      : numbered !== null
        ? `${numbered}.`
        : null;
  const grip =
    'rounded-sm p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 focus-visible:opacity-100 dark:hover:bg-gray-900 dark:hover:text-gray-200';
  const quiet =
    'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-60';
  return (
    <li
      data-testid="document-editor-part"
      data-part={part.id}
      data-chosen={chosen ? '' : undefined}
      data-layout={layout ?? ''}
      onDragOver={(event) => {
        if (!state.drag) return;
        event.preventDefault();
        if (state.drag.over !== part.id) dispatch({ type: 'draggedOver', part: part.id });
      }}
      onDrop={(event) => {
        event.preventDefault();
        dispatch({ type: 'dropped' });
      }}
      className={`group relative border-t-2 ${target ? 'border-blue-500' : 'border-transparent'} ${
        dragged ? 'opacity-40' : ''
      } ${chosen ? 'bg-blue-50 dark:bg-blue-950/50' : ''}`}
    >
      <div className="flex items-start gap-1">
        <div ref={root} className="relative flex h-7 w-6 shrink-0 items-center">
          {canEdit ? (
            <button
              type="button"
              draggable={supports(state, 'move')}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', part.id);
                dispatch({ type: 'dragStarted', part: part.id });
              }}
              onDragEnd={() => dispatch({ type: 'dragEnded' })}
              aria-label={`Change ${name}`}
              aria-haspopup="menu"
              aria-expanded={menu}
              title="Drag to move, press for more"
              data-testid="document-editor-handle"
              onClick={() => setMenu(!menu)}
              className={`cursor-grab active:cursor-grabbing ${grip} ${menu ? '' : quiet}`}
            >
              <Icon path={ICONS.more} className="h-4 w-4" />
            </button>
          ) : state.viewing === null ? (
            <button
              type="button"
              aria-label={`Comments on ${name}`}
              data-thread-anchor={part.id}
              aria-expanded={state.thread === part.id}
              onClick={() => dispatch({ type: 'threadToggled', thread: part.id })}
              className={`${grip} ${quiet}`}
            >
              <Icon path={ICONS.chat} className="h-4 w-4" />
            </button>
          ) : null}
          {menu ? (
            <BlockMenu
              state={state}
              dispatch={dispatch}
              part={part}
              name={name}
              onClose={() => setMenu(false)}
            />
          ) : null}
        </div>
        <div
          className={`flex min-w-0 flex-1 items-start gap-2 ${
            layout === 'quote' ? 'border-l-2 border-gray-300 pl-3 dark:border-gray-700' : ''
          }`}
          style={{ marginLeft: `${indent * 1.5}rem` }}
        >
          {marker !== null ? (
            <span
              aria-hidden
              className="w-5 shrink-0 py-0.5 text-right text-gray-600 tabular-nums select-none dark:text-gray-400"
            >
              {marker}
            </span>
          ) : null}
          {field ? (
            <textarea
              aria-label={`${FIELD_LABEL[field.role]}, ${name}`}
              rows={1}
              value={fieldText(state, part.id, field.id)}
              readOnly={!supports(state, 'setText')}
              onChange={(event) =>
                dispatch({
                  type: 'typed',
                  part: part.id,
                  field: field.id,
                  // A paragraph is one run of words: a break is another block.
                  text: event.target.value.replace(/[\r\n]+/g, ' '),
                })
              }
              onBlur={() => dispatch({ type: 'committed', part: part.id, field: field.id })}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.currentTarget.blur();
                } else if (event.key === 'Tab' && supports(state, 'indent')) {
                  event.preventDefault();
                  dispatch({ type: 'indented', part: part.id, by: event.shiftKey ? -1 : 1 });
                }
              }}
              className={`block field-sizing-content w-full resize-none rounded-sm bg-transparent py-0.5 text-gray-900 outline-none focus:bg-blue-50 dark:text-gray-100 dark:focus:bg-blue-950 ${
                BLOCK_TEXT[layout ?? ''] ?? ''
              }`}
            />
          ) : (
            <p className="flex-1 rounded-md border border-dashed border-gray-300 px-3 py-2 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-400">
              {part.label}
            </p>
          )}
          {open > 0 && state.viewing === null ? (
            <button
              type="button"
              aria-label={`Open comments on ${name}`}
              onClick={() => dispatch({ type: 'threadToggled', thread: part.id })}
              className="shrink-0 py-1"
            >
              <Count>{open}</Count>
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/**
 * The slides or paragraphs chosen to copy: a press with Shift takes the
 * run from the one last pressed, with Ctrl or ⌘ one more or less, and
 * Ctrl+A everything once a field's own text is all selected. A copy then
 * takes them as text and as rich text. Lines pasted into a paragraph
 * become paragraphs after it.
 */
function PartsSelection({
  state,
  dispatch,
  children,
}: {
  state: EditorState;
  dispatch: (action: EditorAction) => void;
  children: (chosen: readonly string[]) => ReactNode;
}) {
  const [selection, choose] = useReducer(partSelectionReducer, NO_PARTS);
  const outline = shownOutline(state);
  const order = shownParts(state).map((part) => part.id);
  const partAt = (target: EventTarget): string | null =>
    target instanceof Element
      ? (target.closest('[data-part]')?.getAttribute('data-part') ?? null)
      : null;
  return (
    <div
      data-testid="document-editor-parts"
      onMouseDownCapture={(event) => {
        const part = partAt(event.target);
        if (!part || event.button !== 0) return;
        const how = event.shiftKey ? 'range' : event.metaKey || event.ctrlKey ? 'toggle' : null;
        if (!how) {
          choose({ type: 'anchored', part });
          return;
        }
        // The press chooses parts; it does not move the caret or select text.
        event.preventDefault();
        choose({ type: 'partPressed', part, how, order });
      }}
      onKeyDown={(event) => {
        const field =
          event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement
            ? event.target
            : null;
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
          // First the field's own text; with all of it selected, every part.
          const allOfIt =
            !field || (field.selectionStart === 0 && field.selectionEnd === field.value.length);
          if (!allOfIt) return;
          event.preventDefault();
          choose({ type: 'allChosen', order });
        } else if (event.key === 'Escape' && selection.ids.length > 0) {
          // Only the selection goes; the panel's own Escape stands down.
          event.preventDefault();
          choose({ type: 'cleared' });
        }
      }}
      onCopy={(event) => {
        const clip = outline
          ? partsClip(outline, selection, (part, field) => fieldText(state, part.id, field))
          : null;
        if (!clip) return;
        event.clipboardData.setData('text/plain', clip.text);
        event.clipboardData.setData('text/html', clip.html);
        event.preventDefault();
      }}
      onPaste={(event) => {
        const part = partAt(event.target);
        if (!part || outline?.kind !== 'document' || !supports(state, 'add')) return;
        const ops = pastedParagraphs(part, event.clipboardData.getData('text/plain'));
        if (ops.length === 0) return;
        event.preventDefault();
        dispatch({ type: 'changed', ops });
      }}
    >
      {children(selection.ids)}
    </div>
  );
}

function VersionMenu({
  state,
  dispatch,
  onOpen,
}: {
  state: EditorState;
  dispatch: (action: EditorAction) => void;
  onOpen: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useMenu(open, root, () => setOpen(false));
  return (
    <div ref={root} className="relative">
      <Button
        variant="quiet"
        size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="document-editor-versions"
        onClick={() => {
          if (!open) onOpen();
          setOpen(!open);
        }}
      >
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <Icon path={ICONS.history} className="h-4 w-4" />
          {statusLine(state)}
          <Icon path={ICONS.chevronDown} className="h-3.5 w-3.5" />
        </span>
      </Button>
      {open ? (
        <div
          role="menu"
          aria-label="Versions"
          className={`${menuClass()} absolute right-0 z-10 mt-1 max-h-80 w-72 overflow-y-auto`}
        >
          {state.versions === null ? (
            <p className="px-3 py-2 text-sm text-gray-500">Loading…</p>
          ) : (
            state.versions.map((row) => (
              <MenuItem
                key={row.version}
                role="menuitemradio"
                aria-checked={(state.viewing ?? state.version) === row.version}
                onClick={() => {
                  dispatch({ type: 'versionChosen', version: row.version });
                  setOpen(false);
                }}
                className="flex-col items-start gap-0.5"
              >
                <span className="flex w-full items-center gap-2 text-sm font-medium">
                  Version {row.version}
                  {row.current ? <Badge tone="green">Current</Badge> : null}
                  {(state.viewing ?? state.version) === row.version ? (
                    <Icon path={ICONS.check} className="ml-auto h-4 w-4" />
                  ) : null}
                </span>
                <span className="text-xs text-gray-600 dark:text-gray-400">{row.summary}</span>
                <span className="text-xs text-gray-500">
                  {versionAuthor(row)} · {new Date(row.createdAt).toLocaleString()}
                </span>
              </MenuItem>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

/** The versions of a file that lives in SharePoint or OneDrive: that place's, restored there. */
function OriginalVersions({
  state,
  onOpen,
  onRestore,
}: {
  state: EditorState;
  onOpen: () => void;
  onRestore: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useMenu(open, root, () => setOpen(false));
  const place = state.source ? SOURCE_NAME[state.source.connector] : '';
  return (
    <div ref={root} className="relative">
      <Button
        variant="quiet"
        size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="document-editor-versions"
        onClick={() => {
          if (!open && state.originals === null) onOpen();
          setOpen(!open);
        }}
      >
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <Icon path={ICONS.history} className="h-4 w-4" />
          {statusLine(state)}
          <Icon path={ICONS.chevronDown} className="h-3.5 w-3.5" />
        </span>
      </Button>
      {open ? (
        <div
          role="menu"
          aria-label={`Versions in ${place}`}
          className={`${menuClass()} absolute right-0 z-10 mt-1 max-h-80 w-72 overflow-y-auto`}
        >
          {state.originals === null ? (
            <p className="px-3 py-2 text-sm text-gray-500">Loading…</p>
          ) : state.originals.length === 0 ? (
            <p className="px-3 py-2 text-sm text-gray-500">{place} lists no versions.</p>
          ) : (
            state.originals.map((row) => (
              <MenuItem
                key={row.id}
                disabled={row.current || !canRestoreOriginal(state)}
                onClick={() => {
                  onRestore(row.id);
                  setOpen(false);
                }}
                className="flex-col items-start gap-0.5"
              >
                <span className="flex w-full items-center gap-2 text-sm font-medium">
                  Version {row.id}
                  {row.current ? <Badge tone="green">Current</Badge> : null}
                  {row.current ? null : <span className="ml-auto text-xs">Restore</span>}
                </span>
                <span className="text-xs text-gray-500">
                  {row.by ? `${row.by} · ` : ''}
                  {new Date(row.at).toLocaleString()}
                </span>
              </MenuItem>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The panel a file opens in: the editor for a kind it changes, and for
 * any other the viewer, which shows it or says it is unsupported.
 */
export default function DocumentEditor(props: {
  /** The whole page, where there is no chat to keep beside it (the Library); otherwise the side of it. */
  fullPage?: boolean;
  artifact: AttachmentView;
  onClose: () => void;
  /** Puts a question in the chat's message box; left out, the comments stay the editor's. */
  onAsk?: (question: string) => void;
}) {
  if (editableKind(props.artifact.filename)) return <Editor {...props} />;
  return <FileViewer artifact={props.artifact} onClose={props.onClose} fullPage={props.fullPage} />;
}

function Editor({
  artifact,
  onClose,
  onAsk,
  fullPage = false,
}: {
  /** The whole page, where there is no chat to keep beside it (the Library); otherwise the side of it. */
  fullPage?: boolean;
  artifact: AttachmentView;
  onClose: () => void;
  /** Puts a question in the chat's message box; left out, the comments stay the editor's. */
  onAsk?: (question: string) => void;
}) {
  const [state, dispatch] = useReducer(editorReducer, artifact.filename, initEditor);
  const [mounted, setMounted] = useState(false);
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [closing, setClosing] = useState(false);
  const url = chatClient.attachmentUrl(artifact.id);

  const load = useCallback(async () => {
    const { data, error } = await chatClient.artifactOutline(artifact.id);
    if (data) dispatch({ type: 'loaded', file: data });
    else dispatch({ type: 'loadFailed', error: error ?? 'The file could not be opened.' });
  }, [artifact.id]);

  useEffect(() => {
    setMounted(true);
    void load();
    void chatClient.artifactComments(artifact.id).then(({ data }) => {
      if (data) dispatch({ type: 'commentsLoaded', comments: data.comments });
    });
  }, [load, artifact.id]);

  const calls: CommentCalls = {
    post: (thread, anchor) => {
      const request = commentRequest(state, thread, anchor);
      if (!request) return;
      dispatch({ type: 'commentSent', thread });
      void chatClient.addArtifactComment(artifact.id, request).then(({ data, error }) => {
        if (data && !error) dispatch({ type: 'commentsLoaded', comments: data.comments });
        else {
          dispatch({
            type: 'commentFailed',
            thread,
            text: request.body,
            error: error ?? 'The comment was not saved.',
          });
        }
      });
    },
    resolve: (id, resolved) => {
      void chatClient.resolveArtifactComment(artifact.id, id, resolved).then(({ data, error }) => {
        if (data && !error) dispatch({ type: 'commentsLoaded', comments: data.comments });
      });
    },
    remove: (id) => {
      void chatClient.deleteArtifactComment(artifact.id, id).then(({ data, error }) => {
        if (data && !error) dispatch({ type: 'commentsLoaded', comments: data.comments });
      });
    },
  };

  // The page makes room for the panel on a wide screen.
  useEffect(() => {
    if (fullPage) return;
    const root = document.documentElement;
    root.style.setProperty('--doc-panel', 'min(50vw, 48rem)');
    return () => {
      root.style.removeProperty('--doc-panel');
    };
  }, [fullPage]);

  const undo = async () => {
    const request = undoRequest(state);
    if (!request) return;
    dispatch({ type: 'undoStarted' });
    const { data, error } = await chatClient.undoArtifact(artifact.id, request.version);
    if (data && !error) dispatch({ type: 'undid', version: data.version, outline: data.outline });
    else dispatch({ type: 'undoFailed', error: error ?? 'The change could not be undone.' });
  };
  const redo = () => dispatch({ type: 'redone' });
  // Ctrl or ⌘ with Z undoes, with Shift+Z or Y redoes. While there is
  // nothing of the file's to step through (text still being typed, say),
  // the keys are left to the browser.
  const keys = useRef({ undo, redo, state });
  useEffect(() => {
    keys.current = { undo, redo, state };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const now = keys.current;
      const back = key === 'z' && !event.shiftKey;
      const forward = (key === 'z' && event.shiftKey) || key === 'y';
      if (back && canUndo(now.state)) {
        event.preventDefault();
        void now.undo();
      } else if (forward && canRedo(now.state)) {
        event.preventDefault();
        now.redo();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // One request at a time: the waiting changes go when none is out.
  const sendingRef = useRef(false);
  useEffect(() => {
    const request = nextRequest(state);
    if (!request || sendingRef.current) return;
    sendingRef.current = true;
    dispatch({ type: 'sent' });
    void (async () => {
      const result = await chatClient.editArtifact(artifact.id, request.baseVersion, request.ops);
      sendingRef.current = false;
      if (result.data && !result.error) {
        dispatch({
          type: 'saved',
          version: result.data.version,
          outline: result.data.outline,
          moved: result.data.moved,
        });
      } else {
        dispatch({
          type: 'saveFailed',
          error: result.error ?? 'The change was not saved.',
          stale: result.data?.code === 'stale',
        });
      }
    })();
  }, [state, artifact.id]);

  // The pictures are drawn from the bytes of the version on screen.
  const shownVersion = state.viewing ?? state.version;
  const saveBack = saveBackLabel(state);
  const conflict = conflictText(state);
  const place = state.source ? SOURCE_NAME[state.source.connector] : '';
  /** Sends the file back to where it came from; `overwrite` over an original that changed. */
  const sendBack = async (overwrite: boolean): Promise<boolean> => {
    const { data, error } = await chatClient.saveArtifactBack(artifact.id, overwrite);
    if (data?.savedVersion) dispatch({ type: 'savedBack', version: data.savedVersion });
    else if (data?.code === 'changed') dispatch({ type: 'saveBackConflicted' });
    else {
      dispatch({ type: 'saveBackFailed', error: error ?? 'The file could not be saved back.' });
    }
    return Boolean(data?.savedVersion);
  };
  const loadOriginals = async () => {
    const { data } = await chatClient.artifactOriginalVersions(artifact.id);
    dispatch({ type: 'originalsLoaded', versions: data?.versions ?? [] });
  };
  /** Takes the original as it is now; the file is read again when it has arrived. */
  const takeTheirs = () => settleWith(chatClient.takeArtifactOriginal(artifact.id));
  const settleWith = async (
    request: Promise<{ data: { version?: number } | null; error: string | null }>
  ) => {
    const { data, error } = await request;
    if (data?.version) await load();
    else {
      dispatch({ type: 'saveBackFailed', error: error ?? 'The file could not be brought in.' });
    }
  };
  const ready = state.status === 'ready';
  const drawn = ready && shownOutline(state)?.kind === 'slides';
  useEffect(() => {
    if (!drawn) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`${url}?version=${shownVersion}`, {
          credentials: 'same-origin',
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const buffer = await response.arrayBuffer();
        if (!cancelled) setBytes(buffer);
      } catch (error) {
        clientLogger.warn('chat/document-editor', 'the file could not be fetched', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [drawn, shownVersion, url]);

  const viewing = state.viewing;
  useEffect(() => {
    if (viewing === null) return;
    let cancelled = false;
    void chatClient.artifactOutline(artifact.id, viewing).then(({ data }) => {
      if (!cancelled && data) {
        dispatch({ type: 'versionOpened', version: viewing, outline: data.outline });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [viewing, artifact.id]);

  const loadVersions = useCallback(async () => {
    const { data } = await chatClient.artifactVersions(artifact.id);
    if (data) dispatch({ type: 'versionsLoaded', versions: data.versions });
  }, [artifact.id]);

  const restore = async () => {
    if (state.viewing === null) return;
    dispatch({ type: 'restoreSent' });
    const result = await chatClient.restoreArtifactVersion(artifact.id, state.viewing);
    if (result.error) dispatch({ type: 'restoreFailed', error: result.error });
    else await load();
  };

  // A change being saved is let land before the panel goes.
  const busy = saving(state);
  useEffect(() => {
    if (closing && !busy) onClose();
  }, [closing, busy, onClose]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.target instanceof HTMLElement) event.target.blur();
      setClosing(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!mounted) return null;
  const outline = shownOutline(state);
  const parts = shownParts(state);
  const kind = state.outline?.kind ?? 'slides';
  const question = onAsk ? askPrompt(state, (index) => `${PART_LABEL[kind]} ${index + 1}`) : null;
  const fileOpen = openComments(state, FILE_THREAD);
  return createPortal(
    <aside
      aria-label={`Editing ${state.filename}`}
      data-testid="document-editor"
      className={`fixed inset-y-0 right-0 z-40 flex w-full flex-col bg-gray-50 dark:bg-black ${fullPage ? '' : 'border-l border-gray-200 shadow-xl lg:w-(--doc-panel) dark:border-gray-800'}`}
    >
      <header className="flex items-center gap-2 border-b border-gray-200 bg-white px-3 py-2 dark:border-gray-800 dark:bg-gray-950">
        {outline ? <Badge tone={KIND_TONE[outline.kind]}>{KIND_LABEL[outline.kind]}</Badge> : null}
        <h2
          className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-900 dark:text-gray-100"
          title={state.filename}
        >
          {state.filename}
        </h2>
        {ready && state.viewing === null ? (
          <CommentButton state={state} dispatch={dispatch} thread={FILE_THREAD} name="the file" />
        ) : null}
        {ready && state.source ? (
          <OriginalVersions
            state={state}
            onOpen={loadOriginals}
            onRestore={(id) => {
              dispatch({ type: 'originalChosen' });
              void settleWith(chatClient.restoreArtifactOriginal(artifact.id, id));
            }}
          />
        ) : ready ? (
          <VersionMenu state={state} dispatch={dispatch} onOpen={loadVersions} />
        ) : null}
        {ready && state.canEdit && state.viewing === null ? (
          <>
            <IconButton
              label="Undo"
              disabled={!canUndo(state)}
              data-testid="document-editor-undo"
              onClick={() => void undo()}
            >
              <Icon path={ICONS.undo} className="h-4 w-4" />
            </IconButton>
            <IconButton
              label="Redo"
              disabled={!canRedo(state)}
              data-testid="document-editor-redo"
              onClick={redo}
            >
              <Icon path={ICONS.undo} className="h-4 w-4 -scale-x-100" />
            </IconButton>
          </>
        ) : null}
        {saveBack ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={!canSaveBack(state)}
            data-testid="document-editor-save-back"
            onClick={() => {
              dispatch({ type: 'saveBackStarted' });
              void sendBack(false);
            }}
          >
            {saveBack}
          </Button>
        ) : null}
        <DownloadLink
          href={`${url}?version=${shownVersion}`}
          filename={state.filename}
          aria-label={`Download ${state.filename}`}
          title="Download"
          className="rounded-md p-1.5 text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-900 dark:hover:text-gray-200"
        >
          <Icon path={ICONS.download} className="h-4 w-4" />
        </DownloadLink>
        <IconButton
          label="Close"
          onClick={() => {
            // What is not saved where the file lives is saved on the way out;
            // if that is refused, the editor stays to say why.
            if (!canSaveBack(state)) return setClosing(true);
            dispatch({ type: 'saveBackStarted' });
            void sendBack(false).then((saved) => {
              if (saved) setClosing(true);
            });
          }}
        >
          <Icon path={ICONS.close} className="h-4 w-4" />
        </IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3 sm:px-4">
        {state.status === 'failed' ? <Notice tone="error">{state.error}</Notice> : null}
        {conflict ? (
          <Notice
            tone="warning"
            className="mb-3 flex flex-wrap items-center gap-2"
            data-testid="document-editor-conflict"
          >
            <span className="min-w-48 flex-1">{conflict}</span>
            <Button
              size="sm"
              variant="secondary"
              disabled={state.savingBack}
              onClick={() => {
                dispatch({ type: 'originalChosen' });
                void takeTheirs();
              }}
            >
              Take the {place} version
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={state.savingBack}
              onClick={() => {
                dispatch({ type: 'overwriteChosen' });
                void sendBack(true);
              }}
            >
              Overwrite it
            </Button>
            <Button
              size="sm"
              variant="quiet"
              disabled={state.savingBack}
              onClick={() => dispatch({ type: 'conflictDismissed' })}
            >
              Not now
            </Button>
          </Notice>
        ) : null}
        {state.notice ? (
          <Notice tone="error" className="mb-3 flex items-center gap-3">
            <span className="flex-1">{state.notice}</span>
            {state.stale ? (
              <Button size="sm" variant="secondary" onClick={() => void load()}>
                Reload
              </Button>
            ) : (
              <Button
                size="sm"
                variant="quiet"
                onClick={() => dispatch({ type: 'noticeDismissed' })}
              >
                Dismiss
              </Button>
            )}
          </Notice>
        ) : null}
        {state.viewing !== null ? (
          <Notice tone="info" className="mb-3 flex items-center gap-3">
            <span className="flex-1">Version {state.viewing}</span>
            {state.canEdit ? (
              <Button
                size="sm"
                disabled={!canRestore(state)}
                onClick={() => void restore()}
                data-testid="document-editor-restore"
              >
                Restore
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => dispatch({ type: 'versionChosen', version: state.version })}
            >
              Back to current
            </Button>
          </Notice>
        ) : null}
        {state.thread !== null ? (
          <Thread
            state={state}
            dispatch={dispatch}
            calls={calls}
            thread={state.thread}
            name={threadName(state) ?? 'the file'}
          />
        ) : null}
        {question !== null && onAsk ? (
          <div className="mb-3 flex items-center gap-3 px-3 text-sm text-gray-600 dark:text-gray-400">
            <span className="flex-1">
              {state.comments?.filter((comment) => !comment.resolved).length} open
              {fileOpen > 0 ? `, ${fileOpen} on the file` : ''}
            </span>
            <Button
              size="sm"
              variant="secondary"
              data-testid="document-editor-ask"
              onClick={() => {
                onAsk(question);
                // On a phone the editor covers the chat the question went to.
                if (!window.matchMedia('(min-width: 1024px)').matches) setClosing(true);
              }}
            >
              <span className="flex items-center gap-1.5">
                <Icon path={ICONS.sparkle} className="h-4 w-4" />
                Ask in chat
              </span>
            </Button>
          </div>
        ) : null}
        {state.status === 'loading' || (state.viewing !== null && !outline) ? (
          <p className="px-3 py-6 text-sm text-gray-500">Opening…</p>
        ) : null}
        {outline?.kind === 'workbook' || outline?.kind === 'table' ? (
          <Workbook state={state} dispatch={dispatch} />
        ) : null}
        {outline?.kind === 'document' ? (
          <PartsSelection state={state} dispatch={dispatch}>
            {(chosen) => (
              <ol className="mx-auto max-w-3xl rounded-sm bg-white px-2 py-6 shadow-md sm:px-6 sm:py-10 dark:bg-gray-950">
                {parts.map((part, index) => (
                  <Block
                    key={part.id}
                    state={state}
                    dispatch={dispatch}
                    part={part}
                    number={index + 1}
                    chosen={chosen.includes(part.id)}
                  />
                ))}
              </ol>
            )}
          </PartsSelection>
        ) : null}
        {outline?.kind === 'slides' ? (
          <PartsSelection state={state} dispatch={dispatch}>
            {(chosen) => (
              <ol className="space-y-1">
                {parts.map((part, index) => (
                  <PartCard
                    key={part.id}
                    state={state}
                    dispatch={dispatch}
                    part={part}
                    number={index + 1}
                    bytes={bytes}
                    chosen={chosen.includes(part.id)}
                  />
                ))}
              </ol>
            )}
          </PartsSelection>
        ) : null}
        {outline?.kind === 'slides' && supports(state, 'add') ? (
          <div className="px-3 py-2">
            <Button
              variant="secondary"
              size="sm"
              data-testid="document-editor-add"
              onClick={() =>
                dispatch({ type: 'added', after: parts[parts.length - 1]?.id ?? null })
              }
            >
              <span className="flex items-center gap-1.5">
                <Icon path={ICONS.plus} className="h-4 w-4" />
                Add {PART_LABEL[outline.kind].toLowerCase()}
              </span>
            </Button>
          </div>
        ) : null}
      </div>
    </aside>,
    document.body
  );
}
