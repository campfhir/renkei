'use client';

/**
 * A project's page: a header (back, the name and its rename, the "⋯"
 * menu, New chat) over a row of tabs, one short screen each
 * (project-page.model.ts says which a project has and what the address
 * calls them). Chats is what the page opens on: the chats inside the
 * project and, on a code project, the repository strip above them.
 * Repository (a code project on a git host) is the caller's `rail` —
 * pulls, commits, services, environment — and the README. Knowledge is
 * what every chat starts out knowing: instructions, files, memory.
 * Settings is what is set once: description, model, team, tool
 * permissions, delete. Every change goes through a route and refreshes
 * the server data. Every chat in a code project works in a worktree of
 * its own, so New chat there goes through the API and any number may be
 * open at once.
 */

import { useCallback, useEffect, useId, useReducer, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Icon, ICONS } from '@/components/icons';
import { sendJsonFull } from '@/lib/fetch-json';
import { chatClient } from '@/lib/chat/client';
import type { ProjectView as ProjectViewData } from '@/lib/chat/project-view';
import ShareModal from './share-modal';
import ToolsDialog from './tools-dialog';
import { CODE_PROJECT_CONNECTORS } from '@/lib/chat/tool-config';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import DownloadProjectModal from '../../code/_components/download-project';
import OverflowMenu, { type OverflowItem } from './overflow-menu';
import ProjectChats, { type ProjectTokenUsage } from './project-chats';
import ProjectKnowledge from './project-knowledge';
import ProjectSettings from './project-settings';
import {
  aboutReducer,
  canRefine,
  canSave,
  initialAbout,
  refineBody,
  saveBody,
  shouldAskNow,
  type AboutPart,
  type RefineProposal,
} from './project-about.model';
import {
  projectTabs,
  tabForKey,
  tabFromParam,
  tabQuery,
  type ProjectTab,
} from './project-page.model';
import { buttonClass, iconButtonClass } from '@renkei/ui';

const sectionClass = 'rounded-lg border border-gray-200 p-4 dark:border-gray-800';

