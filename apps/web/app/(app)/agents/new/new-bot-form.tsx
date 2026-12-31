'use client';

/**
 * The short "New bot" form: what it is called, its job in plain words,
 * what it watches (or nothing) and who it works with, then one press,
 * "Add to my team". The press has the job drafted into instructions and
 * tools, saves the bot switched on, and opens its page; when no draft
 * comes the bot is saved with the job as written, so the press never
 * loses what was typed.
 *
 * This file makes the calls (the draft job and its poll, the save) and
 * draws; what each request holds, when the button is on, and what a
 * refusal or a failed draft leaves on screen are new-bot-form.model.ts,
 * tested in new-bot-form.model.test.ts.
 */

import { useEffect, useId, useReducer, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ValidationIssue } from '@renkei/agents';
import { Button, Notice, Textarea, cardClass, hintClass, labelClass } from '@renkei/ui';
import BotFace from '@/components/bot-face';
import { Icon, ICONS } from '@/components/icons';
import { Spinner } from '@/components/skeleton';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { clientLogger } from '@/lib/client-logger';
import { FieldIssues, fieldClass } from '../builder/field-issues';
import {
  DRAFT_POLL_MS,
  botHref,
  canSubmit,
  draftRequestOf,
  initNewBot,
  isBusy,
  issuesAt,
  newBotReducer,
  otherIssues,
  progressLine,
  saveRequestOf,
  watchNote,
  type NewBotAction,
  type NewBotState,
  type TeammateChoice,
  type WatchChoice,
} from './new-bot-form.model';

interface DraftAnswer {
  draft?: {
    status: string;
    result: Record<string, unknown> | null;
    error: string | null;
  };
}

interface SaveAnswer {
  agentId?: string;
  issues?: ValidationIssue[];
}

/**
 * A chip that is picked or not: button-sized, so it is easy to press on a
 * phone, and blue with a tick while it is on. The colours are one
 * conditional string because two border colours on one element resolve by
 * stylesheet order, not by where they sit in the attribute.
 */
function pickClass(on: boolean): string {
  return `inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm font-medium disabled:opacity-50 ${
    on
      ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950 dark:text-blue-300'
      : 'border-gray-300 hover:bg-gray-100 dark:border-gray-700 dark:hover:bg-gray-900'
  }`;
}

const sectionLabel = 'text-sm font-medium';
const optional = <span className="font-normal text-gray-500 dark:text-gray-400">Optional</span>;

