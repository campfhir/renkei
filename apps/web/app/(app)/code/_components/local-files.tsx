'use client';

/**
 * A local code space's Files tab: the space's folder on the person's
 * own machine as a tree, a file open in the editor, and Save writing it
 * back there with a spinner while it goes. The folder is read through the
 * machine's line (lib/code/local/files.ts), and read again when the CLI
 * says it changed (the files watch). What the tab decides is
 * local-files.model.ts; this makes the calls and draws it.
 */
import { useCallback, useEffect, useReducer, useRef } from 'react';
import { asRecord, isString } from '@renkei/guards';
import { Button } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import { Spinner } from '@/components/skeleton';
import { reportFetchFailure } from '@/lib/fetch-json';
import { languageForPath } from '@/lib/code/language';
import { parseFile, parseListing, parseWritten } from '@/lib/code/local/files-parse';
import { subscribeFilesWatch } from '@/lib/code/local/files-watch-client';
import { useMediaQuery } from '@/lib/use-media-query';
import CodeEditor from './code-editor';
import {
  canEdit,
  canSave,
  emptyNotice,
  filesReducer,
  foldersToRefresh,
  initialFilesState,
  isDirty,
  saveRequest,
  statusLine,
  treeRows,
  type FilesState,
  type Machine,
} from './local-files.model';

type Answer =
  { ok: true; text: string } | { ok: false; status: number; code: string; error: string };

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function call(url: string, init?: RequestInit): Promise<Answer> {
  const method = init?.method ?? 'GET';
  try {
    const response = await fetch(url, init);
    const text = await response.text();
    if (response.ok) return { ok: true, text };
    const body = asRecord(json(text));
    const error = isString(body.error) ? body.error : `Request failed (${response.status})`;
    const code = isString(body.code) ? body.code : '';
    // A file changed there, or the machine gone, is the tab's to say, not a failure.
    if (code !== 'conflict' && code !== 'machine-offline')
      reportFetchFailure(method, url, response.status, error);
    return { ok: false, status: response.status, code, error };
  } catch (cause) {
    reportFetchFailure(method, url, 0, 'Could not reach the server', cause);
    return { ok: false, status: 0, code: '', error: 'Could not reach the server' };
  }
}

export const STATUS_TONES = {
  busy: 'text-gray-600 dark:text-gray-300',
  warn: 'text-amber-800 dark:text-amber-300',
  error: 'text-red-700 dark:text-red-400',
  quiet: 'text-gray-500 dark:text-gray-400',
} as const;

/**
 * The folder's state and the calls that change it: a listing, a read, a
 * save, and the watch that reads again what changed on the machine. The
 * space page's Files tab and a local chat's Files pane (local-files-pane.tsx)
 * draw it each their own way.
 */