export default function ProjectView({
  initial,
  variant = 'chat',
  strip = null,
  rail = null,
  defaultInstructions = null,
  readme = null,
  usage = null,
  download = null,
  local = false,
  files = null,
}: {
  initial: ProjectViewData;
  /**
   * A code project is a chat project with a repository on it: the same
   * page, listed under Code, deleted through the code route (which takes
   * the checkout and the environment with it), with the repository
   * `strip` over its chats and the caller's `rail` of cards on its
   * Repository tab.
   */
  variant?: 'chat' | 'code';
  strip?: ReactNode;
  rail?: ReactNode;
  /**
   * What the instructions field starts as when the project has none —
   * shown so it can be read and changed, kept the moment Save is pressed.
   */
  defaultInstructions?: string | null;
  /**
   * A code project's README section (code/_components/readme-section.tsx),
   * on the Repository tab in place of a typed description — the repository describes
   * itself. An element, because the page streams it in behind a Suspense
   * boundary: the text comes from the repository's git host.
   */
  readme?: ReactNode;
  /**
   * Token spend: the project's total and each chat's own (input + output,
   * `chat_turns` summed across every turn) — a code project's only, shown
   * on the chats list.
   */
  usage?: ProjectTokenUsage | null;
  /**
   * A code project's checkout can be downloaded as a zip (download-project.tsx):
   * "Download offline copy" in the header's menu, named after the repository.
   */
  download?: { repoFullName: string } | null;
  /**
   * A local code project: its files are on the person's own machine, and
   * its chats work there while the Renkei CLI is connected. The page shows
   * nothing that asks a sandbox checkout or a git host (pull request
   * badges, issue cards).
   */
  local?: boolean;
  /** A local code project's Files tab (code/_components/local-files.tsx). */
  files?: ReactNode;
}) {
  const router = useRouter();
  const { project, role, chats } = initial;
  const canEdit = role !== 'viewer';
  const base = `/api/chat/projects/${project.id}`;
  const indexHref = variant === 'code' ? `/code` : `/chat/projects`;

  // Which tab is in front is the address's to say (`?tab=`), so a link,
  // Back and a refresh all land where the person was.
  const tabs = projectTabs({ variant, local });
  const tab = tabFromParam(useSearchParams().get('tab'), tabs);
  const tabsId = useId();
  const showTab = (next: ProjectTab) => {
    if (next === tab) return;
    const { pathname, search } = window.location;
    window.history.pushState(null, '', `${pathname}${tabQuery(next, search)}`);
  };
  const tabAnchors: Partial<Record<ProjectTab, ReturnType<typeof useCoachAnchor>>> = {
    knowledge: useCoachAnchor('project-knowledge-tab'),
    settings: useCoachAnchor('project-settings-tab'),
  };

  // What the page edits about the project itself: project-about.model.ts.
  // Held here, above the tabs, so a draft survives a look at another one.
  const [about, dispatchAbout] = useReducer(
    aboutReducer,
    { project, defaultInstructions },
    initialAbout
  );
  const { name } = about.fields;
  const { saving } = about;
  const [renamingHeader, setRenamingHeader] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [share, setShare] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [startingChat, setStartingChat] = useState(false);
  const [newChatError, setNewChatError] = useState<string | null>(null);

  // A code project's New chat: another chat beside the others, with a
  // worktree of its own on its first turn.
  const startNewChat = async () => {
    setStartingChat(true);
    setNewChatError(null);
    const created = await chatClient.createChat({ projectId: project.id });
    setStartingChat(false);
    if (created.error || !created.data) {
      setNewChatError(created.error ?? 'A new chat could not be started.');
      return;
    }
    router.push(`/chat/${created.data.chatId}`);
  };

  useEffect(() => {
    if (renamingHeader) nameInputRef.current?.select();
  }, [renamingHeader]);

  const startRenaming = () => {
    if (!canEdit) return;
    dispatchAbout({ type: 'renameCancelled' });
    setRenamingHeader(true);
  };

  // The header's rename: the one place the name is changed. It saves
  // just the name, the moment Enter is pressed or the field is left.
  const renameFromHeader = async () => {
    const next = name.trim();
    if (!next || next === about.saved.name) {
      dispatchAbout({ type: 'renameCancelled' });
      setRenamingHeader(false);
      return;
    }
    dispatchAbout({ type: 'saveStarted' });
    const result = await sendJsonFull(base, 'PATCH', { name: next });
    setRenamingHeader(false);
    if (result.error) {
      dispatchAbout({ type: 'renameFailed', error: result.error });
      return;
    }
    dispatchAbout({ type: 'renameSaved', name: next, at: Date.now() });
    router.refresh();
  };

  // Each part has a Save of its own, on its own tab, sending that part alone.
  const save = async (part: AboutPart) => {
    if (!canSave(about, part)) return;
    dispatchAbout({ type: 'saveStarted' });
    const result = await sendJsonFull(base, 'PATCH', saveBody(about, part));
    if (result.error) {
      dispatchAbout({ type: 'saveFailed', error: result.error });
      return;
    }
    dispatchAbout({ type: 'saved', part, at: Date.now() });
    router.refresh();
  };

  // Refine: the dialog asks as soon as it opens; the roster loads the
  // first time it does.
  const openRefine = async () => {
    dispatchAbout({ type: 'refineOpened' });
    if (about.refine.models) return;
    const result = await chatClient.models();
    dispatchAbout({ type: 'modelsLoaded', models: result.data?.models ?? [] });
  };
  const refine = useCallback(async () => {
    if (!canRefine(about)) return;
    dispatchAbout({ type: 'refineStarted' });
    const result = await sendJsonFull<RefineProposal>(
      `${base}/instructions/refine`,
      'POST',
      refineBody(about)
    );
    if (result.error || !result.data) {
      dispatchAbout({
        type: 'refineFailed',
        error: result.error ?? 'The model could not refine the instructions. Try again.',
      });
      return;
    }
    dispatchAbout({ type: 'refineAnswered', proposal: result.data });
  }, [about, base]);
  const askNow = shouldAskNow(about);
  useEffect(() => {
    if (askNow) void refine();
  }, [askNow, refine]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <header className="flex h-12 shrink-0 items-center gap-2 px-4">
        <Link
          href={indexHref}
          aria-label={variant === 'code' ? 'Back to Code' : 'Back to Projects'}
          title={variant === 'code' ? 'Back to Code' : 'Back to Projects'}
          className={`${iconButtonClass('sm')} shrink-0`}
        >
          <Icon path={ICONS.chevronLeft} className="h-5 w-5" />
        </Link>
        <div className="min-w-0 flex-1">
          {renamingHeader ? (
            <input
              ref={nameInputRef}
              value={name}
              onChange={(event) =>
                dispatchAbout({ type: 'fieldTyped', field: 'name', value: event.target.value })
              }
              onBlur={() => void renameFromHeader()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void renameFromHeader();
                } else if (event.key === 'Escape') {
                  dispatchAbout({ type: 'renameCancelled' });
                  setRenamingHeader(false);
                }
              }}
              maxLength={200}
              aria-label="Project name"
              disabled={saving}
              className="w-full rounded-md border border-blue-400 bg-white px-1.5 py-0.5 text-sm font-semibold outline-none dark:border-blue-700 dark:bg-gray-900"
            />
          ) : (
            <div className="group flex min-w-0 items-center gap-1.5">
              <h1
                className={`truncate text-sm font-semibold ${canEdit ? 'cursor-text' : ''}`}
                onDoubleClick={startRenaming}
                title={canEdit ? 'Double-click to rename' : undefined}
              >
                {project.name}
              </h1>
              {canEdit ? (
                <button
                  type="button"
                  onClick={startRenaming}
                  aria-label="Rename project"
                  title="Rename"
                  className={`${iconButtonClass('sm')} shrink-0 lg:opacity-0 lg:group-hover:opacity-100 lg:focus:opacity-100`}
                >
                  <Icon path={ICONS.pencil} className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          )}
          <p className="truncate text-xs text-gray-500">
            {role === 'owner'
              ? `Your ${variant === 'code' ? 'code ' : ''}project`
              : `Shared by ${project.ownerName ?? 'its owner'} · you can ${canEdit ? 'edit' : 'view'}`}
          </p>
        </div>
        {/* Tools, Download and Share behind one "⋯" (overflow-menu.tsx):
            the header keeps the name and New chat; the popover and
            dialogs open from the items and outlive the menu. */}
        {canEdit ? (
          <span className="relative">
            <ToolsDialog
              selected={project.toolConfig?.connectors ?? null}
              onChange={async (next) => {
                await sendJsonFull(base, 'PATCH', {
                  toolConfig: next ? { connectors: next } : null,
                });
                router.refresh();
              }}
              context="project"
              kind={variant === 'code' ? 'code' : 'chat'}
              locked={variant === 'code' && !local ? CODE_PROJECT_CONNECTORS : undefined}
              open={toolsOpen}
              onOpenChange={setToolsOpen}
              trigger={false}
            />
          </span>
        ) : null}
        <OverflowMenu
          label="More"
          anchored={false}
          items={
            [
              ...(canEdit
                ? [{ label: 'Tools', icon: ICONS.tool, onSelect: () => setToolsOpen(true) }]
                : []),
              ...(download
                ? [
                    {
                      label: 'Download offline copy',
                      icon: ICONS.download,
                      onSelect: () => setDownloadOpen(true),
                    },
                  ]
                : []),
              ...(role === 'owner'
                ? [{ label: 'Share', icon: ICONS.share, onSelect: () => setShare(true) }]
                : []),
            ] satisfies OverflowItem[]
          }
        />
        {variant === 'code' ? (
          <button
            type="button"
            onClick={() => void startNewChat()}
            disabled={startingChat}
            className={buttonClass()}
          >
            New chat
          </button>
        ) : (
          <Link
            href={`/chat/new?project=${project.id}`}
            // Opening it creates a chat in the project; only a click may do that.
            prefetch={false}
            className={buttonClass()}
          >
            New chat
          </Link>
        )}
      </header>
      {newChatError || about.renameError ? (
        <p
          role="alert"
          className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
        >
          {newChatError ?? about.renameError}
        </p>
      ) : null}

      <div
        role="tablist"
        aria-label="Project sections"
        className="flex gap-5 overflow-x-auto overflow-y-hidden border-b border-gray-200 px-4 dark:border-gray-800"
        onKeyDown={(event) => {
          const next = tabForKey(event.key, tab, tabs);
          if (!next) return;
          event.preventDefault();
          showTab(next);
          document.getElementById(`${tabsId}-${next}`)?.focus();
        }}
      >
        {tabs.map((item) => {
          const current = item.id === tab;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`${tabsId}-${item.id}`}
              aria-selected={current}
              aria-controls={`${tabsId}-panel`}
              tabIndex={current ? 0 : -1}
              onClick={() => showTab(item.id)}
              className={`border-b-2 px-1 py-2.5 text-sm font-semibold whitespace-nowrap ${
                current
                  ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                  : 'border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100'
              }`}
              {...tabAnchors[item.id]}
            >
              {item.label}
              {item.id === 'chats' && chats.length > 0 ? (
                <span className="ml-1.5 font-normal text-gray-500">{chats.length}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`${tabsId}-panel`}
        aria-labelledby={`${tabsId}-${tab}`}
        className={`mx-auto space-y-4 p-4 ${variant === 'code' ? 'max-w-5xl' : 'max-w-3xl'}`}
      >
        {tab === 'chats' ? (
          <>
            {variant === 'code' ? <div className="min-w-0">{strip}</div> : null}
            <ProjectChats
              projectId={project.id}
              chats={chats}
              variant={variant}
              local={local}
              usage={usage}
              className={sectionClass}
            />
          </>
        ) : null}
        {tab === 'files' ? (
          <>
            <div className="min-w-0">{strip}</div>
            {files}
          </>
        ) : null}
        {tab === 'repository' ? (
          <>
            <div className="grid items-start gap-4 lg:grid-cols-2">{rail}</div>
            {readme}
          </>
        ) : null}
        {tab === 'knowledge' ? (
          <ProjectKnowledge
            initial={initial}
            variant={variant}
            about={about}
            dispatchAbout={dispatchAbout}
            onSave={() => void save('instructions')}
            onOpenRefine={() => void openRefine()}
            onRefine={() => void refine()}
            briefUnsaved={
              !project.instructions && !!defaultInstructions && !!about.fields.instructions.trim()
            }
            className={sectionClass}
          />
        ) : null}
        {tab === 'settings' ? (
          <ProjectSettings
            initial={initial}
            variant={variant}
            about={about}
            dispatchAbout={dispatchAbout}
            onSave={() => void save('description')}
            className={sectionClass}
          />
        ) : null}
      </div>

      {downloadOpen && download ? (
        <DownloadProjectModal
          projectId={project.id}
          repoFullName={download.repoFullName}
          onClose={() => setDownloadOpen(false)}
        />
      ) : null}
      {share ? (
        <ShareModal
          kind="chat_project"
          resourceId={project.id}
          title={`Share “${project.name}”`}
          onClose={() => setShare(false)}
        />
      ) : null}
    </div>
  );
}
