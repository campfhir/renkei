'use client';

/**
 * why: schedules mount the full ScheduleEditor, the reason the panel supports
 * 'wide'.
 *
 * security: API triggers show only a key hint after creation. The key itself
 * appears once, in the save response, and never again.
 */

import {
  TRIGGER_EVENT_CATALOG,
  VARIABLE_NAME_PATTERN,
  triggerEventById,
  type TriggerDraft,
} from '@renkei/agents';
import ChipListInput from '@/components/chip-list-input';
import { ScheduleEditor, type CalendarOption } from '@/components/schedule-picker';
import { providesOf, type AgentChoice, type BuilderTrigger } from './trigger-node';
import TriggerFilterPanel from '@/components/trigger-filter-panel';
import { fieldClass } from '@renkei/ui';

const inputClass = fieldClass('sm', true);

function defaultTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

export function TriggerChooser({
  otherAgents,
  events,
  onChoose,
}: {
  otherAgents: AgentChoice[];
  /**
   * invariant: false for a bot the organization owns, which is offered no
   * events of the catalog.
   */
  events: boolean;
  onChoose: (draft: TriggerDraft) => void;
}) {
  return (
    <div>
      {events ? (
        <>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
            When something happens
          </p>
          <div className="flex flex-wrap gap-2">
            {TRIGGER_EVENT_CATALOG.map((event) => (
              <button
                key={event.id}
                type="button"
                onClick={() => onChoose({ kind: 'event', eventId: event.id })}
                className="rounded-md border border-gray-300 px-3 py-1.5 text-left text-sm hover:border-blue-500 dark:border-gray-700"
                title={event.description}
              >
                {event.label}
              </button>
            ))}
          </div>
        </>
      ) : null}
      <p
        className={`mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 ${events ? 'mt-4' : ''}`}
      >
        {events ? 'Other ways' : 'When it starts'}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() =>
            onChoose({
              kind: 'schedule',
              recurrences: [{ every: 'day', at: '09:00' }],
              timezone: defaultTimezone(),
            })
          }
          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:border-blue-500 dark:border-gray-700"
        >
          On a schedule
        </button>
        {otherAgents.length > 0 ? (
          <select
            aria-label="After another bot"
            className={inputClass}
            value=""
            onChange={(event) => {
              if (event.target.value) {
                onChoose({ kind: 'agent', callerAgentId: event.target.value });
              }
            }}
          >
            <option value="">After another bot…</option>
            {otherAgents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        ) : null}
        <button
          type="button"
          onClick={() => onChoose({ kind: 'api', inputs: [] })}
          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:border-blue-500 dark:border-gray-700"
        >
          When another system sends it something
        </button>
      </div>
    </div>
  );
}

export function TriggerEditor({
  trigger,
  otherAgents,
  calendars,
  onChange,
}: {
  trigger: BuilderTrigger;
  otherAgents: AgentChoice[];
  calendars: CalendarOption[];
  onChange: (draft: TriggerDraft) => void;
}) {
  const draft = trigger.draft;

  return (
    <div className="space-y-3">
      <p className="flex flex-wrap items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
        <span>This watch gives the bot:</span>
        {providesOf(draft).map((label) => (
          <span
            key={label}
            className="rounded-full border border-violet-300 bg-violet-50 px-2 py-0.5 text-violet-700 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-300"
          >
            {label}
          </span>
        ))}
      </p>

      {trigger.lastError ? (
        <p className="text-xs text-red-600 dark:text-red-400">Last problem: {trigger.lastError}</p>
      ) : null}

      {draft.kind === 'event' ? (
        <>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {triggerEventById(draft.eventId)?.description ?? 'Starts when this happens.'}
          </p>
          <TriggerFilterPanel
            eventId={draft.eventId}
            match={draft.match ?? {}}
            onChange={(match) => onChange({ kind: 'event', eventId: draft.eventId, match })}
          />
        </>
      ) : null}

      {draft.kind === 'agent' ? (
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="trigger-agent">
            Starts after which bot?
          </label>
          <select
            id="trigger-agent"
            className={inputClass}
            value={draft.callerAgentId}
            onChange={(event) => onChange({ kind: 'agent', callerAgentId: event.target.value })}
          >
            {otherAgents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {draft.kind === 'schedule' ? (
        <ScheduleEditor
          value={draft}
          onChange={(config) => onChange({ kind: 'schedule', ...config })}
          calendars={calendars}
        />
      ) : null}

      {draft.kind === 'api' ? (
        <>
          {trigger.keyHint ? (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Key ends in …{trigger.keyHint} (shown once when created)
            </p>
          ) : null}
          <ApiInputsEditor
            inputs={draft.inputs}
            onChange={(inputs) => onChange({ kind: 'api', inputs })}
          />
        </>
      ) : null}
    </div>
  );
}

/**
 * why: on ChipListInput rather than its own chip row: this had the only bare
 * `×` left in the builder, which said "remove" to a sighted reader and nothing
 * at all to anyone else. An input's `label` tracks its `name` because nothing
 * here lets the two be edited apart.
 */
function ApiInputsEditor({
  inputs,
  onChange,
}: {
  inputs: { name: string; label: string }[];
  onChange: (inputs: { name: string; label: string }[]) => void;
}) {
  return (
    <ChipListInput
      label="Inputs the caller sends"
      hint="Name the pieces of information a caller will send; your steps can then use them."
      placeholder="e.g. workItem"
      values={inputs.map((input) => input.name)}
      onChange={(names) =>
        onChange(
          names.map((name) => inputs.find((entry) => entry.name === name) ?? { name, label: name })
        )
      }
      validate={(value) =>
        VARIABLE_NAME_PATTERN.test(value)
          ? null
          : 'Start with a letter, then letters, numbers, spaces, ".", "-" or "_".'
      }
      emptyMeans="No inputs — the caller sends nothing but the request itself."
    />
  );
}