export function useLocalFiles(spaceId: string, machine: Machine | null) {
  const [state, dispatch] = useReducer(filesReducer, machine, initialFilesState);
  // The handlers read the state as it is when they run, not as it was drawn.
  const latest = useRef<FilesState>(state);
  useEffect(() => {
    latest.current = state;
  }, [state]);
  const base = `/api/code/local/spaces/${spaceId}/files`;

  const list = useCallback(
    async (path: string) => {
      dispatch({ type: 'folderLoading', path });
      const answer = await call(`${base}?path=${encodeURIComponent(path)}`);
      const entries = answer.ok ? parseListing(answer.text) : null;
      if (entries) dispatch({ type: 'folderListed', path, entries });
      else
        dispatch({
          type: 'folderFailed',
          path,
          message: answer.ok ? 'Unreadable answer' : answer.error,
        });
    },
    [base]
  );

  const read = useCallback(
    (path: string) => call(`${base}/content?path=${encodeURIComponent(path)}`),
    [base]
  );

  const open = useCallback(
    async (path: string) => {
      dispatch({ type: 'fileOpening', path });
      const answer = await read(path);
      const file = answer.ok ? parseFile(answer.text) : null;
      if (file) dispatch({ type: 'fileRead', path, read: file });
      else
        dispatch({
          type: 'fileFailed',
          path,
          message: answer.ok ? 'Unreadable answer' : answer.error,
        });
    },
    [read]
  );

  const save = useCallback(
    async (anyway: boolean) => {
      const request = saveRequest(latest.current, { anyway });
      if (!request) return;
      dispatch({ type: 'saveSent', content: request.content });
      const answer = await call(`${base}/content`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      });
      const written = answer.ok ? parseWritten(answer.text) : null;
      if (written) {
        dispatch({ type: 'saved', sha256: written.sha256, at: Date.now() });
        return;
      }
      if (!answer.ok && answer.code === 'conflict') {
        // Changed on the machine: what is there now is what "Save anyway" replaces.
        const now = await read(request.path);
        const disk = now.ok ? parseFile(now.text) : null;
        dispatch({ type: 'saveConflict', message: answer.error, diskSha256: disk?.sha256 ?? null });
        return;
      }
      dispatch({ type: 'saveFailed', message: answer.ok ? 'Unreadable answer' : answer.error });
    },
    [base, read]
  );

  const reload = useCallback(() => {
    const file = latest.current.file;
    if (file) void open(file.path);
  }, [open]);

  // The machine as the watch says, and what changed in its folder.
  useEffect(
    () =>
      subscribeFilesWatch(spaceId, (event) => {
        if (event.type === 'machine') {
          const was = latest.current.machine?.connected === true;
          dispatch({ type: 'machineSeen', machine: event.machine });
          if (event.machine?.connected && !was) void list('');
          return;
        }
        for (const path of foldersToRefresh(latest.current)) void list(path);
        const file = latest.current.file;
        if (file?.state === 'ready') {
          void read(file.path).then((answer) => {
            const now = answer.ok ? parseFile(answer.text) : null;
            if (now) dispatch({ type: 'fileRefreshed', path: file.path, read: now });
          });
        }
      }),
    [spaceId, list, read]
  );

  // Connected when the page was drawn: the watch's first word changes nothing, so read now.
  useEffect(() => {
    if (machine?.connected) void list('');
  }, [machine?.connected, list]);

  const toggle = useCallback(
    (path: string, open: boolean) => {
      dispatch({ type: 'folderToggled', path });
      if (!open && latest.current.listings[path]?.state !== 'ready') void list(path);
    },
    [list]
  );

  return { state, dispatch, open, save, reload, toggle };
}

export type LocalFilesHandle = ReturnType<typeof useLocalFiles>;

