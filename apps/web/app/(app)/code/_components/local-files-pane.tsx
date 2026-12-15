'use client';

/**
 * A local code space's chat's pane, laid out as the code pane
 * (code-pane.tsx) is beside a repository's chat, on the space's folder on
 * the person's own machine (local-files.tsx) instead of a checkout here.
 *
 * Beside the chat: a header with the file tree's toggle, the open file as
 * a tab, Save and a close; a rail with the machine and the command that
 * carries the chat on in a terminal there, above the file tree; the
 * editor; and a status line. As a tab: the rail full width, and a file
 * opened over it with Save along the bottom. Nothing to commit: the
 * folder's own git, if it has one, is the person's.
 */
import { useState } from 'react';
import Link from 'next/link';
import { buttonClass, iconButtonClass } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import { Spinner } from '@/components/skeleton';
import { languageLabel } from '@/lib/chat/code-languages';
import { languageForPath } from '@/lib/code/language';
import { useMediaQuery } from '@/lib/use-media-query';
import CodeEditor from './code-editor';
import { LocalTree, STATUS_TONES, useLocalFiles, type LocalFilesHandle } from './local-files';
import { canEdit, canSave, isDirty, statusLine, type Machine } from './local-files.model';
import { TREE_MAX_PX, TREE_MIN_PX } from './pane-layout.model';
import { useTreeRail } from './use-tree-rail';

const headerButton = `${buttonClass('secondary', 'sm')} flex h-8 items-center gap-1.5`;
const primaryButton = `${buttonClass('primary', 'sm')} flex h-8 items-center gap-1.5`;
const dangerButton = `${buttonClass('danger', 'sm')} flex h-8 items-center gap-1.5`;
const iconButton =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-900 dark:hover:text-gray-200';

function nameOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? path : path.slice(index + 1);
}

function folderOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

