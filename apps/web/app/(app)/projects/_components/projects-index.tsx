import Link from 'next/link';
import { Icon, ICONS } from '@/components/icons';
import { Badge, buttonClass, cardClass } from '@renkei/ui';
import { SHELF_LABEL, SHELVES, shelved, type Shelf } from '@/lib/projects/closing';
import {
  dayLabel,
  health,
  nextMilestone,
  peopleCount,
  progress,
  standing,
  type ProjectView,
} from '@/lib/projects/plan';
import { ROLE_LABEL } from '@/lib/projects/roles';
import { Faces, HealthBadge, ProgressBar } from './bits';
import { choiceChip } from './choice-chip';

/**
 * Projects: every project this person is on as a card — how it is
 * going, what is next and when, how far along it is, who is on it and
 * what this person is on it as.
 */
export default function ProjectsIndex({
  projects: all,
  shelf,
  today,
}: {
  projects: ProjectView[];
  /** Which list is showing: the ones running, the ones that ended, the ones put away. */
  shelf: Shelf;
  today: string;
}) {
  const shelves = shelved(all);
  const projects = shelves[shelf];
  // The other lists are offered once there is something on them.
  const tabs = SHELVES.filter((id) => id === 'active' || id === shelf || shelves[id].length > 0);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-gray-200 px-4 dark:border-gray-800">
        <h1 className="flex-1 text-sm font-semibold">Projects</h1>
        <Link href="/projects/new" className={buttonClass()}>
          New project
        </Link>
      </header>
      <div className="mx-auto max-w-5xl space-y-4 p-4">
        <p className="text-sm text-gray-600 dark:text-gray-400">
          A plan with milestones and deliverables, that people work through together.
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
          <Icon path={ICONS.planet} className="h-4 w-4 shrink-0" />
          <span className="flex-1">
            Your shared chats and files are now called <strong>Spaces</strong>. Nothing moved; only
            the name changed.
          </span>
          <Link href="/spaces" className="font-medium hover:underline">
            Open Spaces
          </Link>
        </p>
        {tabs.length > 1 ? (
          <nav aria-label="Which projects" className="flex flex-wrap gap-2">
            {tabs.map((id) => (
              <Link
                key={id}
                href={id === 'active' ? '/projects' : `/projects?show=${id}`}
                aria-current={id === shelf ? 'page' : undefined}
                className={choiceChip(id === shelf)}
              >
                {SHELF_LABEL[id]} · {shelves[id].length}
              </Link>
            ))}
          </nav>
        ) : null}
        {projects.length === 0 && shelf !== 'active' ? (
          <p className={`${cardClass('lg')} text-center text-sm text-gray-600 dark:text-gray-400`}>
            {shelf === 'closed'
              ? 'No project has ended that is not archived.'
              : 'Nothing is archived.'}
          </p>
        ) : projects.length === 0 ? (
          <div className={`${cardClass('lg')} text-center`}>
            <p className="font-medium">You are not on a project yet.</p>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
              Start one to lay out what needs to happen, by when, and who is on it.
            </p>
            <Link href="/projects/new" className={`${buttonClass()} mt-4 inline-flex`}>
              Start a project
            </Link>
          </div>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {projects.map((project) => (
              <li key={project.id}>
                <ProjectCard project={project} today={today} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function ProjectCard({ project, today }: { project: ProjectView; today: string }) {
  const next = nextMilestone(project);
  return (
    <Link
      href={`/projects/${project.id}`}
      className={`${cardClass()} block h-full hover:border-gray-300 dark:hover:border-gray-700`}
    >
      <span className="flex items-start gap-3">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{project.name}</span>
          {project.goal ? (
            <span className="mt-0.5 line-clamp-2 text-sm text-gray-600 dark:text-gray-400">
              {project.goal}
            </span>
          ) : null}
        </span>
        <HealthBadge health={health(project, today)} />
      </span>
      <span className="mt-3 flex items-center gap-1.5 text-sm text-gray-700 dark:text-gray-300">
        <Icon path={ICONS.flag} className="h-4 w-4 shrink-0 text-gray-400" />
        <span className="truncate">
          {project.closed
            ? standing(project, today)
            : next
              ? `Next: ${next.name}${next.dueDate ? ` · ${dayLabel(next.dueDate, today)}` : ''}`
              : project.milestones.length > 0
                ? 'Every milestone is done'
                : 'No plan yet'}
        </span>
      </span>
      <span className="mt-2 block">
        <ProgressBar value={progress(project)} label={`${project.name}: how far along`} />
      </span>
      <span className="mt-3 flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
        <Faces members={project.members} />
        <span className="flex-1">{peopleCount(project.members)}</span>
        <Badge tone={project.myRole === 'manager' ? 'blue' : 'neutral'}>
          {project.myRole === 'manager' ? 'You run this' : ROLE_LABEL[project.myRole]}
        </Badge>
      </span>
    </Link>
  );
}
