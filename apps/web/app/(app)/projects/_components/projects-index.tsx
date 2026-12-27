import Link from 'next/link';
import CoachTarget from '@/components/coach-marks/anchor';
import { Icon, ICONS } from '@/components/icons';
import { Badge, buttonClass, cardClass } from '@renkei/ui';
import { SHELF_LABEL, SHELVES, shelved, type Shelf } from '@/lib/projects/closing';
import type { ComposerSetup } from '@/lib/projects/composer-setup';
import { groupedByRole, LIST_GROUP_LABEL } from '@/lib/projects/listing';
import {
  dayLabel,
  health,
  nextMilestone,
  ORG_WIDE,
  ORG_WIDE_HINT,
  peopleCount,
  progress,
  standing,
  type ProjectView,
} from '@/lib/projects/plan';
import type { PublicProject } from '@/lib/projects/projects';
import { Faces, HealthBadge, ProgressBar } from './bits';
import { choiceChip } from './choice-chip';
import FollowButton from './follow-button';
import ProjectComposer from './project-composer';
import RolesReference from './roles-reference';

/** Which list is showing: the person's own by how each stands, or the public ones they could follow. */
export type IndexShelf = Shelf | 'public';

const EMPTY: Record<Exclude<IndexShelf, 'active'>, string> = {
  closed: 'No project has ended that is not archived.',
  archived: 'Nothing is archived.',
  public: 'No public project to follow.',
};

/**
 * Projects: a chat box about all of them, then every project this
 * person is on as a card, under what they are on it as.
 */
export default function ProjectsIndex({
  projects: all,
  open,
  shelf,
  me,
  today,
  composer,
}: {
  projects: ProjectView[];
  /** The public projects this person is not on. */
  open: PublicProject[];
  shelf: IndexShelf;
  me: string;
  today: string;
  composer: ComposerSetup;
}) {
  const shelves = shelved(all);
  const counts = { ...shelves, public: open };
  // The other lists are offered once there is something on them.
  const tabs: IndexShelf[] = [...SHELVES, 'public' as const].filter(
    (id) => id === 'active' || id === shelf || counts[id].length > 0
  );
  const groups = shelf === 'public' ? [] : groupedByRole(shelves[shelf], me);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-gray-200 px-4 dark:border-gray-800">
          <h1 className="flex-1 text-sm font-semibold">Projects</h1>
          <RolesReference />
          <CoachTarget name="projects-new" as="span">
            <Link href="/projects/new" className={buttonClass()}>
              New project
            </Link>
          </CoachTarget>
        </header>
        <div className="mx-auto max-w-5xl space-y-4 p-4">
          {tabs.length > 1 ? (
            <nav aria-label="Which projects" className="flex flex-wrap gap-2">
              {tabs.map((id) => (
                <Link
                  key={id}
                  href={id === 'active' ? '/projects' : `/projects?show=${id}`}
                  aria-current={id === shelf ? 'page' : undefined}
                  className={choiceChip(id === shelf)}
                >
                  {id === 'public' ? ORG_WIDE : SHELF_LABEL[id]} · {counts[id].length}
                </Link>
              ))}
            </nav>
          ) : null}
          {shelf === 'public' && open.length > 0 ? (
            <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {open.map((project) => (
                <li key={project.id} className={cardClass()}>
                  <p className="font-semibold">{project.name}</p>
                  {project.goal ? (
                    <p className="mt-0.5 line-clamp-2 text-sm text-gray-600 dark:text-gray-400">
                      {project.goal}
                    </p>
                  ) : null}
                  <div className="mt-3 flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                    <span className="flex-1">
                      {project.people} on it · {project.followers} following
                    </span>
                    <FollowButton projectId={project.id} name={project.name} />
                  </div>
                </li>
              ))}
            </ul>
          ) : shelf !== 'active' && groups.length === 0 ? (
            <p
              className={`${cardClass('lg')} text-center text-sm text-gray-600 dark:text-gray-400`}
            >
              {EMPTY[shelf]}
            </p>
          ) : groups.length === 0 ? (
            <div className={`${cardClass('lg')} text-center`}>
              <p className="font-medium">You are not on a project yet.</p>
              <Link href="/projects/new" className={`${buttonClass()} mt-4 inline-flex`}>
                Start a project
              </Link>
            </div>
          ) : (
            groups.map(({ group, projects }) => (
              <section key={group} aria-label={LIST_GROUP_LABEL[group]} className="space-y-2">
                <h2 className="text-xs font-semibold tracking-wide text-gray-500 uppercase">
                  {LIST_GROUP_LABEL[group]} · {projects.length}
                </h2>
                <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {projects.map((project) => (
                    <li key={project.id}>
                      <ProjectCard project={project} today={today} />
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
      {all.length > 0 ? (
        <CoachTarget name="projects-composer" className="shrink-0">
          <ProjectComposer
            projectId={null}
            placeholder="Ask about your projects"
            setup={composer}
          />
        </CoachTarget>
      ) : null}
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
        {project.isPublic ? <Badge title={ORG_WIDE_HINT}>{ORG_WIDE}</Badge> : null}
      </span>
    </Link>
  );
}
