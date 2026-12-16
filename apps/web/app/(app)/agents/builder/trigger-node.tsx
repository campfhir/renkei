'use client';

import {
  describeSchedule,
  describeTriggerMatch,
  triggerEventById,
  type TriggerDraft,
} from '@renkei/agents';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import type { BuilderTrigger } from './agent-builder.model';

export interface AgentChoice {
  id: string;
  name: string;
}

export type { BuilderTrigger };

export function providesOf(draft: TriggerDraft): string[] {
  switch (draft.kind) {
    case 'event':
      return (triggerEventById(draft.eventId)?.provides ?? []).map((entry) => entry.label);
    case 'api':
      return draft.inputs.map((input) => input.label || input.name);
    case 'agent':
      return ['What the other bot produced'];
    case 'schedule':
      return ['The scheduled time'];
  }
}

/**
 * invariant: null when the trigger runs on everything.
 *
 * why: the same sentence the filter panel prints. One implementation in
 * `@renkei/agents`, so the card and the editor cannot describe one filter two
 * ways.
 */
export function filterSummaryOf(draft: TriggerDraft): string | null {
  if (draft.kind !== 'event') return null;
  return describeTriggerMatch(draft.eventId, draft.match ?? {});
}

export function summaryOf(draft: TriggerDraft, otherAgents: AgentChoice[]): string {
  switch (draft.kind) {
    case 'event':
      return triggerEventById(draft.eventId)?.label ?? draft.eventId;
    case 'schedule':
      // why: the shared humanizer, the same prose the LLM description uses.
      return describeSchedule(draft);
    case 'agent': {
      const name = otherAgents.find((agent) => agent.id === draft.callerAgentId)?.name;
      return `After “${name ?? 'another bot'}” finishes successfully`;
    }
    case 'api':
      return 'When another system sends it something';
  }
}

export function TriggerList({
  triggers,
  otherAgents,
  events,
  selectedIndex,
  issues,
  onSelect,
  onAdd,
}: {
  triggers: BuilderTrigger[];
  otherAgents: AgentChoice[];
  /**
   * invariant: false for a bot the organization owns, which may not watch what
   * happens to a person.
   */
  events: boolean;

  selectedIndex: number | null;
  issues: string[];
  onSelect: (index: number) => void;
  onAdd: () => void;
}) {
  const triggersAnchor = useCoachAnchor('builder-triggers');
  return (
    <section className="rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-800 dark:bg-gray-900">
      <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
        <span aria-hidden="true">⚡</span> What it watches
      </h2>
      {triggers.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Nothing yet, and it does not have to: once it is on, you message it or ask it in a chat
          with @. Add a watch to have it start{' '}
          {events
            ? 'on a schedule or when something happens.'
            : 'on a schedule or when another system sends it something.'}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {triggers.map((trigger, index) => (
            <li key={trigger.id ?? `new-${index}`}>
              <button
                type="button"
                onClick={() => onSelect(index)}
                className={`w-full rounded-md border bg-white p-2 text-left dark:bg-gray-950 ${
                  selectedIndex === index
                    ? 'border-blue-500 ring-2 ring-blue-500'
                    : 'border-gray-200 hover:border-blue-400 dark:border-gray-800'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  {trigger.lastError ? (
                    <span
                      title={`Last problem: ${trigger.lastError}`}
                      className="h-2 w-2 shrink-0 rounded-full bg-red-500"
                    />
                  ) : null}
                  <span className="min-w-0 truncate text-sm font-medium">
                    {summaryOf(trigger.draft, otherAgents)}
                  </span>
                </span>
                <span className="mt-1 flex items-center gap-1 overflow-hidden text-xs text-gray-500">
                  <span className="shrink-0">gives:</span>
                  <span className="truncate">{providesOf(trigger.draft).join(' · ') || '—'}</span>
                </span>
                {/*
                 * why: only when the trigger is actually narrowed. An
                 * unfiltered trigger saying "only when: everything" would be a
                 * line of chrome on every card that never means anything.
                 */}
                {filterSummaryOf(trigger.draft) ? (
                  <span className="mt-0.5 flex items-center gap-1 overflow-hidden text-xs text-gray-500">
                    <span aria-hidden="true" className="shrink-0">
                      ▽
                    </span>
                    <span className="truncate">only {filterSummaryOf(trigger.draft)}</span>
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={onAdd}
        className="mt-2 text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
        {...triggersAnchor}
      >
        + Add a watch
      </button>
      {issues.length > 0 ? (
        <ul className="mt-1 space-y-1">
          {issues.map((issue) => (
            <li key={issue} className="text-xs text-red-600 dark:text-red-400">
              {issue}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
