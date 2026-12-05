'use client';

/**
 * The code pane: the repository's checkout beside the chat (a column
 * about 70% of the chat page's main column) or under its title bar as
 * the Code tab on a narrow one — the same pane in two layouts, its
 * state in use-code-pane.ts so it survives the move between them.
 *
 * Beside the chat: a header with the file tree's toggle, the open files
 * as tabs, Save, Commit with the count of changed files, and a close;
 * a rail with the checkout's branch above the file tree — "New file" sits
 * inline with the tree's own heading rather than as a button of its own
 * — the editor; and a status line saying the one thing that matters —
 * saved to the checkout but not committed, or unsaved. As a tab: the
 * rail's content full width with Commit along the bottom, and a file
 * opened over it with Save above the keyboard. What the working tree has
 * changed is marks (M/A/D) in the tree itself, not a list of its own —
 * every read and write goes through the same routes the chat's tools'
 * work is seen through, so what is here is what the chat sees.
 */

import { codeProjectUrl } from '@/lib/code/urls';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import Modal from '@/components/modal';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { Icon, ICONS } from '@/components/icons';
import { LoadingLine } from '@/components/skeleton';
import { sendJsonFull } from '@/lib/fetch-json';
import { useFloating } from '@/lib/floating';
import type { ChatNote } from '@/lib/code/note-text';
import { unifiedDiff } from '@/lib/code/text-diff';
import { codeExtensions, languageLabel } from '@/lib/chat/code-languages';
import { codeText, useCodeTokens } from '@/components/code-tokens';
import { isNotebookPath } from '@/lib/code/notebook';
import CodeEditor from './code-editor';
import CommitDialog, { FileDiffInline } from './commit-dialog';
import DiffView, { Counts } from './diff-view';
import NotebookView from './notebook-view';
import RepoTree, { type FileMark, type RepoTreeHandle } from './repo-tree';
import TransfersPanel from '@/app/(app)/chat/_components/transfers-panel';
import type { CodePaneFile, CodePaneHandle } from './use-code-pane';
import type { LanguageServersHandle, LanguageServerStatus } from './use-language-servers';
import {
  buttonClass,
  countClass,
  iconButtonClass,
  menuClass,
  menuItemClass,
  useMenu,
} from '@renkei/ui';
import {
  TREE_DEFAULT_PX,
  TREE_MAX_PX,
  TREE_MIN_PX,
  clampTreeWidth,
  readTreeWidth,
  tabsOverflow,
  widthFromKey,
  widthFromPointer,
} from './pane-layout.model';

const TREE_KEY = 'code-pane:tree';
const TREE_WIDTH_KEY = 'code-pane:tree-width';

function nameOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? path : path.slice(index + 1);
}

function folderOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

const headerButton = `${buttonClass('secondary', 'sm')} flex h-8 items-center gap-1.5`;
const primaryButton = `${buttonClass('primary', 'sm')} flex h-8 items-center gap-1.5`;
const iconButton =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-900 dark:hover:text-gray-200';

