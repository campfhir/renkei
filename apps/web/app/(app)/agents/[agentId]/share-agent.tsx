'use client';

import { useCallback, useEffect, useState } from 'react';
import { Icon, ICONS } from '@/components/icons';
import { LoadingRegion, SkeletonList } from '@/components/skeleton';
import { reportFetchFailure } from '@/lib/fetch-json';
import { buttonClass, fieldClass } from '@renkei/ui';
import Modal from '@/components/modal';

/**
 * The owner's sharing control, opened from Share in the bot's menu or on
 * its Shared with tab. Two independent things live here:
 *
 *   1. The copy link — mint it, show it (re-displayable — that's why the
 *      token is stored, not digested), regenerate to invalidate what's out
 *      there, or stop sharing. The link only works for people signed into
 *      this same organization, and only lets them COPY the agent.
 *   2. People with access — named colleagues granted the owner's own view
 *      of THIS agent (run details, edit) for troubleshooting, each with an
 *      optional expiry, revocable by deleting the row.
 */

interface GrantRow {
  id: string;
  granteeSubject: string;
  granteeName: string | null;
  granteeEmail: string | null;
  expiresAt: string | null;
  expired: boolean;
  createdAt: string;
}

interface Person {
  subject: string;
  email: string;
  displayName: string | null;
}

const EXPIRY_CHOICES = [
  { value: 'none', label: 'No expiry' },
  { value: '1', label: 'Expires in 1 day' },
  { value: '7', label: 'Expires in 7 days' },
  { value: '30', label: 'Expires in 30 days' },
] as const;