export default function LocalFilesPane({
  spaceId,
  machine,
  resumeCommand,
  layout,
  backHref,
  onClose,
}: {
  spaceId: string;
  /** The machine as the chat's watch last named it; the pane's own watch keeps it current. */
  machine: Machine | null;
  /** `renkei resume <code>`, for a terminal in the space's folder. */
  resumeCommand: string;
  /** Beside the chat, or the Files tab. */
  layout: 'split' | 'tab';
  /** Back to the space, where the chat's own header would have it while the pane is beside it. */
  backHref: string | null;
  onClose: () => void;
}) {
  const files = useLocalFiles(spaceId, machine);
  const { state, dispatch, save, reload } = files;
  const touch = useMediaQuery('(pointer: coarse)');
  const rail = useTreeRail(layout);
  const [showList, setShowList] = useState(true);
  const file = state.file;
  const dirty = isDirty(file);
  const status = statusLine(state);
  const editable = canEdit(state);
  const openFile = (path: string) => {
    void files.open(path);
    setShowList(false);
  };

  const saveButtons =
    file?.state === 'ready' && !file.binary && !file.tooLarge ? (
      file.changedOnDisk ? (
        <>
          <button type="button" onClick={reload} className={headerButton}>
            Reload
          </button>
          <button
            type="button"
            disabled={!canSave(state, { anyway: true })}
            onClick={() => void save(true)}
            className={
              layout === 'tab' ? `${dangerButton} h-11 flex-1 justify-center` : dangerButton
            }
          >
            Save anyway
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={!canSave(state)}
          onClick={() => void save(false)}
          title="Save to your machine (⌘S)"
          className={
            layout === 'tab' ? `${primaryButton} h-11 flex-1 justify-center text-sm` : primaryButton
          }
        >
          {file.saving !== null ? 'Saving…' : layout === 'tab' ? 'Save to your machine' : 'Save'}
        </button>
      )
    ) : null;

  const railBody = (
    <div className={layout === 'tab' ? 'px-2 py-3' : 'p-2'}>
      <MachineHeading machine={state.machine} resumeCommand={resumeCommand} />
      <h3 className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
        Files
      </h3>
      <LocalTree files={files} onOpen={openFile} className="text-sm" />
    </div>
  );

  const editor =
    file === null ? (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-gray-500">
        <p>Pick a file to read it here. Edit it and save it back to your machine.</p>
      </div>
    ) : file.state === 'loading' ? (
      <p className="flex items-center gap-2 p-3 text-xs text-gray-500">
        <Spinner /> Reading {file.path}…
      </p>
    ) : file.state === 'error' ? (
      <p className="p-3 text-sm text-red-700 dark:text-red-400">{file.message}</p>
    ) : file.binary || file.tooLarge ? (
      <p className="p-6 text-center text-sm text-gray-500">{status?.text}</p>
    ) : (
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
    );

  const statusText = status ? (
    <span
      className={`flex min-w-0 items-center gap-1.5 truncate ${STATUS_TONES[status.tone]}`}
      role={status.tone === 'error' || status.tone === 'warn' ? 'alert' : 'status'}
      data-testid="local-files-status"
    >
      {status.tone === 'busy' ? <Spinner /> : null}
      <span className="truncate">{status.text}</span>
    </span>
  ) : null;

  if (layout === 'tab') {
    if (showList || !file) {
      return (
        <div className="flex h-full min-h-0 flex-col" data-testid="local-files-pane">
          <div className="min-h-0 flex-1 overflow-y-auto">{railBody}</div>
        </div>
      );
    }
    return (
      <div className="flex h-full min-h-0 flex-col" data-testid="local-files-pane">
        <div className="flex h-11 shrink-0 items-center gap-1 border-b border-gray-200 bg-gray-50 pr-2 dark:border-gray-800 dark:bg-gray-900">
          <button
            type="button"
            onClick={() => setShowList(true)}
            aria-label="Back to files"
            className={`${iconButton} h-10 w-10`}
          >
            <Icon path={ICONS.chevronLeft} className="h-5 w-5" />
          </button>
          <FileName path={file.path} dirty={dirty} />
        </div>
        {status ? (
          <div className="border-b border-gray-200 px-3 py-1 text-xs dark:border-gray-800">
            {statusText}
          </div>
        ) : null}
        <div className="min-h-0 flex-1">{editor}</div>
        {saveButtons ? (
          <div className="flex gap-2 border-t border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-800 dark:bg-gray-900">
            {saveButtons}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="local-files-pane">
      <div className="flex h-12 shrink-0 items-stretch border-b border-gray-200 dark:border-gray-800">
        {backHref ? (
          <Link
            href={backHref}
            aria-label="Back to space"
            title="Back to the space"
            className="flex w-10 shrink-0 items-center justify-center border-r border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:border-gray-800 dark:hover:bg-gray-900 dark:hover:text-gray-200"
          >
            <Icon path={ICONS.chevronLeft} className="h-5 w-5" />
          </Link>
        ) : null}
        <button
          type="button"
          onClick={rail.toggleTree}
          aria-label={rail.treeOpen ? 'Hide the file tree' : 'Show the file tree'}
          aria-pressed={rail.treeOpen}
          className="flex w-10 shrink-0 items-center justify-center text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-900 dark:hover:text-gray-200"
        >
          <Icon path={ICONS.layers} className="h-4 w-4" />
        </button>
        <div role="tablist" aria-label="Open files" className="flex min-w-0 flex-1 overflow-x-auto">
          {file ? (
            <div
              role="tab"
              aria-selected
              className="flex shrink-0 items-center gap-1.5 border-r border-b-2 border-gray-200 border-b-blue-600 pl-3 pr-1 font-mono text-xs text-gray-900 dark:border-gray-800 dark:text-gray-100"
            >
              <span className="flex h-full items-center gap-1.5" title={file.path}>
                {dirty ? <Dot /> : null}
                <span>{nameOf(file.path)}</span>
                {folderOf(file.path) ? (
                  <span className="max-w-32 truncate text-gray-400">{folderOf(file.path)}</span>
                ) : null}
              </span>
              <button
                type="button"
                onClick={() => dispatch({ type: 'fileClosed' })}
                aria-label={`Close ${nameOf(file.path)}`}
                className={iconButtonClass('sm')}
              >
                <Icon path={ICONS.close} className="h-3 w-3" />
              </button>
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2 px-2">
          {dirty ? (
            <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              Unsaved
            </span>
          ) : null}
          {saveButtons}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close the files pane"
            className={iconButton}
          >
            <Icon path={ICONS.close} className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div ref={rail.bodyRef} className="flex min-h-0 flex-1">
        {rail.treeOpen ? (
          <>
            <div
              data-testid="pane-tree"
              style={{ width: rail.shownTreeWidth }}
              className="shrink-0 overflow-y-auto"
            >
              {railBody}
            </div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the file tree"
              aria-valuemin={TREE_MIN_PX}
              aria-valuemax={TREE_MAX_PX}
              aria-valuenow={rail.shownTreeWidth}
              tabIndex={0}
              onPointerDown={rail.startTreeResize}
              onKeyDown={rail.resizeTreeByKey}
              className="w-1 shrink-0 cursor-col-resize border-r border-gray-200 hover:bg-blue-400 focus-visible:bg-blue-400 focus-visible:outline-none dark:border-gray-800 dark:hover:bg-blue-600 dark:focus-visible:bg-blue-600"
            />
          </>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">{editor}</div>
          <div className="flex h-7 shrink-0 items-center gap-4 border-t border-gray-200 bg-gray-50 px-3 text-[11px] text-gray-500 dark:border-gray-800 dark:bg-gray-900">
            {file ? (
              <>
                <span className="truncate font-mono" data-testid="local-files-path">
                  {file.path}
                </span>
                <span className="shrink-0">
                  {languageLabel(languageForPath(file.path)) ?? languageForPath(file.path)}
                </span>
              </>
            ) : null}
            <span className="ml-auto flex min-w-0 justify-end">{statusText}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Over the tree, where the code pane names its branch: which machine, which folder, and the command to carry on there. */
function MachineHeading({
  machine,
  resumeCommand,
}: {
  machine: LocalFilesHandle['state']['machine'];
  resumeCommand: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(resumeCommand);
      setCopied(true);
    } catch {
      // No clipboard here: the command is on screen to select.
    }
  };
  return (
    <div className="mb-3 px-1">
      <h3
        data-testid="pane-machine"
        className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500"
        title={machine ? `${machine.label}: ${machine.root}` : undefined}
      >
        <Icon path={ICONS.computer} className="h-3 w-3 shrink-0" />
        <span className="truncate normal-case tracking-normal">
          {machine ? machine.label : 'Your machine'}
        </span>
        {machine ? (
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${machine.connected ? 'bg-green-500' : 'bg-gray-400'}`}
            title={machine.connected ? 'Connected' : 'Not connected'}
          />
        ) : null}
      </h3>
      {machine ? (
        <p className="mt-0.5 truncate font-mono text-[11px] text-gray-500" title={machine.root}>
          {machine.root}
        </p>
      ) : null}
      <div
        className="mt-2 rounded-md border border-gray-200 bg-gray-50 px-2 py-1.5 text-[11px] text-gray-600 dark:border-gray-800 dark:bg-gray-900/40 dark:text-gray-400"
        data-testid="chat-resume-command"
      >
        <p>Carry on in a terminal in this folder:</p>
        <p className="mt-1 flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate font-mono text-gray-900 select-all dark:text-gray-100">
            {resumeCommand}
          </code>
          <button
            type="button"
            onClick={() => void copy()}
            className="shrink-0 font-medium text-blue-700 hover:underline dark:text-blue-400"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </p>
      </div>
    </div>
  );
}

function FileName({ path, dirty }: { path: string; dirty: boolean }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-xs">
      {dirty ? <Dot /> : null}
      <span className="truncate" data-testid="local-files-path">
        <span className="text-gray-400">{folderOf(path) ? `${folderOf(path)}/` : ''}</span>
        {nameOf(path)}
      </span>
    </span>
  );
}

function Dot() {
  return <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title="Unsaved edits" />;
}
