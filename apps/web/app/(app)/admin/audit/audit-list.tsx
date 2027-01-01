'use client';

import { useEffect, useState } from 'react';
import { grantProviderLabel } from '@/lib/provider-labels';
import { cardClass } from '@renkei/ui';

export interface AuditEventRow {
  id: string;
  action: string;
  targetLabel: string | null;
  /** Small structured extras recorded with the event (never content). */
  details: Record<string, unknown> | null;
  /** ISO timestamp. */
  at: string;
  actor: string;
}

/** action + target → the sentence's predicate; the actor is the subject. */
function describe(event: AuditEventRow): string {
  const details = event.details ?? {};
  const byAdmin = details.byAdmin === true;
  const connector = grantProviderLabel(event.targetLabel ?? '');
  const agent = event.targetLabel ?? 'a bot';

  switch (event.action) {
    case 'user.signed_in':
      return 'signed in';
    case 'user.signed_out':
      return 'signed out';
    case 'login.linked':
      return `linked a ${typeof details.provider === 'string' ? details.provider : ''} account to their sign-in`;
    case 'login.removed':
      return `removed a ${typeof details.provider === 'string' ? details.provider : ''} login`;
    case 'password.changed':
      return 'changed their password';
    case 'second_step.removed':
      return `removed ${typeof details.kind === 'string' ? details.kind : 'a second step'} from their sign-in`;
    case 'password.reset_link':
      return `made a password reset link for ${event.targetLabel ?? 'a person'}`;
    case 'email.verified':
      return event.targetLabel
        ? `marked the email of ${event.targetLabel} as verified`
        : 'verified their email';
    case 'second_step.reset':
      return `reset the second step of ${event.targetLabel ?? 'a person'}`;
    case 'user.second_step_added':
      return `set ${typeof details.kind === 'string' ? details.kind : 'a second step'} up for their sign-in`;
    case 'connector.connected':
      return `connected ${connector}`;
    case 'connector.disconnected':
      return byAdmin
        ? `disconnected ${connector} for ${typeof details.account === 'string' ? details.account : 'a user'}`
        : `disconnected ${connector}`;
    case 'agent.created':
      return `created bot “${agent}”`;
    case 'agent.updated':
      return `edited bot “${agent}”`;
    case 'agent.enabled':
      return `turned on bot “${agent}”`;
    case 'agent.disabled':
      return byAdmin ? `turned off bot “${agent}” (admin action)` : `turned off bot “${agent}”`;
    case 'agent.deleted':
      return `deleted bot “${agent}”`;
    case 'sanitizer.script_saved':
      return `saved sanitizer script “${event.targetLabel ?? 'unnamed'}”`;
    case 'sanitizer.script_deleted':
      return `deleted sanitizer script “${event.targetLabel ?? 'unnamed'}”`;
    case 'code.space.created':
      return `created code space “${event.targetLabel ?? 'unnamed'}”`;
    case 'code.space.cloned':
      return `cloned the repository of code space “${event.targetLabel ?? 'unnamed'}”`;
    case 'code.space.deleted':
      return `deleted code space “${event.targetLabel ?? 'unnamed'}”`;
    case 'encryption-key.lost':
      return 'started over with a new encryption key';
    case 'report.filed':
      return 'reported a problem';
    case 'report.removed':
      return `removed ${typeof details.count === 'number' ? details.count : 'some'} reports`;
    case 'code.size_requested':
      return `asked for a larger checkout on code space “${event.targetLabel ?? 'unnamed'}”`;
    case 'code.size_request_decided':
      return `${details.decision === 'approved' ? 'approved' : 'denied'} a larger checkout for code space “${event.targetLabel ?? 'unnamed'}”`;
    case 'code.env.replaced':
      return `replaced the environment of code space “${event.targetLabel ?? 'unnamed'}”`;
    case 'code.env.deleted':
      return `removed a variable from the environment of code space “${event.targetLabel ?? 'unnamed'}”`;
    case 'settings.updated': {
      const changed =
        typeof details.changed === 'object' && details.changed !== null
          ? Object.keys(details.changed)
          : [];
      return changed.length > 0
        ? `changed organization settings: ${changed.join(', ')}`
        : 'changed organization settings';
    }
    default:
      return event.action;
  }
}

/**
 * The trail itself, client-side because DAYS are the viewer's: "Tuesday"
 * has to mean their Tuesday, and the server bucketing by its own zone put
 * late-evening events on the wrong day — the same server-clock bug as the
 * timestamps, one level up. Until mounted, events render under UTC days
 * with UTC times (deterministic, so hydration doesn't tear), then regroup
 * into the local zone.
 */
export default function AuditList({ events }: { events: AuditEventRow[] }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const byDay = new Map<string, AuditEventRow[]>();
  for (const event of events) {
    const date = new Date(event.at);
    const day = mounted
      ? date.toLocaleDateString(undefined, {
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        })
      : `${date.toISOString().slice(0, 10)} (UTC)`;
    const bucket = byDay.get(day);
    if (bucket) bucket.push(event);
    else byDay.set(day, [event]);
  }

  return (
    <div className="space-y-6">
      {[...byDay.entries()].map(([day, dayEvents]) => (
        <section key={day}>
          <h2 className="mb-2 text-sm font-semibold text-gray-500">{day}</h2>
          <ul className={`${cardClass('none')} divide-y divide-gray-100 dark:divide-gray-900`}>
            {dayEvents.map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-4 py-2 text-sm"
              >
                <span className="min-w-0">
                  <span className="font-medium">{event.actor}</span> {describe(event)}
                </span>
                <time
                  dateTime={event.at}
                  title={event.at}
                  className="shrink-0 text-xs tabular-nums text-gray-500"
                >
                  {mounted
                    ? new Date(event.at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : new Date(event.at).toISOString().slice(11, 16)}
                </time>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