export default function CodePane({
  projectId,
  chatId,
  pane,
  layout,
  touch,
  canEdit,
  chatPaths,
  personName,
  refreshKey,
  backHref = null,
  onNote,
  onAsk,
  onClose,
}: {
  projectId: string;
  /** The chat whose worktree the pane shows and edits. */
  chatId: string;
  pane: CodePaneHandle;
  /** Beside the chat, or the Code tab. */
  layout: 'split' | 'tab';
  /** A touch screen: the text area instead of Monaco, taller rows. */
  touch: boolean;
  /** The person may save and commit (the chat's owner and an editor of the project). */
  canEdit: boolean;
  /** Files the chat's tools wrote in this chat, for the commit dialog's tags. */
  chatPaths: ReadonlySet<string>;
  personName: string | null;
  /** Bumped when a turn ends; the tree reads its open folders again. */
  refreshKey: number;
  /**
   * The way back to the project, when the pane is the page's left edge
   * (beside the chat): the arrow belongs at the far left of the page,
   * not in the middle of it, so the chat's title bar hands it over.
   */
  backHref?: string | null;
  onNote: (note: ChatNote) => void;
  onAsk: ((text: string) => Promise<boolean>) | null;
  /** Close the pane (beside the chat only). */
  onClose: () => void;
}) {
  const base = codeProjectUrl(projectId, chatId);
  const repoTreeRef = useRef<RepoTreeHandle>(null);
  const newFileAnchor = useCoachAnchor('code-tree-new-file');
  const [treeOpen, setTreeOpen] = useState(true);
  const [showList, setShowList] = useState(pane.active === null);
  const [commitOpen, setCommitOpen] = useState(false);
  const [diffFor, setDiffFor] = useState<string | null>(null);
  const [compareFor, setCompareFor] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const tabListRef = useRef<HTMLDivElement>(null);
  const tabMenuButtonRef = useRef<HTMLButtonElement>(null);
  const tabMenuRef = useRef<HTMLDivElement>(null);
  const [treeWidth, setTreeWidth] = useState(TREE_DEFAULT_PX);
  // The pane's width as last measured; the tree gives way when it is narrow.
  const [bodyWidth, setBodyWidth] = useState<number | null>(null);
  const [tabsCrowded, setTabsCrowded] = useState(false);
  const [tabMenuOpen, setTabMenuOpen] = useState(false);
  const closeTabMenu = useCallback(() => {
    // From the keyboard, the focus goes back to the button that opened it.
    if (tabMenuRef.current?.contains(document.activeElement)) tabMenuButtonRef.current?.focus();
    setTabMenuOpen(false);
  }, []);
  // The menu is drawn on the page body, not in the header, so it can lie over
  // the editor or the app's sidebar, whichever has room to the viewport's edge.
  useMenu(tabMenuOpen, tabMenuRef, closeTabMenu);
  const tabMenuBox = useFloating(tabMenuOpen, tabMenuButtonRef, tabMenuRef, { align: 'start' });
  const shownTreeWidth = clampTreeWidth(treeWidth, bodyWidth);

  useEffect(() => {
    try {
      setTreeOpen(localStorage.getItem(TREE_KEY) !== 'closed');
      setTreeWidth(readTreeWidth(localStorage.getItem(TREE_WIDTH_KEY)));
    } catch {
      // Left open, at its usual width.
    }
  }, []);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const measure = () => setBodyWidth(body.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [layout]);

  // Whether the open files' tabs still fit their row.
  useEffect(() => {
    const list = tabListRef.current;
    if (!list) return;
    const measure = () => setTabsCrowded(tabsOverflow(list.scrollWidth, list.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [layout, pane.tabs, pane.dirtyPaths.length]);

  // The active tab stays in view, however it was reached.
  useEffect(() => {
    tabListRef.current
      ?.querySelector('[role="tab"][aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [pane.active, pane.tabs.length]);

  const startTreeResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const body = bodyRef.current;
    if (!body) return;
    event.preventDefault();
    const rect = body.getBoundingClientRect();
    let next = shownTreeWidth;
    const move = (moveEvent: PointerEvent) => {
      next = widthFromPointer(moveEvent.clientX, rect.left, rect.width);
      setTreeWidth(next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      saveTreeWidth(next);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const saveTreeWidth = (width: number) => {
    try {
      localStorage.setItem(TREE_WIDTH_KEY, String(width));
    } catch {
      // Not remembered, then.
    }
  };
  const resizeTreeByKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (bodyWidth === null) return;
    const next = widthFromKey(event.key, event.shiftKey, shownTreeWidth, bodyWidth);
    if (next === null) return;
    event.preventDefault();
    setTreeWidth(next);
    saveTreeWidth(next);
  };
  const toggleTree = () => {
    setTreeOpen((open) => {
      try {
        localStorage.setItem(TREE_KEY, open ? 'closed' : 'open');
      } catch {
        // Not remembered, then.
      }
      return !open;
    });
  };

  const marks = useMemo(() => {
    const map = new Map<string, FileMark>();
    for (const file of pane.changed) {
      map.set(file.path, file.status === 'untracked' ? 'A' : file.status === 'deleted' ? 'D' : 'M');
    }
    return map;
  }, [pane.changed]);

  const active = pane.active ? (pane.files[pane.active] ?? null) : null;
  const dirty = new Set(pane.dirtyPaths);
  const activeDirty = active ? dirty.has(active.path) : false;
  const totals = pane.changed.reduce(
    (sum, file) => ({ added: sum.added + file.added, deleted: sum.deleted + file.deleted }),
    { added: 0, deleted: 0 }
  );

  const openFile = (path: string) => {
    pane.open(path);
    setShowList(false);
  };

  // The tree renamed or deleted a file that happened to be open: the tab
  // it was in no longer points at anything real, so close it (and for a
  // rename, open the file at its new path in its place) rather than
  // leaving a stale tab showing text that no longer lives there.
  const renamedOpen = (from: string, to: string) => {
    for (const tab of pane.tabs) {
      if (tab === from) {
        pane.close(tab);
        pane.open(to);
      } else if (tab.startsWith(`${from}/`)) {
        // A folder moved: every open file under it moved with it.
        pane.close(tab);
        pane.open(`${to}${tab.slice(from.length)}`);
      }
    }
    pane.refresh();
  };
  const deletedOpen = (path: string) => {
    if (pane.tabs.includes(path)) pane.close(path);
    pane.refresh();
  };

  const renameActive = async () => {
    if (!active) return;
    const currentName = nameOf(active.path);
    const nextName = window.prompt('Rename to:', currentName);
    const trimmed = nextName?.trim();
    if (!trimmed || trimmed === currentName) return;
    const folder = folderOf(active.path);
    const to = folder ? `${folder}/${trimmed}` : trimmed;
    const result = await sendJsonFull<{ from: string; to: string }>(`${base}/files`, 'PATCH', {
      from: active.path,
      to,
    });
    if (result.error) {
      window.alert(result.error);
      return;
    }
    pane.close(active.path);
    pane.open(to);
    pane.refresh();
  };

  const deleteActive = async () => {
    if (!active) return;
    if (!window.confirm(`Delete “${nameOf(active.path)}”? This can't be undone.`)) return;
    const result = await sendJsonFull(
      `${base}/files?path=${encodeURIComponent(active.path)}`,
      'DELETE'
    );
    if (result.error) {
      window.alert(result.error);
      return;
    }
    pane.close(active.path);
    pane.refresh();
  };

  const commitButton = (
    <button
      type="button"
      onClick={() => setCommitOpen(true)}
      disabled={!canEdit || !pane.available || pane.changed.length === 0}
      title={
        !pane.available
          ? 'There is no checkout to commit in yet.'
          : pane.changed.length === 0
            ? 'The working tree is clean.'
            : 'Commit the working tree’s changes'
      }
      className={
        layout === 'tab' ? `${primaryButton} h-11 flex-1 justify-center text-sm` : headerButton
      }
    >
      <Icon path={ICONS.gitCommit} className="h-4 w-4" />
      Commit
      {pane.changed.length > 0 ? (
        <span className={countClass('neutral')}>{pane.changed.length}</span>
      ) : null}
    </button>
  );

  const saveButtons = active && active.state === 'ready' && active.editable && canEdit && (
    <>
      <button
        type="button"
        onClick={() => pane.discard(active.path)}
        disabled={!activeDirty || active.saving}
        className={layout === 'tab' ? `${headerButton} h-11 px-4 text-sm` : headerButton}
      >
        Discard
      </button>
      <button
        type="button"
        onClick={() => void pane.save(active.path)}
        disabled={!activeDirty || active.saving}
        title="Save to the checkout (⌘S)"
        className={
          layout === 'tab' ? `${primaryButton} h-11 flex-1 justify-center text-sm` : primaryButton
        }
      >
        {active.saving ? 'Saving…' : layout === 'tab' ? 'Save to checkout' : 'Save'}
      </button>
    </>
  );

  const rail = (
    <div className={layout === 'tab' ? 'px-2 py-3' : 'p-2'}>
      {pane.branch ? (
        <h3
          data-testid="pane-branch"
          className="mb-1 flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500"
        >
          <Icon path={ICONS.gitBranch} className="h-3 w-3 shrink-0" />
          <span className="truncate font-mono normal-case tracking-normal">{pane.branch}</span>
        </h3>
      ) : null}
      {/* Large files on their way into this checkout; nothing when there are none. */}
      <div className="mb-2 empty:hidden">
        <TransfersPanel
          source={`/api/transfers?projectId=${encodeURIComponent(projectId)}`}
          refreshKey={refreshKey}
        />
      </div>
      <h3 className="mb-1 flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
        <span className="flex-1">Files</span>
        {canEdit && pane.available ? (
          <button
            type="button"
            onClick={() => repoTreeRef.current?.newFile()}
            {...newFileAnchor}
            className="flex items-center gap-1 text-[11px] font-medium normal-case tracking-normal text-blue-600 hover:underline dark:text-blue-400"
          >
            <Icon path={ICONS.plus} className="h-3 w-3" />
            New file
          </button>
        ) : null}
      </h3>
      <RepoTree
        ref={repoTreeRef}
        projectId={projectId}
        chatId={chatId}
        onOpen={openFile}
        selected={pane.active}
        marks={marks}
        refreshKey={refreshKey}
        touch={touch}
        canEdit={canEdit}
        onRenamed={renamedOpen}
        onDeleted={deletedOpen}
        onDeletedClick={setDiffFor}
        onChanged={pane.refresh}
      />
    </div>
  );

  const editor = active ? (
    <FileBody
      lsp={pane.lsp}
      file={active}
      place={pane.place?.path === active.path ? pane.place : null}
      touch={touch}
      canEdit={canEdit}
      notebookKernelUrl={`${base}/notebook/kernel`}
      onChange={(text) => pane.setText(active.path, text)}
      onSave={() => void pane.save(active.path)}
      onCompare={() => setCompareFor(active.path)}
      onReloadTheirs={() => pane.reloadTheirs(active.path)}
      onKeepMine={() => void pane.save(active.path, { force: true })}
    />
  ) : (
    <div className="flex h-full items-center justify-center p-6 text-center text-sm text-gray-500">
      <p>
        Pick a file to read it here.
        {canEdit ? ' Edit it, save to the checkout, and commit when it is ready.' : ''}
      </p>
    </div>
  );

  const modals = (
    <>
      {commitOpen ? (
        <CommitDialog
          base={base}
          changed={pane.changed}
          branch={pane.branch}
          dirtyPaths={pane.dirtyPaths}
          editedHere={pane.editedHere}
          chatPaths={chatPaths}
          personName={personName}
          onClose={() => {
            setCommitOpen(false);
            pane.refresh();
          }}
          onSaveAll={pane.saveAll}
          onNote={onNote}
          onAsk={onAsk}
        />
      ) : null}
      {diffFor ? (
        <Modal title={`Changes to ${nameOf(diffFor)}`} onClose={() => setDiffFor(null)} size="wide">
          <p className="mb-2 truncate font-mono text-xs text-gray-500">{diffFor}</p>
          <div className="max-h-[70vh] overflow-y-auto">
            <FileDiffInline base={base} path={diffFor} />
          </div>
        </Modal>
      ) : null}
      {compareFor && pane.files[compareFor]?.conflict ? (
        <CompareModal file={pane.files[compareFor]} onClose={() => setCompareFor(null)} />
      ) : null}
    </>
  );

  if (layout === 'tab') {
    if (showList || !active) {
      return (
        <div className="flex h-full min-h-0 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto">{rail}</div>
          {canEdit ? (
            <div className="flex gap-2 border-t border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-800 dark:bg-gray-900">
              {commitButton}
            </div>
          ) : null}
          {modals}
        </div>
      );
    }
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex h-11 shrink-0 items-center gap-1 border-b border-gray-200 bg-gray-50 pr-2 dark:border-gray-800 dark:bg-gray-900">
          <button
            type="button"
            onClick={() => setShowList(true)}
            aria-label="Back to files"
            className={`${iconButton} h-10 w-10`}
          >
            <Icon path={ICONS.chevronLeft} className="h-5 w-5" />
          </button>
          <span className="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-xs">
            {activeDirty ? <Dot /> : null}
            <span className="truncate">
              <span className="text-gray-400">
                {folderOf(active.path) ? `${folderOf(active.path)}/` : ''}
              </span>
              {nameOf(active.path)}
            </span>
          </span>
          {marks.has(active.path) ? (
            <button type="button" onClick={() => setDiffFor(active.path)} className={headerButton}>
              Diff
            </button>
          ) : null}
          {canEdit && active.source === 'checkout' ? (
            <>
              <button
                type="button"
                onClick={() => void renameActive()}
                aria-label={`Rename ${nameOf(active.path)}`}
                title="Rename"
                className={iconButton}
              >
                <Icon path={ICONS.pencil} className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => void deleteActive()}
                aria-label={`Delete ${nameOf(active.path)}`}
                title="Delete"
                className={`${iconButton} hover:text-red-600 dark:hover:text-red-400`}
              >
                <Icon path={ICONS.trash} className="h-4 w-4" />
              </button>
            </>
          ) : null}
        </div>
        <div className="min-h-0 flex-1">{editor}</div>
        {active.state === 'ready' && active.editable && canEdit ? (
          <div className="flex gap-2 border-t border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-800 dark:bg-gray-900">
            {saveButtons}
          </div>
        ) : null}
        {modals}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-stretch border-b border-gray-200 dark:border-gray-800">
        {backHref ? (
          <Link
            href={backHref}
            aria-label="Back to project"
            title="Back to the project"
            className="flex w-10 shrink-0 items-center justify-center border-r border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:border-gray-800 dark:hover:bg-gray-900 dark:hover:text-gray-200"
          >
            <Icon path={ICONS.chevronLeft} className="h-5 w-5" />
          </Link>
        ) : null}
        <button
          type="button"
          onClick={toggleTree}
          aria-label={treeOpen ? 'Hide the file tree' : 'Show the file tree'}
          aria-pressed={treeOpen}
          className="flex w-10 shrink-0 items-center justify-center text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-900 dark:hover:text-gray-200"
        >
          <Icon path={ICONS.layers} className="h-4 w-4" />
        </button>
        <div
          ref={tabListRef}
          role="tablist"
          aria-label="Open files"
          className="flex min-w-0 flex-1 overflow-x-auto"
        >
          {pane.tabs.map((path) => {
            const isActive = pane.active === path;
            return (
              <div
                key={path}
                role="tab"
                aria-selected={isActive}
                className={`flex shrink-0 items-center gap-1.5 border-r border-gray-200 pl-3 pr-1 font-mono text-xs dark:border-gray-800 ${
                  isActive
                    ? 'border-b-2 border-b-blue-600 text-gray-900 dark:text-gray-100'
                    : 'text-gray-500 hover:bg-gray-50 dark:hover:bg-gray-900'
                }`}
              >
                <button
                  type="button"
                  onClick={() => pane.activate(path)}
                  title={path}
                  className="flex h-full items-center gap-1.5"
                >
                  {dirty.has(path) ? <Dot /> : null}
                  <span>{nameOf(path)}</span>
                  {folderOf(path) ? (
                    <span className="max-w-32 truncate text-gray-400">{folderOf(path)}</span>
                  ) : null}
                </button>
                <button
                  type="button"
                  onClick={() => pane.close(path)}
                  aria-label={`Close ${nameOf(path)}`}
                  className={iconButtonClass('sm')}
                >
                  <Icon path={ICONS.close} className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
        {tabsCrowded ? (
          <div className="flex shrink-0 items-center border-l border-gray-200 dark:border-gray-800">
            <button
              ref={tabMenuButtonRef}
              type="button"
              onClick={() => (tabMenuOpen ? closeTabMenu() : setTabMenuOpen(true))}
              // The menu's outside-press handler would close it on this press
              // and the click would open it again; the click alone decides.
              onMouseDown={(event) => event.nativeEvent.stopImmediatePropagation()}
              aria-haspopup="menu"
              aria-expanded={tabMenuOpen}
              aria-label={`All open files (${pane.tabs.length})`}
              title="All open files"
              className={`${iconButton} h-full w-9 rounded-none`}
            >
              <Icon path={ICONS.chevron} className="h-4 w-4 rotate-90" />
            </button>
            {tabMenuOpen && typeof document !== 'undefined'
              ? createPortal(
                  <div
                    ref={tabMenuRef}
                    role="menu"
                    aria-label="Open files"
                    data-placement={tabMenuBox?.placement}
                    style={{
                      position: 'fixed',
                      top: tabMenuBox?.top ?? 0,
                      left: tabMenuBox?.left ?? 0,
                      maxHeight: tabMenuBox ? Math.min(tabMenuBox.maxHeight, 320) : 320,
                      visibility: tabMenuBox ? 'visible' : 'hidden',
                    }}
                    // z-40: over the page, under the dialogs' z-50.
                    className={`${menuClass()} z-40 w-72 max-w-[90vw] overflow-y-auto p-1 text-sm`}
                  >
                    {pane.tabs.map((path) => (
                      <button
                        key={path}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          pane.activate(path);
                          setTabMenuOpen(false);
                        }}
                        title={path}
                        className={`${menuItemClass()} flex items-center gap-2 font-mono text-xs ${
                          pane.active === path ? 'font-semibold' : ''
                        }`}
                      >
                        {dirty.has(path) ? <Dot /> : null}
                        <span className="truncate">{path}</span>
                      </button>
                    ))}
                  </div>,
                  document.body
                )
              : null}
          </div>
        ) : null}
        <div className="flex shrink-0 items-center gap-2 px-2">
          {pane.dirtyPaths.length > 0 ? (
            <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              {pane.dirtyPaths.length} unsaved
            </span>
          ) : null}
          {active && marks.has(active.path) ? (
            <button type="button" onClick={() => setDiffFor(active.path)} className={headerButton}>
              <Icon path={ICONS.diff} className="h-3.5 w-3.5" />
              Diff
            </button>
          ) : null}
          {active && canEdit && active.source === 'checkout' ? (
            <>
              <button
                type="button"
                onClick={() => void renameActive()}
                aria-label={`Rename ${nameOf(active.path)}`}
                title="Rename"
                className={iconButton}
              >
                <Icon path={ICONS.pencil} className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => void deleteActive()}
                aria-label={`Delete ${nameOf(active.path)}`}
                title="Delete"
                className={`${iconButton} hover:text-red-600 dark:hover:text-red-400`}
              >
                <Icon path={ICONS.trash} className="h-4 w-4" />
              </button>
            </>
          ) : null}
          {saveButtons}
          {canEdit ? commitButton : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close the code pane"
            className={iconButton}
          >
            <Icon path={ICONS.close} className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div ref={bodyRef} className="flex min-h-0 flex-1">
        {treeOpen ? (
          <>
            <div
              data-testid="pane-tree"
              style={{ width: shownTreeWidth }}
              className="shrink-0 overflow-y-auto"
            >
              {rail}
            </div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the file tree"
              aria-valuemin={TREE_MIN_PX}
              aria-valuemax={TREE_MAX_PX}
              aria-valuenow={shownTreeWidth}
              tabIndex={0}
              onPointerDown={startTreeResize}
              onKeyDown={resizeTreeByKey}
              className="w-1 shrink-0 cursor-col-resize border-r border-gray-200 hover:bg-blue-400 focus-visible:bg-blue-400 focus-visible:outline-none dark:border-gray-800 dark:hover:bg-blue-600 dark:focus-visible:bg-blue-600"
            />
          </>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">{editor}</div>
          <div className="flex h-7 shrink-0 items-center gap-4 border-t border-gray-200 bg-gray-50 px-3 text-[11px] text-gray-500 dark:border-gray-800 dark:bg-gray-900">
            {active ? (
              <>
                <span className="truncate font-mono">{active.path}</span>
                <span className="shrink-0">
                  {languageLabel(active.language) ?? active.language}
                </span>
                {!touch && active.state === 'ready' && active.source === 'checkout' ? (
                  <ServerWord
                    status={pane.lsp.statusFor(active.language)}
                    onRetry={() => pane.lsp.retry(active.language)}
                  />
                ) : null}
                <span className="ml-auto shrink-0">{statusWord(active, activeDirty, canEdit)}</span>
              </>
            ) : (
              <span className="ml-auto" />
            )}
            {pane.changed.length > 0 ? (
              <span className="shrink-0">
                <Counts added={totals.added} deleted={totals.deleted} /> in {pane.changed.length}{' '}
                file{pane.changed.length === 1 ? '' : 's'}
              </span>
            ) : pane.available ? (
              <span className="shrink-0">Working tree clean</span>
            ) : null}
          </div>
        </div>
      </div>
      {modals}
    </div>
  );
}

function Dot() {
  return <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title="Unsaved edits" />;
}

/** The status line's word on the file's language server: which, starting, ready, or why not. */
function ServerWord({
  status,
  onRetry,
}: {
  status: LanguageServerStatus | null;
  onRetry: () => void;
}) {
  if (!status) return null;
  switch (status.state) {
    case 'unavailable':
      return (
        <span
          className="shrink-0"
          title={`The sandbox worker has no ${status.label} language server installed; the file is coloured but not analysed.`}
        >
          No {status.label} server
        </span>
      );
    case 'starting':
      return (
        <span className="shrink-0" role="status">
          Starting {status.label}…
        </span>
      );
    case 'ready':
      return (
        <span
          className="shrink-0 text-emerald-700 dark:text-emerald-400"
          role="status"
          title={status.name ? `${status.name} is analysing this file.` : undefined}
        >
          {status.label} language server
        </span>
      );
    case 'failed':
    case 'exited':
      return (
        <span
          className="flex shrink-0 items-center gap-1.5 text-amber-700 dark:text-amber-400"
          role="status"
          title={status.detail}
        >
          {status.label} {status.state === 'failed' ? 'could not start' : 'exited'}
          <button type="button" onClick={onRetry} className="font-medium hover:underline">
            Retry
          </button>
        </span>
      );
  }
}

/** The repository's host, for a file read before any chat has cloned. */
function fileHostLabel(source: CodePaneFile['source']): string {
  return source === 'github' ? 'GitHub' : 'Bitbucket';
}

function statusWord(file: CodePaneFile, dirty: boolean, canEdit: boolean): string {
  if (file.state !== 'ready') return '';
  if (file.conflict) return 'Changed in the checkout while you were editing';
  if (dirty) return 'Unsaved edits · Save writes to the checkout';
  if (file.binary) return 'Binary file';
  if (file.source !== 'checkout')
    return `From ${fileHostLabel(file.source)} · nothing is cloned yet`;
  if (!canEdit) return 'Read-only · only the chat’s owner edits here';
  if (!file.editable) return file.truncated ? 'Too long to edit here' : 'Read-only';
  return 'Saved to the checkout · not committed until you commit';
}

/** The editor with the file's own messages around it: loading, errors, read-only reasons, the conflict banner. */
function FileBody({
  file,
  place,
  touch,
  canEdit,
  notebookKernelUrl,
  onChange,
  onSave,
  onCompare,
  onReloadTheirs,
  onKeepMine,
  lsp,
}: {
  file: CodePaneFile;
  /** The place in this file last asked for (a file reference pressed in a reply). */
  place: CodePaneHandle['place'];
  touch: boolean;
  canEdit: boolean;
  /** Where a notebook's cells are sent to run. */
  notebookKernelUrl: string;
  lsp: LanguageServersHandle;
  onChange: (text: string) => void;
  onSave: () => void;
  onCompare: () => void;
  onReloadTheirs: () => void;
  onKeepMine: () => void;
}) {
  if (file.state === 'loading') {
    return <LoadingLine size="xs" className="p-3" label="Reading the file…" />;
  }
  if (file.state === 'error') {
    return (
      <p role="alert" className="p-3 text-sm text-red-600 dark:text-red-400">
        {file.error ?? 'The file could not be read.'}
      </p>
    );
  }
  if (file.binary) {
    return (
      <p className="p-3 text-sm text-gray-500">This is a binary file; there is no text to show.</p>
    );
  }
  const readOnly = !file.editable || !canEdit;
  const reason = !canEdit
    ? 'Only the chat’s owner edits here.'
    : file.source !== 'checkout'
      ? `Read from ${fileHostLabel(file.source)} — send a message so a chat clones the repository, then edit.`
      : file.truncated
        ? 'Cut short: the file is too long to show whole, so it is read-only here.'
        : !file.editable
          ? 'Too long to edit here.'
          : null;
  const linkClass = 'font-medium hover:underline';
  const editor = (
    <CodeEditor
      path={file.path}
      language={file.language}
      value={file.text}
      readOnly={readOnly}
      touch={touch}
      place={place}
      lsp={touch ? null : lsp}
      onChange={onChange}
      onSave={onSave}
    />
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      {file.conflict ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <span className="flex-1">
            {file.conflict.text === null
              ? 'This file is no longer in the checkout as it was. Your edits are still here.'
              : 'The checkout’s copy of this file changed while you were editing it — the chat’s turn, most likely. Your edits are still here.'}
          </span>
          {file.conflict.text !== null ? (
            <button type="button" onClick={onCompare} className={linkClass}>
              Compare
            </button>
          ) : null}
          <button type="button" onClick={onReloadTheirs} className={linkClass}>
            Reload theirs
          </button>
          <button type="button" onClick={onKeepMine} className={linkClass}>
            Keep mine
          </button>
        </div>
      ) : null}
      {file.error ? (
        <p
          role="alert"
          className="border-b border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {file.error}
        </p>
      ) : null}
      {reason ? (
        <p className="border-b border-gray-200 bg-gray-50 px-3 py-1.5 text-xs text-gray-500 dark:border-gray-800 dark:bg-gray-900">
          {reason}
        </p>
      ) : null}
      <div className="min-h-0 flex-1">
        {isNotebookPath(file.path) ? (
          // A notebook is worked in as a notebook; its JSON is the Source view.
          <NotebookView
            key={file.path}
            file={file}
            kernelUrl={notebookKernelUrl}
            canEdit={canEdit}
            touch={touch}
            source={editor}
            onChange={onChange}
            onSave={onSave}
          />
        ) : (
          editor
        )}
      </div>
    </div>
  );
}

/** The checkout's text against the person's unsaved edits. */
function CompareModal({ file, onClose }: { file: CodePaneFile; onClose: () => void }) {
  const theirs = file.conflict?.text ?? '';
  const diff = useMemo(
    () => unifiedDiff(file.path, theirs, file.text),
    [file.path, theirs, file.text]
  );
  const extensions = useMemo(() => codeExtensions({ path: file.path }), [file.path]);
  // Drawn side by side only when the two are too far apart to diff.
  const left = useCodeTokens(diff === null ? theirs : '', file.language, extensions);
  const right = useCodeTokens(diff === null ? file.text : '', file.language, extensions);
  return (
    <Modal title={`Compare ${nameOf(file.path)}`} onClose={onClose} size="wide">
      <p className="mb-2 text-xs text-gray-500">
        The checkout’s copy on the left (− lines), your unsaved edits on the right (+ lines).
      </p>
      <div className="max-h-[70vh] overflow-y-auto">
        {diff === null ? (
          <div className="grid grid-cols-2 gap-2 font-mono text-xs">
            {[[left, theirs] as const, [right, file.text] as const].map(([drawn, text], index) => (
              <pre
                key={index}
                {...drawn.surface}
                className={`chat-pre max-h-[65vh] overflow-auto ${drawn.surface.className ?? ''}`}
              >
                {codeText(drawn, text)}
              </pre>
            ))}
          </div>
        ) : diff === '' ? (
          <p className="text-xs text-gray-500">The two are the same now.</p>
        ) : (
          <DiffView diff={diff} openAll />
        )}
      </div>
    </Modal>
  );
}
