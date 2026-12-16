'use client';

/**
 * why: the tree is read from the checkout on the sandbox once a chat has made
 * one, and from the repository's git host on the project's branch before that,
 * so the shape of the repository is there to look at without cloning anything.
 * A change of `refreshKey` (a turn ended) reads every open folder again, since
 * that is when the checkout changes.
 *
 * why: a file the working tree no longer has (`marks` says D) is drawn as a
 * struck-through ghost row, because a live listing can only show what is still
 * on disk. A folder with a lot of uncommitted change then still reads as one
 * tree. Clicking a ghost opens its diff, the only thing left to look at. An
 * entry the host reports as gitignored is dimmed for the same reason: still
 * there, never hidden.
 *
 * why: renaming or deleting the file open in the pane needs the pane's own tab
 * state updated too, so those two ride up through `onRenamed`/`onDeleted`. The
 * root-level "New file" has no button here (the pane puts one beside its
 * "Files" heading), so it rides a ref handle (`newFile()`) rather than a prop.
 * Dropped files go through the app's upload queue (components/uploads) so the
 * title bar shows their progress.
 *
 * invariant: `.git` itself is never listed. Rows change and drops land only
 * once there is a checkout (`source === 'checkout'`); before a clone the tree
 * is the git host's own read-only view. A drop or a move lands as the
 * checkout's uncommitted change; the folders concerned are read again and
 * `onChanged` tells the pane to refresh its marks.
 */

import { codeSpaceUrl } from '@/lib/code/urls';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useReducer,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import { Icon, ICONS } from '@/components/icons';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { LoadingLine } from '@/components/skeleton';
import Modal from '@/components/modal';
import { useOptionalUploadQueue } from '@/components/uploads/upload-queue';
import { DialogFooter } from '../../chat/_components/chat-nav';
import OverflowMenu from '../../chat/_components/overflow-menu';
import { checkoutSender } from './add-files-modal';
import {
  canDownload as canDownloadIn,
  canMoveInto,
  canWrite as canWriteIn,
  deletePrompt,
  downloadLink,
  dropUpload,
  folderOf,
  ghostsFor,
  initialTree,
  markTitle,
  moveRequest,
  nameOf,
  rowIgnored,
  rowMenu,
  sizeLabel,
  submission,
  toggleReads,
  treeReducer,
  type Entry,
  type FileMark,
  type MenuAction,
  type Source,
} from './repo-tree.model';
import { fieldClass } from '@renkei/ui';

export type { FileMark } from './repo-tree.model';
export { canMoveInto } from './repo-tree.model';

export interface RepoTreeHandle {
  newFile: () => void;
}

const TREE_PATH_TYPE = 'application/x-renkei-tree-path';

function carriesFiles(transfer: DataTransfer): boolean {
  return Array.from(transfer.types).includes('Files');
}

function carriesTreePath(transfer: DataTransfer): boolean {
  return Array.from(transfer.types).includes(TREE_PATH_TYPE);
}

const RepoTree = forwardRef<
  RepoTreeHandle,
  {
    spaceId: string;
    /** invariant: a chat's worktree to show instead of the space's base clone. */
    chatId?: string | null;
    /**
     * invariant: a local code space's chat: the folder is on its owner's
     * machine (no zip to download).
     */
    local?: boolean;
    /** invariant: without it the tree is a look. */
    onOpen?: ((path: string) => void) | null;
    selected?: string | null;
    marks?: ReadonlyMap<string, FileMark>;
    refreshKey?: number;
    touch?: boolean;
    canEdit?: boolean;
    /**
     * invariant: a folder's move comes through too, with the folder's paths;
     * the pane re-points tabs under it.
     */
    onRenamed?: (from: string, to: string) => void;
    onDeleted?: (path: string) => void;
    /**
     * why: a ghost (deleted, uncommitted) row has nothing left to open, so the
     * pane shows its diff instead.
     */
    onDeletedClick?: (path: string) => void;
    onChanged?: () => void;
  }