function expiryToIso(choice: string): string | null {
  const days = Number(choice);
  if (!Number.isFinite(days) || days <= 0) return null;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

function personLabel(person: { displayName?: string | null; email?: string | null }): string {
  return person.displayName
    ? `${person.displayName} (${person.email ?? '?'})`
    : (person.email ?? '?');
}

/**
 * The "People with access" half of the modal: pick a colleague, pick how
 * long, grant; the list below shows who has access now (lapsed grants stay
 * visible, marked, until deleted) and revokes by deleting the entry.
 */
function PeopleWithAccess({ agentId }: { agentId: string }) {
  const [grants, setGrants] = useState<GrantRow[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [pickedSubject, setPickedSubject] = useState('');
  const [expiry, setExpiry] = useState<string>('none');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch(`/api/agents/${agentId}/access`);
    const body: { grants?: GrantRow[]; people?: Person[]; error?: string } = await response
      .json()
      .catch(() => ({}));
    if (!response.ok) {
      reportFetchFailure(
        'GET',
        `/api/agents/${agentId}/access`,
        response.status,
        body.error ?? 'The access list could not be loaded'
      );
      setError(body.error ?? 'The access list could not be loaded');
      return;
    }
    setGrants(body.grants ?? []);
    setPeople(body.people ?? []);
  }, [agentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const grant = async () => {
    if (!pickedSubject) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/agents/${agentId}/access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ granteeSubject: pickedSubject, expiresAt: expiryToIso(expiry) }),
      });
      const body: { grants?: GrantRow[]; error?: string } = await response.json().catch(() => ({}));
      if (!response.ok) {
        reportFetchFailure(
          'POST',
          `/api/agents/${agentId}/access`,
          response.status,
          body.error ?? 'Access could not be granted'
        );
        setError(body.error ?? 'Access could not be granted');
        return;
      }
      setGrants(body.grants ?? []);
      setPickedSubject('');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (grantId: string) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/agents/${agentId}/access/${grantId}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const body: { error?: string } = await response.json().catch(() => ({}));
        reportFetchFailure(
          'DELETE',
          `/api/agents/${agentId}/access/${grantId}`,
          response.status,
          body.error ?? 'The grant could not be revoked'
        );
        setError(body.error ?? 'The grant could not be revoked');
        return;
      }
      setGrants((current) => (current ?? []).filter((row) => row.id !== grantId));
    } finally {
      setBusy(false);
    }
  };

  const grantedSubjects = new Set((grants ?? []).map((row) => row.granteeSubject));
  const pickablePeople = people.filter((person) => !grantedSubjects.has(person.subject));

  return (
    <div className="mt-4 border-t border-gray-200 pt-4 text-sm dark:border-gray-800">
      <h3 className="font-semibold">People with access</h3>
      <p className="mt-1 text-gray-600 dark:text-gray-400">
        Give a colleague your own view of this bot for troubleshooting — full task details and
        editing included. You&apos;ll be notified when they change it (switch that off under
        Preferences → Notifications), and every change lands in the audit trail.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select
          aria-label="Colleague to share with"
          value={pickedSubject}
          onChange={(event) => setPickedSubject(event.target.value)}
          className={`${fieldClass('sm')} sm:w-auto sm:min-w-0 sm:flex-1`}
        >
          <option value="">Choose a colleague…</option>
          {pickablePeople.map((person) => (
            <option key={person.subject} value={person.subject}>
              {personLabel(person)}
            </option>
          ))}
        </select>
        <select
          aria-label="Access expiry"
          value={expiry}
          onChange={(event) => setExpiry(event.target.value)}
          className={fieldClass('sm', true)}
        >
          {EXPIRY_CHOICES.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy || !pickedSubject}
          onClick={() => void grant()}
          className={buttonClass()}
        >
          Grant access
        </button>
      </div>

      {grants === null ? (
        <LoadingRegion label="Loading who has access…" className="mt-3">
          <SkeletonList rows={2} />
        </LoadingRegion>
      ) : grants.length === 0 ? (
        <p className="mt-3 text-gray-500 dark:text-gray-400">Nobody has access right now.</p>
      ) : (
        <ul className="mt-3 divide-y divide-gray-100 dark:divide-gray-900">
          {grants.map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block truncate">
                  {personLabel({ displayName: row.granteeName, email: row.granteeEmail })}
                </span>
                <span
                  className={`block text-xs ${
                    row.expired
                      ? 'font-medium text-amber-600 dark:text-amber-400'
                      : 'text-gray-500 dark:text-gray-400'
                  }`}
                >
                  {row.expired
                    ? 'Expired — access has lapsed'
                    : row.expiresAt
                      ? `Until ${new Date(row.expiresAt).toLocaleString()}`
                      : 'Open-ended'}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Revoke access for ${row.granteeEmail ?? row.granteeSubject}`}
                disabled={busy}
                onClick={() => void revoke(row.id)}
                className="shrink-0 rounded-md p-1.5 text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-950/40"
              >
                <Icon path={ICONS.trash} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error ? <p className="mt-2 text-red-600 dark:text-red-400">{error}</p> : null}
    </div>
  );
}
/**
 * The sharing dialog by itself, for whoever has the press that opens it:
 * the Share row of the header's menu (bot-actions.tsx) and the button on
 * the Shared with tab below.
 */
export function ShareAgentModal({ agentId, onClose }: { agentId: string; onClose: () => void }) {
  return (
    <Modal title="Sharing" label="Share this bot" onClose={onClose}>
      {/* Copy links are gone: the markdown export IS the share. It
            carries the whole definition, needs no standing URL to
            revoke, and imports on the other side as a disabled agent
            on THEIR connections. */}
      <p className="text-sm text-gray-600 dark:text-gray-400">
        To give someone a copy of this bot, use{' '}
        <span className="font-medium">Copy as Markdown</span> in the menu beside Edit and send them
        the document — they import it from the bots page and get their own disabled copy, running on
        their connections.
      </p>
      <PeopleWithAccess agentId={agentId} />
    </Modal>
  );
}

/**
 * Share as a button of its own, on the Shared with tab. `onClosed` tells
 * the tab the dialog has shut, so the list beside it can read who has
 * access again.
 */
export default function ShareAgentButton({
  agentId,
  onClosed,
}: {
  agentId: string;
  onClosed?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${buttonClass('secondary')} inline-flex items-center gap-1.5`}
      >
        <Icon path={ICONS.share} />
        Share
      </button>
      {open ? (
        <ShareAgentModal
          agentId={agentId}
          onClose={() => {
            setOpen(false);
            onClosed?.();
          }}
        />
      ) : null}
    </>
  );
}
