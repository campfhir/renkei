'use client';

/**
 * A project's page: instructions (editors), files (editors upload, all
 * download), memory (editors add and remove), the toolset chats inherit,
 * the chats inside it, and sharing (owner). Every change goes through a
 * route and refreshes the server data. On a code project the page is
 * laid out by how often each part is touched: the repository strip under
 * the header, the chats first — what a developer opens the page for —
 * with the `rail` (pulls, commits, CI, services, environment) beside
 * them on a wide screen and below them on a narrow one, then the README
 * (folded to a preview), About, Memory and the danger zone. Every chat in a
 * code project works in a worktree of its own, so New chat there goes
 * through the API and any number may be open at once.
 */

import ProjectTeamCard from './project-team-card';
import ProjectModel from './project-model';
import { useCallback, useEffect, useId, useReducer, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Modal from '@/components/modal';
import ProjectToolSettings from './project-tool-settings';
import LocalTime from '@/components/local-time';
import { resumeCodeOf } from '@/lib/code/local/resume-code';
import { Icon, ICONS } from '@/components/icons';
import { sendJsonFull } from '@/lib/fetch-json';
import { chatClient } from '@/lib/chat/client';
import type { ProjectView as ProjectViewData } from '@/lib/chat/project-view';
import { DialogFooter } from './chat-nav';
import ArtifactsCard from './artifacts-card';
import ShareModal from './share-modal';
import ToolsDialog from './tools-dialog';
import { CODE_PROJECT_CONNECTORS } from '@/lib/chat/tool-config';
import { formatTokens } from '@/lib/format-tokens';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import ChatPrBadge from '../../code/_components/chat-pr-badge';
import DownloadProjectModal from '../../code/_components/download-project';
import OverflowMenu, { type OverflowItem } from './overflow-menu';
import IssueCards from '../../code/_components/issue-cards';
import RefineModal from './refine-modal';
import {
  aboutReducer,
  canRefine,
  canSave,
  initialAbout,
  instructionsLocked,
  isDirty,
  refineBody,
  refinedUnsaved,
  saveBody,
  shouldAskNow,
  type RefineProposal,
} from './project-about.model';
import { buttonClass, fieldClass, iconButtonClass } from '@renkei/ui';

/** Chats a row bothers asking for a PR badge — the rest just don't show one. */
const PR_BADGE_ROW_LIMIT = 10;
/** Chats a code project lists before "Show more" — the recent ones are the ones looked for. */
const CHATS_SHOWN = 8;

/** A code project's own token spend — this component stays generic to chat/chat_project too. */
interface ChatTokenUsage {
  inputTokens: number;
  outputTokens: number;
}
interface ProjectTokenUsage {
  total: ChatTokenUsage;
  byChat: Record<string, ChatTokenUsage>;
}

const sectionClass = 'rounded-lg border border-gray-200 p-4 dark:border-gray-800';
const inputClass = fieldClass('sm');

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
}: {
  initial: ProjectViewData;
  /**
   * A code project is a chat project with a repository on it: the same
   * page, listed under Code, deleted through the code route (which takes
   * the checkout and the environment with it), headed by the repository
   * `strip` and carrying the caller's `rail` of cards beside its chats.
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
   * rendered in place of a typed description — the repository describes
   * itself. An element, because the page streams it in behind a Suspense
   * boundary: the text comes from the repository's git host.
   */
  readme?: ReactNode;
  /**
   * Token spend: the project's total and each chat's own (input + output,
   * `chat_turns` summed across every turn) — a code project's only, shown
   * beside the chats list.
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
}) {
  const router = useRouter();
  const { project, role, files, alwaysTokens, viewerSubject, memory, chats } = initial;
  const canEdit = role !== 'viewer';
  const base = `/api/chat/projects/${project.id}`;
  const indexHref = variant === 'code' ? `/code` : `/chat/projects`;
  const deleteRoute = variant === 'code' ? `/api/code/projects/${project.id}` : base;

  // The About section's rules: project-about.model.ts.
  const [about, dispatchAbout] = useReducer(
    aboutReducer,
    { project, defaultInstructions },
    initialAbout
  );
  const { name, description, instructions } = about.fields;
  const { saving, saveError, savedAt } = about;
  const type = (field: 'name' | 'description' | 'instructions', value: string) =>
    dispatchAbout({ type: 'fieldTyped', field, value });
  const [renamingHeader, setRenamingHeader] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const instructionsId = useId();
  const [share, setShare] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [startingChat, setStartingChat] = useState(false);
  const [allChats, setAllChats] = useState(false);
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

  const dirty = isDirty(about);

  useEffect(() => {
    if (renamingHeader) nameInputRef.current?.select();
  }, [renamingHeader]);

  const startRenaming = () => {
    if (!canEdit) return;
    dispatchAbout({ type: 'renameCancelled' });
    setRenamingHeader(true);
  };

  // The header's own quick rename: it saves just the name, immediately,
  // separately from the About section's Save (which also carries
  // description and instructions).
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

  const save = async () => {
    if (!canSave(about)) return;
    dispatchAbout({ type: 'saveStarted' });
    const result = await sendJsonFull(base, 'PATCH', saveBody(about));
    if (result.error) {
      dispatchAbout({ type: 'saveFailed', error: result.error });
      return;
    }
    dispatchAbout({ type: 'saved', at: Date.now() });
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

  const addNote = async () => {
    if (!note.trim()) return;
    setBusy(true);
    const result = await sendJsonFull(`${base}/memory`, 'POST', { content: note.trim() });
    setBusy(false);
    if (!result.error) {
      setNote('');
      router.refresh();
    }
  };

  const forget = async (ids: string[] | 'all') => {
    setBusy(true);
    await sendJsonFull(`${base}/memory`, 'DELETE', ids === 'all' ? { all: true } : { ids });
    setBusy(false);
    router.refresh();
  };

  const remove = async () => {
    setBusy(true);
    const result = await sendJsonFull(deleteRoute, 'DELETE');
    setBusy(false);
    if (!result.error) {
      router.push(indexHref);
      router.refresh();
    }
  };

  // The chats inside the project, each with the mark the app menu gives
  // its kind. A code project shows them right under its environment; a
  // chat project after its memory.
  const totalTokens = usage ? usage.total.inputTokens + usage.total.outputTokens : 0;
  const chatsAnchor = useCoachAnchor('project-chats');
  const aboutAnchor = useCoachAnchor('project-about');
  const memoryAnchor = useCoachAnchor('project-memory');
  const chatRow = (chat: (typeof chats)[number], showPrBadge = false) => {
    const chatSpend = usage?.byChat[chat.id];
    const tokens = chatSpend ? chatSpend.inputTokens + chatSpend.outputTokens : 0;
    return (
      <li key={chat.id}>
        <Link href={`/chat/${chat.id}`} className="flex items-center gap-2 py-1.5 hover:underline">
          <Icon
            path={local ? ICONS.computer : variant === 'code' ? ICONS.code : ICONS.pages}
            className="h-4 w-4 shrink-0 text-gray-400"
          />
          <span className="min-w-0 flex-1 truncate">{chat.title ?? 'New chat'}</span>
          {local ? (
            // What the Renkei CLI takes to pick this chat up again (resume-code.ts).
            <code
              title="Resume code: give it to the Renkei CLI to carry this chat on"
              className="shrink-0 text-xs text-gray-500 dark:text-gray-400"
              data-testid="chat-resume-code"
            >
              {resumeCodeOf(chat.id)}
            </code>
          ) : null}
          {showPrBadge ? <ChatPrBadge chatId={chat.id} /> : null}
          {tokens > 0 ? (
            <span
              className="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-400"
              title={`${chatSpend!.inputTokens.toLocaleString('en-US')} in · ${chatSpend!.outputTokens.toLocaleString('en-US')} out`}
            >
              {formatTokens(tokens)} tokens
            </span>
          ) : null}
          <span className="text-xs text-gray-500">
            {chat.ownerName ? `${chat.ownerName} · ` : ''}
            <LocalTime at={chat.updatedAt} format="date" />
          </span>
        </Link>
      </li>
    );
  };
  // A code project: every chat works in a worktree of its own, newest
  // first. A chat project: every chat, as it always was.
  const latestChat = variant === 'code' ? (chats[0] ?? null) : null;
  const chatsSection = (
    <section className={sectionClass} {...chatsAnchor}>
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-sm font-semibold">Chats in this project</h2>
        {totalTokens > 0 ? (
          <span
            className="ml-auto text-xs text-gray-500"
            title={`${usage!.total.inputTokens.toLocaleString('en-US')} in · ${usage!.total.outputTokens.toLocaleString('en-US')} out, across every chat`}
          >
            {formatTokens(totalTokens)} tokens total
          </span>
        ) : null}
      </div>
      {variant === 'code' ? (
        <>
          <p className="mb-2 text-xs text-gray-500">
            {local
              ? 'Each chat works in the project’s folder on your machine, while the Renkei CLI is connected there. What was asked and answered is kept here.'
              : 'Each chat works in a worktree of its own, on its own branch, so any number can run at once without stepping on each other.'}
          </p>
          {chats.length === 0 ? (
            <p className="text-sm text-gray-500" data-testid="project-chats-empty">
              {local
                ? 'No chats yet. Start one here, or from the Renkei CLI in the project’s folder.'
                : 'No chats yet. Start a new chat to work in the repository.'}
            </p>
          ) : (
            <ul
              className="divide-y divide-gray-200 text-sm dark:divide-gray-800"
              data-testid="project-code-chats"
            >
              {(allChats ? chats : chats.slice(0, CHATS_SHOWN)).map((chat, index) =>
                chatRow(chat, !local && index < PR_BADGE_ROW_LIMIT)
              )}
            </ul>
          )}
          {chats.length > CHATS_SHOWN ? (
            <button
              type="button"
              onClick={() => setAllChats((value) => !value)}
              className="mt-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              {allChats ? 'Show fewer' : `Show ${chats.length - CHATS_SHOWN} more`}
            </button>
          ) : null}
          {latestChat && !local ? (
            <div className="mt-2">
              <IssueCards projectId={project.id} chatId={latestChat.id} />
            </div>
          ) : null}
        </>
      ) : chats.length === 0 ? (
        <p className="text-sm text-gray-500">No chats yet.</p>
      ) : (
        <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
          {chats.map((chat) => chatRow(chat))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-gray-200 px-4 dark:border-gray-800">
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
              onChange={(event) => type('name', event.target.value)}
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
      {newChatError ? (
        <p
          role="alert"
          className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
        >
          {newChatError}
        </p>
      ) : null}

      <div className={`mx-auto p-4 ${variant === 'code' ? 'max-w-5xl' : 'max-w-3xl'}`}>
        {/* A code project: a grid — the strip across the top, the chats
            and the rest down the wide column, the rail beside them, all
            one stack (strip, chats, rail, the rest) below `lg`. */}
        <div
          className={
            variant === 'code'
              ? 'grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]'
              : 'space-y-4'
          }
        >
          {variant === 'code' ? <div className="min-w-0 lg:col-span-2">{strip}</div> : null}
          {variant === 'code' ? <div className="min-w-0">{chatsSection}</div> : null}
          {variant === 'code' ? (
            <aside
              aria-label="Repository activity"
              className="min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-2"
            >
              {rail}
            </aside>
          ) : null}
          <div className={variant === 'code' ? 'min-w-0 space-y-4 lg:col-start-1' : 'contents'}>
            {variant === 'code' ? readme : null}
            <section className={sectionClass} {...aboutAnchor}>
              <h2 className="mb-2 text-sm font-semibold">About</h2>
              {canEdit ? (
                <div className="space-y-3">
                  <input
                    value={name}
                    onChange={(event) => type('name', event.target.value)}
                    aria-label="Project name"
                    maxLength={200}
                    className={inputClass}
                  />
                  {variant === 'code' ? null : (
                    <input
                      value={description}
                      onChange={(event) => type('description', event.target.value)}
                      placeholder="Description (optional)"
                      aria-label="Description"
                      maxLength={2000}
                      className={inputClass}
                    />
                  )}
                  <div>
                    <div className="mb-1 flex items-end gap-2">
                      <label
                        htmlFor={instructionsId}
                        className="min-w-0 flex-1 text-xs font-medium text-gray-500"
                      >
                        Instructions — what every chat in this project should know and how it should
                        behave
                      </label>
                      <button
                        type="button"
                        disabled={!canRefine(about)}
                        onClick={() => void openRefine()}
                        title={
                          instructions.trim()
                            ? 'Have a model rewrite these instructions — you review it before anything is saved'
                            : 'Write some instructions first'
                        }
                        className={`${buttonClass('secondary', 'sm')} flex shrink-0 items-center gap-1`}
                      >
                        <Icon path={ICONS.sparkles} className="h-3.5 w-3.5" />
                        Refine
                      </button>
                    </div>
                    <textarea
                      id={instructionsId}
                      value={instructions}
                      onChange={(event) => type('instructions', event.target.value)}
                      readOnly={instructionsLocked(about)}
                      rows={variant === 'code' ? 12 : 6}
                      maxLength={20_000}
                      className={`${inputClass} read-only:opacity-60`}
                    />
                    {about.refine.open ? (
                      <RefineModal
                        state={about}
                        dispatch={dispatchAbout}
                        onAsk={() => void refine()}
                      />
                    ) : null}
                    {refinedUnsaved(about) ? (
                      <span className="mt-1 block text-xs text-amber-700 dark:text-amber-400">
                        Refined, not saved yet — read it over, change it as you like, then Save
                        keeps it for every chat in this project.
                      </span>
                    ) : null}
                    {!project.instructions && defaultInstructions && instructions.trim() ? (
                      <span className="mt-1 block text-xs text-amber-700 dark:text-amber-400">
                        A developer’s standing brief, not saved yet — change it as you like, then
                        Save keeps it for every chat in this project.
                      </span>
                    ) : null}
                  </div>
                  <ProjectModel project={project} />
                  <div className="flex items-center gap-2">
                    {saveError ? <p className="text-sm text-red-600">{saveError}</p> : null}
                    {savedAt && !dirty ? <p className="text-xs text-gray-500">Saved.</p> : null}
                    <button
                      type="button"
                      disabled={!canSave(about)}
                      onClick={() => void save()}
                      className={`${buttonClass()} ml-auto`}
                    >
                      {saving ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2 text-sm">
                  {project.description && variant !== 'code' ? (
                    <p className="break-words">{project.description}</p>
                  ) : null}
                  {project.instructions ? (
                    <div>
                      <p className="text-xs font-medium text-gray-500">Instructions</p>
                      <p className="whitespace-pre-wrap break-words">{project.instructions}</p>
                    </div>
                  ) : (
                    <p className="text-gray-500">No instructions.</p>
                  )}
                </div>
              )}
            </section>

            {variant === 'code' ? null : (
              <ProjectTeamCard className={sectionClass} projectId={project.id} canEdit={canEdit} />
            )}

            <ArtifactsCard
              className={sectionClass}
              projectId={project.id}
              projectName={project.name}
              files={files}
              alwaysTokens={alwaysTokens}
              canEdit={canEdit}
              viewerSubject={viewerSubject}
            />

            <section className={sectionClass} {...memoryAnchor}>
              <div className="mb-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">Memory</h2>
                  {canEdit && memory.entries.length > 0 ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void forget('all')}
                      className="ml-auto text-xs text-red-600 hover:underline dark:text-red-400"
                    >
                      Forget all
                    </button>
                  ) : null}
                </div>
                <p className="text-xs text-gray-500">
                  Notes the assistant keeps across this project's chats.
                </p>
              </div>
              {memory.summary ? (
                <p className="mb-2 rounded-md bg-gray-50 p-2 text-sm dark:bg-gray-900">
                  {memory.summary}
                </p>
              ) : null}
              {memory.entries.length === 0 ? (
                <p className="text-sm text-gray-500">Nothing remembered yet.</p>
              ) : (
                <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
                  {memory.entries.map((entry) => (
                    <li key={entry.id} className="flex items-start gap-2 py-1.5">
                      <span className="min-w-0 flex-1">
                        {entry.content}
                        <span className="block text-xs text-gray-500">
                          <LocalTime at={entry.createdAt} format="date" />
                          {entry.authorName ? ` · ${entry.authorName}` : ''}
                        </span>
                      </span>
                      {canEdit ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void forget([entry.id])}
                          aria-label="Forget this note"
                          className="rounded p-1 text-gray-400 hover:text-red-600"
                        >
                          <Icon path={ICONS.trash} className="h-4 w-4" />
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {canEdit ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void addNote();
                  }}
                  className="mt-2 flex gap-2"
                >
                  <input
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Add a note the assistant should remember"
                    maxLength={500}
                    className={inputClass}
                  />
                  <button
                    type="submit"
                    disabled={busy || !note.trim()}
                    className={buttonClass('secondary')}
                  >
                    Add
                  </button>
                </form>
              ) : null}
            </section>

            {variant === 'code' ? null : chatsSection}

            <ProjectToolSettings projectId={project.id} className={sectionClass} />

            {role === 'owner' ? (
              <section className={sectionClass}>
                <h2 className="mb-2 text-sm font-semibold">Danger zone</h2>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className={buttonClass('danger')}
                >
                  Delete project
                </button>
              </section>
            ) : null}
          </div>
        </div>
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
      {confirmDelete ? (
        <Modal title="Delete project" onClose={() => setConfirmDelete(false)}>
          <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
            {variant === 'code'
              ? 'The project’s checkout on the sandbox, its environment variables, memory and shares are deleted — anything not pushed is lost. Chats inside it are kept and simply leave the project.'
              : "The project's files, memory and shares are deleted. Chats inside it are kept and simply leave the project."}
          </p>
          <DialogFooter
            busy={busy}
            error={null}
            label="Delete"
            danger
            onCancel={() => setConfirmDelete(false)}
            onConfirm={() => void remove()}
          />
        </Modal>
      ) : null}
    </div>
  );
}