/** The folder as a tree, or what stands in its place: who is away, a spinner, why not. */
export function LocalTree({
  files,
  onOpen,
  className,
}: {
  files: LocalFilesHandle;
  /** A file pressed in the tree; folders open and close in place. */
  onOpen: (path: string) => void;
  className: string;
}) {
  const { state, toggle } = files;
  const notice = emptyNotice(state);
  const rows = treeRows(state);
  const root = state.listings[''];
  const file = state.file;
  return (
    <nav aria-label="Space files" className={className}>
      {notice ? (
        <p
          className="px-3 py-2 text-xs text-gray-600 dark:text-gray-400"
          data-testid="local-files-notice"
        >
          {notice}
        </p>
      ) : root?.state === 'error' ? (
        <p className="px-3 py-2 text-xs text-red-700 dark:text-red-400">{root.message}</p>
      ) : root?.state !== 'ready' ? (
        <p className="flex items-center gap-2 px-3 py-2 text-xs text-gray-500">
          <Spinner /> Reading the folder…
        </p>
      ) : rows.length === 0 ? (
        <p className="px-3 py-2 text-xs text-gray-500">The folder is empty.</p>
      ) : (
        <ul role="tree">
          {rows.map((row) => (
            <li
              key={row.path}
              role="treeitem"
              aria-expanded={row.kind === 'dir' ? row.open : undefined}
              aria-selected={file?.path === row.path}
            >
              <button
                type="button"
                className={`flex w-full items-center gap-1.5 py-0.5 pr-2 text-left hover:bg-gray-100 dark:hover:bg-gray-800 ${
                  file?.path === row.path ? 'bg-blue-50 font-medium dark:bg-blue-950/40' : ''
                }`}
                style={{ paddingLeft: `${0.75 + row.depth}rem` }}
                onClick={() => {
                  if (row.kind === 'dir') toggle(row.path, row.open);
                  else onOpen(row.path);
                }}
              >
                <Icon
                  path={row.kind === 'dir' ? ICONS.folder : ICONS.file}
                  className="h-3.5 w-3.5 shrink-0 text-gray-500"
                />
                <span className="truncate">{row.name}</span>
              </button>
              {row.note ? (
                <p
                  className="py-0.5 text-xs text-gray-500"
                  style={{ paddingLeft: `${1.75 + row.depth}rem` }}
                >
                  {row.note}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}

export default function LocalFiles({
  spaceId,
  machine,
}: {
  spaceId: string;
  /** The viewer's machine as the page was rendered; the watch keeps it current. */
  machine: Machine | null;
}) {
  const files = useLocalFiles(spaceId, machine);
  const { state, dispatch, open, save, reload } = files;
  const touch = useMediaQuery('(pointer: coarse)');
  const file = state.file;
  const status = statusLine(state);
  const editable = canEdit(state);

  return (
    <section className="flex min-h-[28rem] flex-col gap-3 md:flex-row" data-testid="local-files">
      <LocalTree
        files={files}
        onOpen={(path) => void open(path)}
        className="max-h-80 shrink-0 overflow-auto rounded-lg border border-gray-200 py-1 text-sm md:max-h-[40rem] md:w-72 dark:border-gray-800"
      />
      <div className="flex min-h-[24rem] min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 dark:border-gray-800">
        {file === null ? (
          <p className="p-3 text-sm text-gray-500">Pick a file to open it.</p>
        ) : (
          <>
            <header className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-3 py-1.5 dark:border-gray-800">
              <code className="min-w-0 flex-1 truncate text-xs" data-testid="local-files-path">
                {file.path}
                {isDirty(file) ? ' •' : ''}
              </code>
              {file.state === 'ready' && file.changedOnDisk ? (
                <>
                  <Button size="sm" variant="secondary" onClick={reload}>
                    Reload
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={!canSave(state, { anyway: true })}
                    onClick={() => void save(true)}
                  >
                    Save anyway
                  </Button>
                </>
              ) : (
                <Button size="sm" disabled={!canSave(state)} onClick={() => void save(false)}>
                  Save
                </Button>
              )}
            </header>
            {status ? (
              <p
                className={`flex items-center gap-2 border-b border-gray-200 px-3 py-1 text-xs dark:border-gray-800 ${STATUS_TONES[status.tone]}`}
                role={status.tone === 'error' || status.tone === 'warn' ? 'alert' : 'status'}
                data-testid="local-files-status"
              >
                {status.tone === 'busy' ? <Spinner /> : null}
                {status.text}
              </p>
            ) : null}
            <div className="min-h-0 flex-1">
              {file.state === 'loading' ? (
                <p className="flex items-center gap-2 p-3 text-xs text-gray-500">
                  <Spinner /> Reading {file.path}…
                </p>
              ) : file.state === 'error' ? (
                <p className="p-3 text-sm text-red-700 dark:text-red-400">{file.message}</p>
              ) : file.binary || file.tooLarge ? null : (
                <CodeEditor
                  path={file.path}
                  language={languageForPath(file.path)}
                  value={file.draft}
                  readOnly={!editable}
                  touch={touch}
                  lsp={null}
                  onChange={(text) => dispatch({ type: 'edited', text })}
                  onSave={() => void save(false)}
                />
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
