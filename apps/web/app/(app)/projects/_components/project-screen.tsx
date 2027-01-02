'use client';

/**
 * One project: its name and how it is going, then a tab each for where
 * things stand, the plan, the charter and the people. Every change is one call, after
 * which the project is read again and drawn as it now is. What each
 * person is offered and what a form sends are project-screen.model.ts's.
 */

import { useEffect, useReducer, type Dispatch, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { CLOSED_LABEL } from '@/lib/projects/closing';
import { health, peopleCount, shortDay, type ProjectView } from '@/lib/projects/plan';
import type { ComposerSetup } from '@/lib/projects/composer-setup';
import { openDecisions } from '@/lib/projects/decisions';
import { isTeam, readsAlong, ROLE_LABEL, type ProjectRole } from '@/lib/projects/roles';
import { Badge, Button, Count, Notice } from '@renkei/ui';
import { canAnswerRequests, openRequests } from '@/lib/projects/asking';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { MoreTabs, TabRuler, useTabOverflow } from '@/components/tab-overflow';
import type { Person } from '../../chat/_components/share-modal.model';
import AsksTab from './asks-tab';
import { Faces, HealthBadge } from './bits';
import CharterTab from './charter-tab';
import ChatTab from './chat-tab';
import DecisionsTab from './decisions-tab';
import OverviewTab from './overview-tab';
import FilesTab from './files-tab';
import PeopleTab from './people-tab';
import PlanTab from './plan-tab';
import ProjectForms from './project-forms';
import { chatPlaceholder } from './chat-tab.model';
import ProjectComposer from './project-composer';
import RisksTab from './risks-tab';
import UpdatesTab from './updates-tab';
import {
  allowsOf,
  asOffered,
  calls,
  closingOffers,
  initScreen,
  offers,
  screenReducer,
  tabsFor,
  type Call,
  type MyBot,
  type ProjectTab,
  type ScreenAction,
  type ScreenState,
} from './project-screen.model';

/** What every tab is handed: the screen's state, and the two ways to change it. */
export interface TabProps {
  state: ScreenState;
  dispatch: Dispatch<ScreenAction>;
  /** Make a call, then read the project again; whether it went through. */
  act: (call: Call | null) => Promise<boolean>;
  /** Read the project again, after a change made some other way (a file sent up). */
  reread: () => Promise<void>;
  today: string;
}

const TAB_ON = 'border-blue-600 text-blue-700 font-medium dark:border-blue-400 dark:text-blue-300';
const TAB_OFF =
  'border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100';
const TAB = '-mb-px shrink-0 border-b-2 pb-2 whitespace-nowrap';

/**
 * A project screen's state and its one way of changing the project: make
 * the call, then read the project again. Shared by the project's own
 * screen and a deliverable's.
 */
export function useProjectScreen(loaded: ProjectView, me: string, today: string): TabProps {
  const router = useRouter();
  const [state, dispatch] = useReducer(screenReducer, { project: loaded, me }, initScreen);
  const { project } = state;
  const may = offers(project);

  useEffect(() => {
    if (!may.people) return;
    void getJson<{ people: Person[] }>('/api/chat/people').then((result) => {
      if (result.data) dispatch({ type: 'peopleLoaded', people: result.data.people });
    });
  }, [may.people]);

  // What the person being added may be given here, asked once for each.
  const newcomer = state.form?.kind === 'person' ? (state.form.chosen?.subject ?? null) : null;
  const ceilingKnown = newcomer === null || allowsOf(state, newcomer) !== null;
  useEffect(() => {
    if (newcomer === null || ceilingKnown) return;
    void getJson<{ allows: ProjectRole[] }>(
      `/api/projects/${project.id}/ceilings?subject=${encodeURIComponent(newcomer)}`
    ).then((result) => {
      if (result.data) {
        dispatch({ type: 'ceilingLoaded', subject: newcomer, allows: result.data.allows });
      }
    });
  }, [newcomer, ceilingKnown, project.id]);

  const choosingBot = state.form?.kind === 'bot' && state.myBots === null;
  useEffect(() => {
    if (!choosingBot) return;
    void getJson<{ agents: MyBot[] }>('/api/agents').then((result) => {
      dispatch({
        type: 'botsLoaded',
        bots: (result.data?.agents ?? []).map(({ id, name, description }) => ({
          id,
          name,
          description,
        })),
      });
    });
  }, [choosingBot]);

  const reread = async (notice?: string) => {
    const fresh = await getJson<ProjectView>(`/api/projects/${project.id}`);
    if (!fresh.data) {
      // The project is gone, or this person is no longer on it: back to the list.
      router.push('/projects');
      router.refresh();
      return;
    }
    dispatch({ type: 'saved', project: fresh.data, notice });
    router.refresh();
  };

  const act = async (call: Call | null) => {
    if (!call) return false;
    dispatch({ type: 'sent' });
    const result = await sendJsonFull(call.url, call.method, call.body);
    if (result.error) {
      dispatch({ type: 'failed', error: result.error });
      return false;
    }
    await reread(call.done);
    return true;
  };

  return { state, dispatch, act, reread, today };
}

export default function ProjectScreen({
  project: loaded,
  me,
  tab: asked,
  today,
  composer,
  chats,
}: {
  project: ProjectView;
  me: string;
  tab: ProjectTab;
  today: string;
  /** What the Chat tab's box needs from the server. */
  composer: ComposerSetup;
  /** The person may use chat: without it there is no Chat tab and no box to ask in. */
  chats: boolean;
}) {
  const tabsAnchor = useCoachAnchor('project-tabs');
  const screen = useProjectScreen(loaded, me, today);
  const { state, dispatch, act } = screen;
  const { project } = state;
  // A project that ended is offered to everyone as something to read.
  const tabProps = { ...screen, state: { ...state, project: asOffered(project) } };
  const may = offers(tabProps.state.project);
  const ending = closingOffers(project);
  const closed = project.closed;
  // On a narrow screen the tabs that do not fit go under More.
  const tabs = tabsFor(project, chats);
  // A tab this person does not have reads as the Overview.
  const tab = tabs.some((item) => item.id === asked) ? asked : 'overview';
  const { row, ruler, shown, more } = useTabOverflow(
    tabs.map((item) => item.id),
    tab
  );
  // Whoever answers asks sees how many are waiting; whoever votes, how many decisions are open.
  const waiting: Partial<Record<ProjectTab, number>> = {
    asks: canAnswerRequests(project.myRole) ? openRequests(project.requests) : 0,
    decisions: isTeam(project.myRole) ? openDecisions(project.decisions) : 0,
  };
  const waitingIn = (ids: readonly ProjectTab[]) =>
    ids.reduce((sum, id) => sum + (waiting[id] ?? 0), 0);
  const tabHref = (id: ProjectTab) =>
    id === 'overview' ? `/projects/${project.id}` : `/projects/${project.id}?tab=${id}`;
  const moreBadge = waitingIn(more) > 0 ? <Count>{waitingIn(more)}</Count> : undefined;
  const tabLabel = (item: (typeof tabs)[number]) => (
    <>
      {item.label}
      {waitingIn([item.id]) > 0 ? <Count className="ml-1.5">{waitingIn([item.id])}</Count> : null}
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <header className="border-b border-gray-200 px-4 pt-3 dark:border-gray-800">
          <p className="text-sm">
            <Link href="/projects" className="text-blue-600 hover:underline dark:text-blue-400">
              Projects
            </Link>
            <span className="text-gray-400"> / </span>
            <span className="text-gray-600 dark:text-gray-400">{project.name}</span>
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="text-xl font-semibold">{project.name}</h1>
            <HealthBadge health={health(project, today)} />
            <Badge>
              {project.myRole === 'manager' ? 'You run this project' : ROLE_LABEL[project.myRole]}
            </Badge>
            <span className="flex-1" />
            <span className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
              <Faces members={project.members} most={6} />
              {peopleCount(project.members, project.bots)}
            </span>
            {may.plan ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  dispatch({
                    type: 'opened',
                    form: {
                      kind: 'project',
                      name: project.name,
                      goal: project.goal ?? '',
                      targetDate: project.targetDate ?? '',
                    },
                  })
                }
              >
                Edit details
              </Button>
            ) : null}
          </div>
          {closed ? (
            <Notice tone={closed.as === 'completed' ? 'success' : 'info'} className="mt-3">
              <p className="font-medium">
                {CLOSED_LABEL[closed.as]} {shortDay(closed.at.slice(0, 10), today)}
                {closed.by
                  ? ` by ${project.members.find((member) => member.subject === closed.by)?.name ?? 'someone who has left'}`
                  : ''}
                {closed.archived ? ' · archived' : ''}
              </p>
              {closed.note ? <p className="whitespace-pre-wrap">{closed.note}</p> : null}
              {ending.reopen ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={state.busy}
                    onClick={() => void act(calls(project.id).reopenProject())}
                  >
                    Open again
                  </Button>
                  {ending.archive ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={state.busy}
                      onClick={() =>
                        void act(calls(project.id).archiveProject(ending.archive === 'Archive'))
                      }
                    >
                      {ending.archive}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </Notice>
          ) : null}
          <div ref={row} className="relative mt-3 flex items-start text-sm">
            <nav
              aria-label="Project"
              className="flex min-w-0 flex-1 gap-5 overflow-x-clip"
              {...tabsAnchor}
            >
              {tabs
                .filter((item) => shown.includes(item.id))
                .map((item) => (
                  <TabLink
                    key={item.id}
                    id={item.id}
                    href={tabHref(item.id)}
                    current={item.id === tab}
                  >
                    {tabLabel(item)}
                  </TabLink>
                ))}
            </nav>
            <MoreTabs
              menuLabel="More of the project"
              className={`${TAB} ${TAB_OFF}`}
              badge={moreBadge}
              items={tabs
                .filter((item) => more.includes(item.id))
                .map((item) => ({
                  id: item.id,
                  label: tabLabel(item),
                  href: tabHref(item.id),
                }))}
            />
            <TabRuler rulerRef={ruler} className="gap-5" moreClassName={TAB} moreBadge={moreBadge}>
              {tabs.map((item) => (
                <span key={item.id} className={`${TAB} font-medium`}>
                  {tabLabel(item)}
                </span>
              ))}
            </TabRuler>
          </div>
        </header>
        <div className="mx-auto max-w-5xl space-y-4 p-4">
          {state.error && !state.form ? <Notice tone="error">{state.error}</Notice> : null}
          {tab === 'plan' ? (
            <PlanTab {...tabProps} />
          ) : tab === 'risks' ? (
            <RisksTab {...tabProps} />
          ) : tab === 'charter' ? (
            <CharterTab {...tabProps} />
          ) : tab === 'people' ? (
            <PeopleTab {...tabProps} />
          ) : tab === 'chat' ? (
            <ChatTab {...tabProps} />
          ) : tab === 'asks' ? (
            <AsksTab {...tabProps} />
          ) : tab === 'decisions' ? (
            <DecisionsTab {...tabProps} />
          ) : tab === 'updates' ? (
            <UpdatesTab {...tabProps} />
          ) : tab === 'files' ? (
            <FilesTab {...tabProps} />
          ) : (
            <OverviewTab {...tabProps} />
          )}
        </div>
      </div>
      {chats && (tab === 'chat' || tab === 'overview') && !closed ? (
        <ProjectComposer
          projectId={project.id}
          placeholder={chatPlaceholder(readsAlong(project.myRole))}
          setup={composer}
          tools={!readsAlong(project.myRole)}
        />
      ) : null}
      <ProjectForms {...tabProps} />
    </div>
  );
}

/** One of the project's tabs, which a tour can point at. */
function TabLink({
  id,
  href,
  current,
  children,
}: {
  id: ProjectTab;
  href: string;
  current: boolean;
  children: ReactNode;
}) {
  const anchor = useCoachAnchor(`project-tab-${id}`);
  return (
    <Link
      href={href}
      aria-current={current ? 'page' : undefined}
      className={`${TAB} ${current ? TAB_ON : TAB_OFF}`}
      {...anchor}
    >
      {children}
    </Link>
  );
}