>(function RepoTree(
  {
    spaceId,
    chatId = null,
    local = false,
    onOpen = null,
    selected = null,
    marks,
    refreshKey = 0,
    touch = false,
    canEdit = false,
    onRenamed,
    onDeleted,
    onDeletedClick,
    onChanged,
  },
  ref
) {
  const base = `${codeSpaceUrl(spaceId, chatId, { local })}/tree`;
  const filesBase = `${codeSpaceUrl(spaceId, chatId, { local })}/files`;
  const archiveBase = `${codeSpaceUrl(spaceId, chatId)}/archive`;
  const queue = useOptionalUploadQueue();
  const [state, dispatch] = useReducer(treeReducer, initialTree);
  const { listings, open, dialog, busy, dialogError, moveError } = state;
  /** invariant: '' is the root. */
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [dragging, setDragging] = useState<{ path: string; kind: Entry['kind'] } | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  const load = useCallback(
    async (path: string, quiet = false) => {
      if (!quiet) dispatch({ type: 'loading', path });
      const result = await getJson<{
        path: string;
        entries: Entry[];
        source: Source;
        branch: string;
      }>(`${base}?path=${encodeURIComponent(path)}`);
      if (result.data) {
        dispatch({
          type: 'listed',
          path,
          entries: result.data.entries,
          source: result.data.source,
        });
      } else {
        dispatch({
          type: 'listFailed',
          path,
          message: result.error ?? 'Could not list the folder.',
        });
      }
    },
    [base]
  );

  useEffect(() => {
    void load('');
  }, [load]);

  // why: a turn ended, so the folders on screen may have new files. They are
  // read again in place, without a loading flash.
  const firstRefresh = useRef(true);
  useEffect(() => {
    if (firstRefresh.current) {
      firstRefresh.current = false;
      return;
    }
    void load('', true);
    for (const [path, expanded] of Object.entries(openRef.current)) {
      if (expanded) void load(path, true);
    }
  }, [refreshKey, load]);

  const toggle = (path: string) => {
    const reads = toggleReads(state, path);
    dispatch({ type: 'toggled', path });
    if (reads) void load(path);
  };

  const reveal = useCallback(
    (folder: string) => {
      if (!folder) return;
      dispatch({ type: 'revealed', folder });
      void load(folder, true);
    },
    [load]
  );

  const canWrite = canWriteIn(state, canEdit);
  const canDownload = canDownloadIn(state);

  useImperativeHandle(ref, () => ({ newFile: () => dispatch({ type: 'newFile', folder: '' }) }));

  const submitDialog = async () => {
    if (!dialog) return;
    const plan = submission(dialog);
    if (plan.kind === 'refused') {
      dispatch({ type: 'refused', error: plan.error });
      return;
    }
    if (plan.kind === 'unchanged') {
      dispatch({ type: 'dialogClosed' });
      return;
    }
    dispatch({ type: 'sent' });
    const result =
      plan.kind === 'create'
        ? await sendJsonFull<{ path: string }>(filesBase, 'POST', plan.body)
        : await sendJsonFull<{ from: string; to: string }>(filesBase, 'PATCH', plan.body);
    if (result.error) {
      dispatch({ type: 'failed', error: result.error });
      return;
    }
    dispatch({ type: 'done', folder: plan.kind === 'create' ? plan.folder : '' });
    void load(plan.folder, true);
    if (plan.kind === 'rename') onRenamed?.(plan.body.from, plan.body.to);
  };

  const deleteEntry = async (path: string, kind: Entry['kind']) => {
    if (!window.confirm(deletePrompt(path, kind))) return;
    const result = await sendJsonFull(`${filesBase}?path=${encodeURIComponent(path)}`, 'DELETE');
    if (result.error) {
      window.alert(result.error);
      return;
    }
    void load(folderOf(path), true);
    if (kind === 'file') onDeleted?.(path);
  };

  const uploadInto = (folder: string, files: File[]) => {
    if (!queue || files.length === 0) return;
    const plan = dropUpload(
      folder,
      files.map((file) => file.name)
    );
    queue.enqueue({
      title: plan.title,
      destination: 'checkout',
      items: files.map((file, index) => {
        const path = plan.paths[index]!;
        return { file, label: path, send: checkoutSender(filesBase, path) };
      }),
      onItem: (job) => {
        if (job.status !== 'done') return;
        if (folder) reveal(folder);
        else void load('', true);
        onChanged?.();
      },
    });
  };

  const moveInto = async (path: string, folder: string) => {
    const body = moveRequest(path, folder);
    if (!body) return;
    dispatch({ type: 'moveStarted' });
    const result = await sendJsonFull<{ from: string; to: string }>(filesBase, 'PATCH', body);
    if (result.error) {
      dispatch({ type: 'moveFailed', path, error: result.error });
      return;
    }
    void load(folderOf(path), true);
    if (folder) reveal(folder);
    else void load('', true);
    onRenamed?.(body.from, body.to);
    onChanged?.();
  };

  const menuItems = (path: string, kind: 'file' | 'dir', actions: MenuAction[]) =>
    actions.map((action) => {
      switch (action) {
        case 'new-file':
          return {
            label: 'New file',
            icon: ICONS.folderPlus,
            onSelect: () => dispatch({ type: 'newFile', folder: path }),
          };
        case 'rename':
          return {
            label: 'Rename',
            icon: ICONS.pencil,
            onSelect: () => dispatch({ type: 'rename', path }),
          };
        case 'download':
          return { ...downloadLink(archiveBase, path, kind), icon: ICONS.download };
        case 'delete':
          return {
            label: 'Delete',
            icon: ICONS.trash,
            danger: true,
            onSelect: () => void deleteEntry(path, kind),
          };
      }
    });

  /** invariant: '' is the root. */
  const dropProps = (folder: string) => {
    if (!canWrite) return {};
    const accepts = (transfer: DataTransfer) =>
      carriesFiles(transfer) ||
      (carriesTreePath(transfer) && dragging !== null && canMoveInto(dragging.path, folder));
    return {
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!accepts(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = carriesFiles(event.dataTransfer) ? 'copy' : 'move';
        if (dropTarget !== folder) setDropTarget(folder);
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        // why: leaving for a child element is not leaving the target.
        const related = event.relatedTarget;
        if (related instanceof Node && event.currentTarget.contains(related)) return;
        if (dropTarget === folder) setDropTarget(null);
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        const files = Array.from(event.dataTransfer.files);
        const path = event.dataTransfer.getData(TREE_PATH_TYPE) || dragging?.path || '';
        // why: a row let go over where it already is (or over itself) is not
        // this folder's drop: left alone, it reaches the box around the tree,
        // whose target is the root.
        if (files.length === 0 && (!path || !canMoveInto(path, folder))) return;
        event.preventDefault();
        event.stopPropagation();
        setDropTarget(null);
        if (files.length > 0) {
          uploadInto(folder, files);
          return;
        }
        setDragging(null);
        void moveInto(path, folder);
      },
    };
  };

  const dragProps = (entry: Entry) => {
    if (!canWrite || (entry.kind !== 'file' && entry.kind !== 'dir')) return {};
    return {
      draggable: true,
      onDragStart: (event: DragEvent<HTMLElement>) => {
        event.dataTransfer.setData(TREE_PATH_TYPE, entry.path);
        event.dataTransfer.setData('text/plain', entry.path);
        event.dataTransfer.effectAllowed = 'move';
        setDragging({ path: entry.path, kind: entry.kind });
      },
      onDragEnd: () => {
        setDragging(null);
        setDropTarget(null);
      },
    };
  };

  const rowClass = touch ? 'min-h-10 py-1.5' : 'py-0.5';
  const dropHighlight = 'bg-blue-50 ring-1 ring-inset ring-blue-500 dark:bg-blue-950/40';

  const renderGhost = (path: string, depth: number) => {
    const indent = { paddingLeft: `${depth * 12 + 4}px` };
    const body = (
      <>
        <span className="inline-block h-3 w-3 shrink-0" />
        <Icon path={ICONS.file} className="h-3.5 w-3.5 shrink-0 text-gray-300 dark:text-gray-700" />
        <span className="min-w-0 flex-1 truncate line-through">{nameOf(path)}</span>
        <span
          className="shrink-0 text-[10px] font-semibold text-red-500 dark:text-red-400"
          title="Deleted, not committed"
        >
          D
        </span>
      </>
    );
    if (onDeletedClick) {
      return (
        <li key={`ghost:${path}`}>
          <button
            type="button"
            onClick={() => onDeletedClick(path)}
            style={indent}
            title={`${path} — deleted, not committed. See its diff.`}
            className={`flex w-full items-center gap-1.5 rounded pr-2 text-left text-xs text-gray-400 hover:bg-gray-100 dark:text-gray-600 dark:hover:bg-gray-900 ${rowClass}`}
          >
            {body}
          </button>
        </li>
      );
    }
    return (
      <li
        key={`ghost:${path}`}
        style={indent}
        title={`${path} — deleted, not committed`}
        className={`flex items-center gap-1.5 pr-2 text-xs text-gray-400 dark:text-gray-600 ${rowClass}`}
      >
        {body}
      </li>
    );
  };

  const renderEntry = (entry: Entry, depth: number, inheritedIgnored: boolean) => {
    const name = nameOf(entry.path);
    const indent = { paddingLeft: `${depth * 12 + 4}px` };
    // vendor: a directory's listing reports only its own children's ignored
    // status; inside an ignored folder the host's git query does not always
    // flag every descendant again. Inheriting from the parent makes the whole
    // subtree read as dimmed.
    const ignored = rowIgnored(inheritedIgnored, entry);
    const dimmed = ignored ? 'opacity-50' : '';
    const beingDragged = dragging?.path === entry.path ? 'opacity-40' : '';

    if (entry.kind === 'dir') {
      const expanded = open[entry.path] === true;
      const isTarget = dropTarget === entry.path;
      const dirActions = rowMenu('dir', {
        write: canWrite,
        download: canDownload,
        archive: !local,
      });
      const menu = dirActions ? (
        <OverflowMenu
          label={`More for ${name}`}
          anchored={false}
          compact
          items={menuItems(entry.path, 'dir', dirActions)}
        />
      ) : null;
      return (
        <li key={entry.path}>
          <div
            {...dropProps(entry.path)}
            {...dragProps(entry)}
            data-drop-target={isTarget ? 'true' : undefined}
            className={`flex w-full items-center gap-0.5 rounded pr-1 hover:bg-gray-100 dark:hover:bg-gray-900 ${rowClass} ${dimmed} ${beingDragged} ${isTarget ? dropHighlight : ''}`}
          >
            <button
              type="button"
              onClick={() => toggle(entry.path)}
              aria-expanded={expanded}
              style={indent}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs"
            >
              <Icon
                path={ICONS.chevron}
                className={`h-3 w-3 shrink-0 text-gray-400 transition-transform ${expanded ? 'rotate-90' : ''}`}
              />
              <Icon path={ICONS.folder} className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span className="truncate">{name}</span>
            </button>
            {menu}
          </div>
          {expanded ? <ul>{renderDir(entry.path, depth + 1, ignored)}</ul> : null}
        </li>
      );
    }

    const mark = marks?.get(entry.path) ?? null;
    const isSelected = selected === entry.path;
    const body = (
      <>
        <span className="inline-block h-3 w-3 shrink-0" />
        <Icon path={ICONS.file} className="h-3.5 w-3.5 shrink-0 text-gray-400" />
        <span className="min-w-0 flex-1 truncate">
          {name}
          {entry.kind === 'link' ? ' →' : ''}
        </span>
        {mark ? (
          <span
            className={`shrink-0 text-[10px] font-semibold ${
              mark === 'A'
                ? 'text-green-600 dark:text-green-400'
                : mark === 'D'
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-amber-600 dark:text-amber-400'
            }`}
            title={markTitle(mark)}
          >
            {mark}
          </span>
        ) : entry.sizeBytes !== null ? (
          <span className="shrink-0 text-[10px] text-gray-400">{sizeLabel(entry.sizeBytes)}</span>
        ) : null}
      </>
    );
    const fileActions = rowMenu(entry.kind, {
      write: canWrite,
      download: canDownload,
      archive: !local,
    });
    const menu = fileActions ? (
      <OverflowMenu
        label={`More for ${name}`}
        anchored={false}
        compact
        items={menuItems(entry.path, 'file', fileActions)}
      />
    ) : null;
    const fileDrop = dropProps(folderOf(entry.path));

    if (onOpen && entry.kind === 'file') {
      return (
        <li key={entry.path}>
          <div
            {...fileDrop}
            {...dragProps(entry)}
            className={`flex w-full items-center gap-0.5 rounded pr-1 ${dimmed} ${beingDragged}`}
          >
            <button
              type="button"
              onClick={() => onOpen(entry.path)}
              aria-current={isSelected ? 'true' : undefined}
              style={indent}
              title={entry.path}
              className={`flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs ${rowClass} ${
                isSelected
                  ? 'bg-blue-50 text-gray-900 dark:bg-blue-950/40 dark:text-gray-100'
                  : 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-900'
              }`}
            >
              {body}
            </button>
            {menu}
          </div>
        </li>
      );
    }
    return (
      <li
        key={entry.path}
        {...fileDrop}
        {...dragProps(entry)}
        className={`flex items-center gap-0.5 pr-1 text-xs text-gray-700 dark:text-gray-300 ${dimmed} ${beingDragged}`}
      >
        <span
          style={indent}
          className={`flex min-w-0 flex-1 items-center gap-1.5 ${rowClass}`}
          title={entry.path}
        >
          {body}
        </span>
        {menu}
      </li>
    );
  };

  const renderDir = (path: string, depth: number, inheritedIgnored = false) => {
    const listing = listings[path];
    const ghosts = ghostsFor(marks, path);
    if (!listing || listing.state === 'loading') {
      return (
        <li className="py-1 pl-2">
          <LoadingLine size="xs" />
        </li>
      );
    }
    if (listing.state === 'error') {
      return (
        <>
          <li className="py-1 pl-2 text-xs text-red-600 dark:text-red-400">{listing.message}</li>
          {ghosts.map((path) => renderGhost(path, depth))}
        </>
      );
    }
    if (listing.entries.length === 0 && ghosts.length === 0) {
      return <li className="py-1 pl-2 text-xs text-gray-400">Empty.</li>;
    }
    return (
      <>
        {listing.entries.map((entry) => renderEntry(entry, depth, inheritedIgnored))}
        {ghosts.map((path) => renderGhost(path, depth))}
      </>
    );
  };

  const rootIsTarget = dropTarget === '';

  return (
    <div
      {...dropProps('')}
      data-drop-target={rootIsTarget ? 'true' : undefined}
      // why: the root takes drops anywhere in the tree's box, including the
      // empty space under the last row.
      className={`min-h-16 rounded pb-4 ${rootIsTarget ? dropHighlight : ''}`}
    >
      <ul role="tree" aria-label="Files" className="font-mono">
        {renderDir('', 0)}
      </ul>
      {canWrite && dragging ? (
        <p className="px-2 pt-1 text-[11px] text-gray-500" role="status">
          Drop on a folder to move it there, or here for the top level.
        </p>
      ) : null}
      {moveError ? (
        <p role="alert" className="px-2 pt-1 text-xs text-red-600 dark:text-red-400">
          {moveError}
        </p>
      ) : null}
      {dialog ? (
        <Modal
          title={dialog.kind === 'new-file' ? 'New file' : 'Rename'}
          onClose={() => dispatch({ type: 'dialogClosed' })}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submitDialog();
            }}
            className="space-y-3"
          >
            {dialog.kind === 'new-file' && dialog.folder ? (
              <p className="truncate font-mono text-xs text-gray-500">{dialog.folder}/</p>
            ) : null}
            <input
              autoFocus
              aria-label={dialog.kind === 'new-file' ? 'File name' : 'New name'}
              value={dialog.name}
              onChange={(event) => dispatch({ type: 'nameChanged', name: event.target.value })}
              maxLength={255}
              className={`${fieldClass('sm')} font-mono`}
            />
            {dialog.kind === 'new-file' ? (
              <p className="text-xs text-gray-500">
                Missing folders in the path are created for you. End the name with “/” to create a
                folder instead of a file — e.g. “some_dir/”.
              </p>
            ) : null}
            <DialogFooter
              busy={busy}
              error={dialogError}
              label={dialog.kind === 'new-file' ? 'Create' : 'Rename'}
              onCancel={() => dispatch({ type: 'dialogClosed' })}
            />
          </form>
        </Modal>
      ) : null}
    </div>
  );
});

export default RepoTree;