export default function NewBotForm({
  watchChoices,
  teammateChoices,
}: {
  watchChoices: WatchChoice[];
  teammateChoices: TeammateChoice[];
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(
    newBotReducer,
    { watchChoices, teammateChoices },
    initNewBot
  );
  const nameId = useId();
  const jobId = useId();
  const watchNoteId = useId();

  // The press outlives a render: once the page is left, it stops asking.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** The press, start to finish: draft, then save, then the bot's page. */
  const addToTeam = async () => {
    if (!canSubmit(state)) return;
    // The reducer is pure, so the state each answer leaves is worked out
    // here as it is dispatched: the next request is built from it without
    // waiting for a render.
    let current: NewBotState = state;
    const step = (action: NewBotAction): NewBotState => {
      current = newBotReducer(current, action);
      dispatch(action);
      return current;
    };

    step({ type: 'submitted' });

    if (current.phase === 'drafting') {
      const started = await sendJsonFull<{ draftId?: string }>(
        '/api/agents/draft',
        'POST',
        draftRequestOf(current)
      );
      const draftId = started.data?.draftId;
      if (started.error || !draftId) {
        clientLogger.warn(
          'agents/new',
          'drafting could not be started',
          started.error ?? undefined
        );
        step({ type: 'draftStartFailed' });
      } else {
        step({ type: 'draftQueued', draftId });
      }
      while (current.phase === 'drafting' && draftId) {
        await new Promise((resolve) => setTimeout(resolve, DRAFT_POLL_MS));
        if (!alive.current) return;
        const answer = await getJson<DraftAnswer>(`/api/agents/draft/${draftId}`);
        const draft = answer.data?.draft;
        if (!draft || draft.status === 'queued' || draft.status === 'running') {
          step({ type: 'draftPending' });
        } else if (draft.status === 'failed' || !draft.result) {
          clientLogger.warn('agents/new', 'drafting failed', draft.error ?? undefined, { draftId });
          step({ type: 'draftFailed' });
        } else {
          step({ type: 'draftArrived', result: draft.result });
          // Used here, so the builder does not offer it again as a draft waiting.
          if (current.plan?.drafted) {
            void fetch(`/api/agents/draft/${draftId}/consume`, { method: 'POST' });
          }
        }
      }
    }

    const body = saveRequestOf(current);
    if (current.phase !== 'saving' || !body || !alive.current) return;
    const saved = await sendJsonFull<SaveAnswer>('/api/agents', 'POST', body);
    if (saved.status === 422 && saved.data?.issues) {
      step({ type: 'saveRefused', issues: saved.data.issues });
      return;
    }
    const agentId = saved.data?.agentId;
    if (saved.error || !agentId) {
      step({ type: 'saveFailed', error: saved.error });
      return;
    }
    step({ type: 'saved', agentId });
    // The button stays busy until the bot's page takes over.
    router.push(botHref(agentId));
  };

  const busy = isBusy(state);
  const progress = progressLine(state);
  const nameIssues = issuesAt(state, 'name');
  const leftover = otherIssues(state);

  return (
    <form
      className={`${cardClass('lg')} flex flex-col gap-6`}
      onSubmit={(event) => {
        event.preventDefault();
        void addToTeam();
      }}
    >
      <div>
        <label htmlFor={nameId} className={labelClass}>
          What should we call it?
        </label>
        <input
          id={nameId}
          type="text"
          value={state.name}
          maxLength={200}
          disabled={busy}
          autoComplete="off"
          aria-invalid={nameIssues.length > 0}
          placeholder="Customer mail"
          onChange={(event) => dispatch({ type: 'nameChanged', value: event.target.value })}
          className={fieldClass(nameIssues.length > 0)}
        />
        <FieldIssues messages={nameIssues} />
      </div>

      <div>
        <label htmlFor={jobId} className={labelClass}>
          What is its job?
        </label>
        <Textarea
          id={jobId}
          rows={4}
          value={state.job}
          disabled={busy}
          placeholder="Read new mail from customers, and draft a reply for me to check."
          onChange={(event) => dispatch({ type: 'jobChanged', value: event.target.value })}
        />
        <p className={hintClass}>
          A few sentences in plain words, the way you would tell a new coworker.
        </p>
      </div>

      <div>
        <p className={`${sectionLabel} mb-2`}>What should it watch? {optional}</p>
        {state.watchChoices.length > 0 ? (
          <div
            role="group"
            aria-label="What should it watch?"
            aria-describedby={watchNoteId}
            className="flex flex-wrap gap-2"
          >
            {state.watchChoices.map((choice) => {
              const on = state.watches.includes(choice.eventId);
              return (
                <button
                  key={choice.eventId}
                  type="button"
                  aria-pressed={on}
                  disabled={busy}
                  onClick={() => dispatch({ type: 'watchToggled', eventId: choice.eventId })}
                  className={pickClass(on)}
                >
                  {on ? <Icon path={ICONS.check} className="h-4 w-4 shrink-0" /> : null}
                  {choice.label}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Nothing to pick yet: it can watch your inbox, your Zoom meetings or Webex once you have
            connected them under{' '}
            <Link
              href="/preferences/connectors"
              className="text-blue-600 hover:underline dark:text-blue-400"
            >
              Connectors
            </Link>
            .
          </p>
        )}
        <FieldIssues messages={issuesAt(state, 'triggers')} />
        <p id={watchNoteId} className={hintClass}>
          {watchNote(state)}
        </p>
      </div>

      {state.teammateChoices.length > 0 ? (
        <div>
          <p className={`${sectionLabel} mb-2`}>Who does it work with? {optional}</p>
          <div role="group" aria-label="Who does it work with?" className="flex flex-wrap gap-2">
            {state.teammateChoices.map((bot) => {
              const on = state.teammates.includes(bot.id);
              return (
                <button
                  key={bot.id}
                  type="button"
                  aria-pressed={on}
                  disabled={busy}
                  onClick={() => dispatch({ type: 'teammateToggled', id: bot.id })}
                  className={`${pickClass(on)} max-w-full`}
                >
                  <BotFace id={bot.id} name={bot.name} size="sm" />
                  <span className="min-w-0 break-words">{bot.name}</span>
                </button>
              );
            })}
          </div>
          <FieldIssues messages={issuesAt(state, 'teammates')} />
          <p className={hintClass}>It knows what these bots do and can ask them for help.</p>
        </div>
      ) : null}

      {leftover.length > 0 ? (
        <Notice tone="error">
          <p>It could not be added as worked out:</p>
          <ul className="mt-1 list-disc pl-5">
            {leftover.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
          <p className="mt-1">
            Press Add to my team to try again, or{' '}
            <Link href="/agents/new/full" className="underline">
              set up everything yourself
            </Link>
            .
          </p>
        </Notice>
      ) : null}
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Button type="submit" size="lg" disabled={!canSubmit(state)}>
          Add to my team
        </Button>
        {progress ? (
          <span
            role="status"
            className="inline-flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400"
          >
            <Spinner />
            {progress}
          </span>
        ) : (
          <span className="text-sm text-gray-600 dark:text-gray-400">
            It is on straight away, and asks before it changes anything.
          </span>
        )}
      </div>
      {busy ? null : (
        <p className="text-sm">
          <Link
            href="/agents/new/full"
            className="text-blue-600 hover:underline dark:text-blue-400"
          >
            Set up everything myself
          </Link>
        </p>
      )}
    </form>
  );
}
