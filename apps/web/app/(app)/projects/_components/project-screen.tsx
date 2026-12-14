'use client';

/**
 * One project: its name and how it is going, then a tab each for where
 * things stand, the plan, the charter and the people. Every change is one call, after
 * which the project is read again and drawn as it now is. What each
 * person is offered and what a form sends are project-screen.model.ts's.
 */

import { useEffect, useReducer, useRef, useState, type Dispatch } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { health, peopleCount, type ProjectView } from '@/lib/projects/plan';
import { ROLE_LABEL } from '@/lib/projects/roles';
import { Badge, Button, Count, Notice } from '@renkei/ui';
import { canAnswerRequests, openRequests } from '@/lib/projects/asking';
import type { Person } from '../../chat/_components/share-modal.model';
import AskTab from './ask-tab';
import { Faces, HealthBadge } from './bits';
import CharterTab from './charter-tab';
import OverviewTab from './overview-tab';
import FilesTab from './files-tab';
import PeopleTab from './people-tab';
import PlanTab from './plan-tab';
import ProjectForms from './project-forms';
import RequestsTab from './requests-tab';
import UpdatesTab from './updates-tab';
import {
  initScreen,
  offers,
  PROJECT_TABS,
  screenReducer,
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
const TABS_FADE = '[mask-image:linear-gradient(to_right,black_calc(100%-3rem),transparent)]';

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

  const reread = async () => {
    const fresh = await getJson<ProjectView>(`/api/projects/${project.id}`);
    if (!fresh.data) {
      // The project is gone, or this person is no longer on it: back to the list.
      router.push('/projects');
      router.refresh();
      return;
    }
    dispatch({ type: 'saved', project: fresh.data });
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
    await reread();
    return true;
  };

  return { state, dispatch, act, reread, today };
}

export default function ProjectScreen({
  project: loaded,
  me,
  tab,
  today,
}: {
  project: ProjectView;
  me: string;
  tab: ProjectTab;
  today: string;
}) {
  const tabProps = useProjectScreen(loaded, me, today);
  const { state, dispatch } = tabProps;
  const { project } = state;
  const may = offers(project);
  // On a narrow screen the tabs scroll sideways: the open one is brought
  // into view, and the row fades out where more of them wait.
  const tabs = useRef<HTMLElement>(null);
  const [moreTabs, setMoreTabs] = useState(false);
  const measureTabs = () => {
    const row = tabs.current;
    if (row) setMoreTabs(row.scrollWidth - row.scrollLeft - row.clientWidth > 8);
  };
  useEffect(() => {
    const row = tabs.current;
    if (!row) return;
    const watching = new ResizeObserver(measureTabs);
    watching.observe(row);
    return () => watching.disconnect();
  }, []);
  useEffect(() => {
    tabs.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [tab]);
  // Whoever answers requests sees how many are waiting.
  const waitingRequests = canAnswerRequests(project.myRole) ? openRequests(project.requests) : 0;

  return (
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
        <nav
          ref={tabs}
          aria-label="Project"
          onScroll={measureTabs}
          className={`mt-3 flex gap-5 overflow-x-auto text-sm [scrollbar-width:none] ${moreTabs ? TABS_FADE : ''}`}
        >
          {PROJECT_TABS.map((item) => (
            <Link
              key={item.id}
              href={
                item.id === 'overview'
                  ? `/projects/${project.id}`
                  : `/projects/${project.id}?tab=${item.id}`
              }
              aria-current={item.id === tab ? 'page' : undefined}
              className={`-mb-px shrink-0 border-b-2 pb-2 whitespace-nowrap ${item.id === tab ? TAB_ON : TAB_OFF}`}
            >
              {item.label}
              {item.id === 'requests' && waitingRequests > 0 ? (
                <Count className="ml-1.5">{waitingRequests}</Count>
              ) : null}
            </Link>
          ))}
        </nav>
      </header>
      <div className="mx-auto max-w-5xl space-y-4 p-4">
        {state.error && !state.form ? <Notice tone="error">{state.error}</Notice> : null}
        {tab === 'plan' ? (
          <PlanTab {...tabProps} />
        ) : tab === 'charter' ? (
          <CharterTab {...tabProps} />
        ) : tab === 'people' ? (
          <PeopleTab {...tabProps} />
        ) : tab === 'ask' ? (
          <AskTab {...tabProps} />
        ) : tab === 'updates' ? (
          <UpdatesTab {...tabProps} />
        ) : tab === 'requests' ? (
          <RequestsTab {...tabProps} />
        ) : tab === 'files' ? (
          <FilesTab {...tabProps} />
        ) : (
          <OverviewTab {...tabProps} />
        )}
      </div>
      <ProjectForms {...tabProps} />
    </div>
  );
}
