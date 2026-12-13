'use client';

/**
 * Start a project: what it is called and for, when it needs to be done,
 * who is on it, and the plan it begins with — shown beside the form as
 * it will be made. What the form decides is new-project.model.ts's.
 */

import { useEffect, useReducer } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import PersonFace from '@/components/person-face';
import { Icon, ICONS } from '@/components/icons';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { shortDay } from '@/lib/projects/plan';
import { isProjectRole, PROJECT_ROLES, ROLE_LABEL } from '@/lib/projects/roles';
import {
  Badge,
  Button,
  buttonClass,
  Card,
  chipClass,
  Field,
  IconButton,
  Input,
  menuClass,
  menuItemClass,
  Notice,
  Select,
  Textarea,
} from '@renkei/ui';
import { personName, type Person } from '../../chat/_components/share-modal.model';
import {
  canCreate,
  createRequest,
  firstPlan,
  initialNewProject,
  newProjectReducer,
  teamSuggestions,
  type FirstPlan,
} from './new-project.model';

const PLANS: { id: FirstPlan; label: string }[] = [
  { id: 'starter', label: 'A starter plan' },
  { id: 'blank', label: 'A blank plan' },
];

const CHOSEN =
  'border-blue-600 bg-blue-50 font-medium text-blue-700 dark:border-blue-400 dark:bg-blue-900/30 dark:text-blue-300';

export default function NewProject({
  me,
  today,
}: {
  me: { subject: string; name: string };
  today: string;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(newProjectReducer, initialNewProject);
  const suggestions = teamSuggestions(state);
  const plan = firstPlan(state);

  useEffect(() => {
    void getJson<{ people: Person[] }>('/api/chat/people').then((result) => {
      if (result.data) dispatch({ type: 'peopleLoaded', people: result.data.people });
    });
  }, []);

  const create = async () => {
    if (!canCreate(state)) return;
    dispatch({ type: 'sent' });
    const result = await sendJsonFull<{ projectId: string }>(
      '/api/projects',
      'POST',
      createRequest(state)
    );
    if (result.error || !result.data) {
      dispatch({ type: 'failed', error: result.error ?? 'The project could not be created.' });
      return;
    }
    router.push(`/projects/${result.data.projectId}`);
    router.refresh();
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-gray-200 px-4 text-sm dark:border-gray-800">
        <Link href="/projects" className="text-blue-600 hover:underline dark:text-blue-400">
          Projects
        </Link>
        <span className="text-gray-400">/</span>
        <h1 className="font-semibold">Start a project</h1>
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
        className="mx-auto grid max-w-5xl gap-4 p-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
      >
        <Card padding="lg" className="space-y-5">
          <Field label="What is it called?">
            {(id) => (
              <Input
                id={id}
                autoFocus
                value={state.name}
                onChange={(event) => dispatch({ type: 'nameChanged', name: event.target.value })}
                maxLength={200}
                placeholder="Client onboarding portal"
              />
            )}
          </Field>
          <Field label="What are you trying to get done?">
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                value={state.goal}
                onChange={(event) => dispatch({ type: 'goalChanged', goal: event.target.value })}
                maxLength={2000}
                placeholder="Give new clients one place to sign their paperwork and meet their team."
              />
            )}
          </Field>
          <Field label="When does it need to be done?">
            {(id) => (
              <Input
                id={id}
                type="date"
                value={state.targetDate}
                min={today}
                onChange={(event) =>
                  dispatch({ type: 'targetChanged', targetDate: event.target.value })
                }
                className="max-w-52"
              />
            )}
          </Field>

          <div>
            <p className="mb-2 text-sm font-medium">Who is on it?</p>
            <ul className="space-y-2">
              <li className="flex items-center gap-3 text-sm">
                <PersonFace subject={me.subject} name={me.name} />
                <span className="min-w-0 flex-1 truncate font-medium">{me.name} (you)</span>
                <Badge>{ROLE_LABEL.manager}</Badge>
              </li>
              {state.team.map(({ person, role }) => (
                <li key={person.subject} className="flex items-center gap-3 text-sm">
                  <PersonFace subject={person.subject} name={personName(person)} />
                  <span className="min-w-0 flex-1 truncate font-medium">{personName(person)}</span>
                  <Select
                    uiSize="sm"
                    aria-label={`${personName(person)}'s role`}
                    value={role}
                    onChange={(event) => {
                      if (isProjectRole(event.target.value))
                        dispatch({
                          type: 'roleChanged',
                          subject: person.subject,
                          role: event.target.value,
                        });
                    }}
                    className="w-auto"
                  >
                    {PROJECT_ROLES.map((option) => (
                      <option key={option} value={option}>
                        {ROLE_LABEL[option]}
                      </option>
                    ))}
                  </Select>
                  <IconButton
                    size="sm"
                    label={`Take ${personName(person)} off the list`}
                    onClick={() => dispatch({ type: 'personRemoved', subject: person.subject })}
                  >
                    <Icon path={ICONS.close} className="h-4 w-4" />
                  </IconButton>
                </li>
              ))}
            </ul>
            <div className="relative mt-3 max-w-sm">
              <Input
                uiSize="sm"
                aria-label="Add a person"
                value={state.query}
                onChange={(event) => dispatch({ type: 'typed', query: event.target.value })}
                placeholder="Add a person by name or email"
              />
              {suggestions.length > 0 ? (
                <ul className={`${menuClass()} absolute z-10 mt-1 w-full overflow-hidden`}>
                  {suggestions.map((person) => (
                    <li key={person.subject}>
                      <button
                        type="button"
                        onClick={() => dispatch({ type: 'personAdded', person })}
                        className={`${menuItemClass()} block w-full`}
                      >
                        {personName(person)}
                        {person.displayName ? (
                          <span className="ml-1 text-xs text-gray-500">{person.email}</span>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              Anyone in your organization. You can add people and change roles later.
            </p>
          </div>

          <div>
            <p className="mb-2 text-sm font-medium">Start from</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Start from">
              {PLANS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={state.plan === option.id}
                  onClick={() => dispatch({ type: 'planChosen', plan: option.id })}
                  className={state.plan === option.id ? `${chipClass()} ${CHOSEN}` : chipClass()}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </Card>

        <Card
          padding="lg"
          title="Your first plan"
          actions={<Badge>Change anything later</Badge>}
          className="self-start"
        >
          {plan.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-400">
              No milestones to begin with. Add them on the project&apos;s Plan once it exists.
            </p>
          ) : (
            <ol className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
              {plan.map((milestone, index) => (
                <li key={milestone.name} className="py-2.5">
                  <span className="flex items-center gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-semibold text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
                      {index + 1}
                    </span>
                    <span className="flex-1 font-medium">{milestone.name}</span>
                    <span className="text-xs text-gray-500">
                      {milestone.dueDate ? shortDay(milestone.dueDate, today) : 'No date yet'}
                    </span>
                  </span>
                  {milestone.deliverables.length > 0 ? (
                    <span className="mt-1 ml-9 block text-xs text-gray-500 dark:text-gray-400">
                      {milestone.deliverables.join(' · ')}
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
          {state.error ? (
            <Notice tone="error" className="mt-4">
              {state.error}
            </Notice>
          ) : null}
          <div className="mt-5 flex items-center gap-2">
            <Button type="submit" disabled={!canCreate(state)}>
              {state.busy ? 'Creating…' : 'Create project'}
            </Button>
            <Link href="/projects" className={buttonClass('secondary')}>
              Cancel
            </Link>
          </div>
        </Card>
      </form>
    </div>
  );
}
