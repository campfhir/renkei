'use client';

/**
 * The mail the app sends itself, on Organization › Mail: the
 * organization's message service, the keys the app signs with, and a
 * test message. The rules are mail-setup.model.ts's.
 */

import { useReducer } from 'react';
import { Badge, Button, cardClass, fieldClass, insetClass, labelClass } from '@renkei/ui';
import LocalTime from '@/components/local-time';
import Modal from '@/components/modal';
import { sendJsonFull } from '@/lib/fetch-json';
import type { MailSetup as Setup } from '@/lib/message-service/rules';
import {
  canRemoveKey,
  canSave,
  canSendTest,
  canTest,
  init,
  keyNote,
  problem,
  reducer,
  removeKeyUrl,
  saveBody,
  testBody,
  type Field,
  type TestResult,
} from './mail-setup.model';

const ROUTE = '/api/admin/message-service';
const inputClass = fieldClass('sm');
const FIELDS: { field: Field; label: string; placeholder: string }[] = [
  { field: 'url', label: 'Service address', placeholder: 'https://' },
  { field: 'clientId', label: 'Client ID', placeholder: '' },
  { field: 'from', label: 'From', placeholder: 'The service’s default' },
];

function KeyNote({ note }: { note: ReturnType<typeof keyNote> }) {
  return (
    <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">
      {note.says} <LocalTime at={note.at} format="date" />
    </span>
  );
}

export default function MailSetup({ initial, me }: { initial: Setup; me: string }) {
  const [state, dispatch] = useReducer(reducer, initial, init);
  const wrong = problem(state) ?? state.error;

  /** A save, a new key and a removed key all answer with the setup as it now is. */
  async function send(
    url: string,
    method: 'POST' | 'PUT' | 'DELETE',
    body?: unknown,
    keepDraft = false
  ) {
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<Setup>(url, method, body);
    if (sent.error || !sent.data) {
      dispatch({ type: 'failed', error: sent.error ?? 'Could not save' });
      return;
    }
    dispatch({ type: 'loaded', setup: sent.data, keepDraft });
  }

  async function sendTest() {
    if (!state.test) return;
    dispatch({ type: 'testSent' });
    const sent = await sendJsonFull<TestResult>(`${ROUTE}/test`, 'POST', testBody(state.test));
    dispatch({
      type: 'testAnswered',
      result: sent.data ?? { sent: false, reason: sent.error ?? 'Could not reach the server.' },
    });
  }

  return (
    <section className={`${cardClass()} text-sm`} aria-labelledby="mail-service">
      <h2
        id="mail-service"
        className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500"
      >
        Message service
      </h2>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send(ROUTE, 'PUT', saveBody(state));
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {FIELDS.map(({ field, label, placeholder }) => (
            <div key={field} className={field === 'url' ? 'sm:col-span-2' : ''}>
              <label className={labelClass} htmlFor={`mail-${field}`}>
                {label}
              </label>
              <input
                id={`mail-${field}`}
                className={inputClass}
                value={state.draft[field]}
                placeholder={placeholder}
                autoComplete="off"
                onChange={(event) => dispatch({ type: 'typed', field, value: event.target.value })}
              />
            </div>
          ))}
        </div>
        <div>
          <span className={labelClass}>Key set URL</span>
          <div className={`${insetClass()} flex items-center gap-3 p-2`}>
            <code className="min-w-0 flex-1 break-all text-xs" data-testid="mail-key-set-url">
              {state.keySetUrl}
            </code>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(state.keySetUrl);
                dispatch({ type: 'copied' });
              }}
            >
              {state.copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" size="sm" disabled={!canSave(state)}>
            {state.busy ? 'Saving…' : 'Save'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!canTest(state)}
            onClick={() => dispatch({ type: 'testOpened', to: me })}
          >
            Send test
          </Button>
          {wrong && (
            <span role="alert" className="text-sm text-red-700 dark:text-red-400">
              {wrong}
            </span>
          )}
        </div>
      </form>

      <div className="mt-4 flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">Signing keys</h3>
        <Button
          variant="quiet"
          size="sm"
          disabled={state.busy}
          onClick={() => void send(`${ROUTE}/keys`, 'POST', undefined, true)}
        >
          New key
        </Button>
      </div>
      <ul className="mt-2 space-y-2" aria-label="Signing keys">
        {state.keys.map((key) => (
          <li key={key.kid} className={`${insetClass()} flex items-center gap-3 p-2`}>
            <code className="min-w-0 flex-1 truncate text-xs">{key.kid}</code>
            <KeyNote note={keyNote(key, new Date())} />
            {key.signs ? (
              <Badge tone="green">Signs</Badge>
            ) : (
              <Button
                variant="quiet"
                size="sm"
                disabled={!canRemoveKey(state, key.kid)}
                onClick={() => void send(removeKeyUrl(key.kid), 'DELETE', undefined, true)}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>

      {state.test && (
        <Modal title="Send test" size="sm" onClose={() => dispatch({ type: 'testClosed' })}>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void sendTest();
            }}
          >
            <div>
              <label className={labelClass} htmlFor="mail-test-to">
                To
              </label>
              <input
                id="mail-test-to"
                type="email"
                className={inputClass}
                value={state.test.to}
                onChange={(event) => dispatch({ type: 'testTyped', to: event.target.value })}
              />
            </div>
            {state.test.result?.sent === true && (
              <p role="status" className="text-sm text-green-700 dark:text-green-400">
                Sent.
              </p>
            )}
            {state.test.result?.sent === false && (
              <p role="alert" className="break-words text-sm text-red-700 dark:text-red-400">
                {state.test.result.reason}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="quiet"
                onClick={() => dispatch({ type: 'testClosed' })}
              >
                Done
              </Button>
              <Button type="submit" disabled={!canSendTest(state.test)}>
                {state.test.busy ? 'Sending…' : 'Send'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
