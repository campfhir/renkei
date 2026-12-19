'use client';

/**
 * A space's page: a header (back, the name and its rename, the "⋯"
 * menu, New chat) over a row of tabs, one short screen each
 * (space-page.model.ts says which a space has and what the address
 * calls them). Chats is what the page opens on: the chats inside the
 * space, open or archived.
 * Actions or Pipelines (a code space on GitHub or Bitbucket) is the
 * caller's `pipelines`, the repository's newest runs, and Environments
 * its `environments`: where its pipelines deploy, by branch.
 * Repository (a code space on a git host) is the repository strip over
 * the caller's `rail` — pulls, commits, services, environment — and the
 * README. Knowledge is
 * what every chat starts out knowing: instructions, files, memory.
 * Settings is what is set once: description, model, team, tool
 * permissions, delete. Every change goes through a route and refreshes
 * the server data. Every chat in a code space works in a worktree of
 * its own, so New chat there goes through the API and any number may be
 * open at once.
 *
 * The tabs that do not fit the row's width go under More at its end
 * (components/tab-overflow.tsx), rather than the row scrolling sideways.
 */

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Icon, ICONS } from '@/components/icons';
import { sendJsonFull } from '@/lib/fetch-json';
import { chatClient } from '@/lib/chat/client';
import type { SpaceView as SpaceViewData } from '@/lib/chat/space-view';
import ShareModal from './share-modal';
import ToolsDialog from './tools-dialog';
import { lockedConnectors } from '@/lib/chat/tool-config';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { MoreTabs, TAB, TabRuler, tabClass, useTabOverflow } from '@/components/tab-overflow';
import DownloadSpaceModal from '../../code/_components/download-space';
import OverflowMenu, { type OverflowItem } from './overflow-menu';
import SpaceChats, { type SpaceTokenUsage } from './space-chats';
import SpaceKnowledge from './space-knowledge';
import SpaceSettings from './space-settings';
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
} from './space-about.model';
import { spaceTabs, tabForKey, tabFromParam, tabQuery, type SpaceTab } from './space-page.model';
import type { PipelineHost } from '../../code/_components/pipeline-runs.model';
import { buttonClass, iconButtonClass } from '@renkei/ui';

const sectionClass = 'rounded-lg border border-gray-200 p-4 dark:border-gray-800';

