'use client';

/**
 * Preferences › Profile, About you: what the person has told Renkei about
 * themselves, as the markdown they keep, edited in place; and a chat that
 * helps them write it. What the form decides is about-form.model.ts.
 */

import { useReducer } from 'react';
import { useRouter } from 'next/navigation';
import { recordOrNull } from '@renkei/guards';
import { Button, Textarea, cardClass } from '@renkei/ui';
import { chatClient } from '@/lib/chat/client';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  aboutFormReducer,
  canOpenChat,
  canSave,
  chatOpener,
  initAboutForm,
  refusalWords,
  requestBody,
  roomLeft,
  saveLabel,
} from './about-form.model';

const PATH = '/api/preferences/context';

export default function AboutForm({ initial, maxChars }: { initial: string; maxChars: number }) {
  const [state, dispatch] = useReducer(aboutFormReducer, initial, initAboutForm);
  const router = useRouter();
  const room = roomLeft(state, maxChars);

  async function save() {
    dispatch({ type: 'sent' });
    try {
      const response = await fetch(PATH, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody(state)),
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.ok) {
        const markdown = recordOrNull(body)?.markdown;
        dispatch({
          type: 'stored',
          markdown: typeof markdown === 'string' ? markdown : state.text,
        });
      } else {
        const problem = refusalWords(body);
        reportFetchFailure('PUT', PATH, response.status, problem);
        dispatch({ type: 'failed', problem });
      }
    } catch (error) {
      reportFetchFailure('PUT', PATH, 0, 'Could not reach the server', error);
      dispatch({ type: 'failed', problem: 'Could not save.' });
    }
  }

  // A new chat with the ask waiting in its box, for the person to send.
  async function openChat() {
    dispatch({ type: 'chatAsked' });
    const created = await chatClient.createChat({});
    const chatId = created.data?.chatId;
    if (!chatId || (await chatClient.saveDraft(chatId, chatOpener(state))).error) {
      dispatch({ type: 'chatFailed' });
      return;
    }
    router.push(`/chat/${chatId}`);
  }

  return (
    <section aria-labelledby="about-heading" className={cardClass()}>
      <label id="about-heading" htmlFor="about-markdown" className="text-sm font-semibold">
        About you
      </label>
      <Textarea
        id="about-markdown"
        rows={16}
        value={state.text}
        onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
        placeholder={'# Role\n\n# What I work on\n\n# How I like answers'}
        className="mt-2 w-full font-mono text-sm"
      />
      <p
        className={`mt-1 text-xs tabular-nums ${room.over ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}
      >
        {room.label}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={!canSave(state, maxChars)}>
          {saveLabel(state)}
        </Button>
        <Button variant="secondary" onClick={() => void openChat()} disabled={!canOpenChat(state)}>
          Update with chat
        </Button>
        {state.status === 'saved' ? <span className="text-sm text-green-700">Saved.</span> : null}
        {state.problem ? (
          <span className="text-sm text-red-600 dark:text-red-400">{state.problem}</span>
        ) : null}
      </div>
    </section>
  );
}