export default function SpaceView({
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
  host = null,
  pipelines = null,
  environments = null,
}: {
  initial: SpaceViewData;
  /**
   * A code space is a chat space with a repository on it: the same
   * page, listed under Code, deleted through the code route (which takes
   * the checkout and the environment with it), with the repository
   * `strip` over the caller's `rail` of cards on its Repository tab (a
   * local space's, its machine, over its chats and its Files).
   */
  variant?: 'chat' | 'code';
  strip?: ReactNode;
  rail?: ReactNode;
  /**
   * What the instructions field starts as when the space has none —
   * shown so it can be read and changed, kept the moment Save is pressed.
   */
  defaultInstructions?: string | null;
  /**
   * A code space's README section (code/_components/readme-section.tsx),
   * on the Repository tab in place of a typed description — the repository describes
   * itself. An element, because the page streams it in behind a Suspense
   * boundary: the text comes from the repository's git host.
   */
  readme?: ReactNode;
  /**
   * Token spend: the space's total and each chat's own (input + output,
   * `chat_turns` summed across every turn) — a code space's only, shown
   * on the chats list.
   */
  usage?: SpaceTokenUsage | null;
  /**
   * A code space's checkout can be downloaded as a zip (download-space.tsx):
   * "Download offline copy" in the header's menu, named after the repository.
   */
  download?: { repoFullName: string } | null;
  /**
   * A local code space: its files are on the person's own machine, and
   * its chats work there while the Renkei CLI is connected. The page shows
   * nothing that asks a sandbox checkout or a git host (pull request
   * badges, issue cards).
   */
  local?: boolean;
  /** A local code space's Files tab (code/_components/local-files.tsx). */
  files?: ReactNode;
  /**
   * The git host a code space's repository is on, which gives it a tab
   * of its runs named as the host names them (space-page.model.ts).
   */
  host?: PipelineHost | null;
  /**
   * That tab (code/_components/pipeline-runs.tsx). An element, because
   * the page streams it in behind a Suspense boundary: the runs come from
   * the git host.
   */
  pipelines?: ReactNode;
  /**
   * Its Environments tab (code/_components/environments-page.tsx): the
   * environments it deploys to, their branches, and by branch the
   * pipeline, its runs and its variables.
   */
  environments?: ReactNode;
}) {
  const router = useRouter();
  const { space, role, chats } = initial;
  const canEdit = role !== 'viewer';
  const base = `/api/spaces/${space.id}`;
  const indexHref = variant === 'code' ? `/code` : `/spaces`;

  // Which tab is in front is the address's to say (`?tab=`), so a link,
  // Back and a refresh all land where the person was.
  const tabs = useMemo(() => spaceTabs({ variant, local, host }), [variant, local, host]);
  const tabIds = useMemo(() => tabs.map((item) => item.id), [tabs]);
  const tab = tabFromParam(useSearchParams().get('tab'), tabs);
  // What fits the row's width stays in it; the rest is under More.
  const { row, ruler, shown, more } = useTabOverflow(tabIds, tab);
  const tabsId = useId();
  const showTab = (next: SpaceTab) => {
    if (next === tab) return;
    const { pathname, search } = window.location;
    window.history.pushState(null, '', `${pathname}${tabQuery(next, search)}`);
  };
  const tabAnchors: Partial<Record<SpaceTab, ReturnType<typeof useCoachAnchor>>> = {
    knowledge: useCoachAnchor('space-knowledge-tab'),
    settings: useCoachAnchor('space-settings-tab'),
  };

  // What the page edits about the space itself: space-about.model.ts.
  // Held here, above the tabs, so a draft survives a look at another one.
  const [about, dispatchAbout] = useReducer(
    aboutReducer,
    { space, defaultInstructions },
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

  // A code space's New chat: another chat beside the others, with a
  // worktree of its own on its first turn.
  const startNewChat = async () => {
    setStartingChat(true);
    setNewChatError(null);
    const created = await chatClient.createChat({ spaceId: space.id });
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
          aria-label={variant === 'code' ? 'Back to Code' : 'Back to Spaces'}
          title={variant === 'code' ? 'Back to Code' : 'Back to Spaces'}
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
              aria-label="Space name"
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
                {space.name}
              </h1>
              {canEdit ? (
                <button
                  type="button"
                  onClick={startRenaming}
                  aria-label="Rename space"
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
              ? `Your ${variant === 'code' ? 'code ' : ''}space`
              : `Shared by ${space.ownerName ?? 'its owner'} · you can ${canEdit ? 'edit' : 'view'}`}
          </p>
        </div>
        {/* Tools, Download and Share behind one "⋯" (overflow-menu.tsx):
            the header keeps the name and New chat; the popover and
            dialogs open from the items and outlive the menu. */}
        {canEdit ? (
          <span className="relative">
            <ToolsDialog
              selected={space.toolConfig?.connectors ?? null}
              onChange={async (next) => {
                await sendJsonFull(base, 'PATCH', {
                  toolConfig: next ? { connectors: next } : null,
                });
                router.refresh();
              }}
              context="space"
              kind={variant === 'code' ? 'code' : 'chat'}
              locked={lockedConnectors(variant === 'code' && !local ? 'code' : 'chat')}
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
            href={`/chat/new?space=${space.id}`}
            // Opening it creates a chat in the space; only a click may do that.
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
        ref={row}
        className="relative flex items-start border-b border-gray-200 px-4 dark:border-gray-800"
      >
        <div
          role="tablist"
          aria-label="Space sections"
          className="flex min-w-0 flex-1 gap-5 overflow-x-clip"
          onKeyDown={(event) => {
            const next = tabForKey(event.key, tab, tabs);
            if (!next) return;
            event.preventDefault();
            showTab(next);
            // A tab under More is brought into the row as it opens; focus it once drawn.
            requestAnimationFrame(() => document.getElementById(`${tabsId}-${next}`)?.focus());
          }}
        >
          {tabs
            .filter((item) => shown.includes(item.id))
            .map((item) => {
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
                  className={tabClass(current)}
                  {...tabAnchors[item.id]}
                >
                  <TabFace label={item.label} count={item.id === 'chats' ? chats.length : 0} />
                </button>
              );
            })}
        </div>
        <MoreTabs
          menuLabel="More about the space"
          // The header's "⋯" is More already.
          buttonLabel="More sections"
          anchor={more.map((id) => tabAnchors[id]).find(Boolean)}
          className={tabClass(false)}
          items={tabs
            .filter((item) => more.includes(item.id))
            .map((item) => ({
              id: item.id,
              label: <TabFace label={item.label} count={item.id === 'chats' ? chats.length : 0} />,
            }))}
          onPick={showTab}
        />
        <TabRuler rulerRef={ruler} className="gap-5" moreClassName={TAB}>
          {tabs.map((item) => (
            <span key={item.id} className={TAB}>
              <TabFace label={item.label} count={item.id === 'chats' ? chats.length : 0} />
            </span>
          ))}
        </TabRuler>
      </div>

      <div
        role="tabpanel"
        id={`${tabsId}-panel`}
        aria-labelledby={`${tabsId}-${tab}`}
        // Environments lays a branch's pipeline beside its list: it takes more room.
        className={`mx-auto space-y-4 p-4 ${
          tab === 'environments' ? 'max-w-6xl' : variant === 'code' ? 'max-w-5xl' : 'max-w-3xl'
        }`}
      >
        {tab === 'chats' ? (
          <>
            {/* A local space has no Repository tab: whether its machine is
                connected is what its chats wait on, so it heads them. */}
            {local ? <div className="min-w-0">{strip}</div> : null}
            <SpaceChats
              spaceId={space.id}
              chats={chats}
              archivedChats={initial.archivedChats}
              variant={variant}
              local={local}
              usage={usage}
              className={sectionClass}
            />
          </>
        ) : null}
        {tab === 'pipelines' ? pipelines : null}
        {tab === 'environments' ? environments : null}
        {tab === 'files' ? (
          <>
            <div className="min-w-0">{strip}</div>
            {files}
          </>
        ) : null}
        {tab === 'repository' ? (
          <>
            <div className="min-w-0">{strip}</div>
            <div className="grid items-start gap-4 lg:grid-cols-2">{rail}</div>
            {readme}
          </>
        ) : null}
        {tab === 'knowledge' ? (
          <SpaceKnowledge
            initial={initial}
            variant={variant}
            about={about}
            dispatchAbout={dispatchAbout}
            onSave={() => void save('instructions')}
            onOpenRefine={() => void openRefine()}
            onRefine={() => void refine()}
            briefUnsaved={
              !space.instructions && !!defaultInstructions && !!about.fields.instructions.trim()
            }
            className={sectionClass}
          />
        ) : null}
        {tab === 'settings' ? (
          <SpaceSettings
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
        <DownloadSpaceModal
          spaceId={space.id}
          repoFullName={download.repoFullName}
          onClose={() => setDownloadOpen(false)}
        />
      ) : null}
      {share ? (
        <ShareModal
          kind="space"
          resourceId={space.id}
          title={`Share “${space.name}”`}
          onClose={() => setShare(false)}
        />
      ) : null}
    </div>
  );
}

/** A tab's words, and for Chats how many there are. */
function TabFace({ label, count }: { label: string; count: number }) {
  return (
    <>
      {label}
      {count > 0 ? <span className="ml-1.5 font-normal text-gray-500">{count}</span> : null}
    </>
  );
}
