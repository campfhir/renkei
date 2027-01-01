'use client';

/**
 * "Invited", on a project's People tab, for its project manager: the
 * people from outside the organization who were asked onto the project
 * and have not yet come. Invite makes a link that works once within a
 * week; the link is shown when it is made and never again, so a lost one
 * is replaced by a new one. The rules are invites-panel.model.ts's.
 */

import { useEffect, useReducer } from 'react';
import { Badge, Button, Card, Input, Notice, Select, insetClass } from '@renkei/ui';
import Modal from '@/components/modal';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import {
  canInvite,
  initInvites,
  INVITE_ROLE_OPTIONS,
  inviteBody,
  invitesReducer,
  rowOffers,
  type Invite,
} from './invites-panel.model';

const ROLE_LABEL = new Map(INVITE_ROLE_OPTIONS.map(({ role, label }) => [role, label]));
const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

interface Made {
  invite: Invite;
  link: string;
  delivered: boolean;
}

const FAILED = 'That did not work. Try again.';

export default function InvitesPanel({ projectId }: { projectId: string }) {
  const [state, dispatch] = useReducer(invitesReducer, undefined, initInvites);
  const base = `/api/projects/${projectId}/invites`;

  useEffect(() => {
    let current = true;
    void getJson<{ invites: Invite[] }>(base).then(({ data }) => {
      if (current && data) dispatch({ type: 'loaded', invites: data.invites });
    });
    return () => {
      current = false;
    };
  }, [base]);

  async function invite() {
    if (!state.form) return;
    dispatch({ type: 'formSent' });
    const { data, error } = await sendJsonFull<Made>(base, 'POST', inviteBody(state.form));
    dispatch(
      error || !data
        ? { type: 'formFailed', error: error ?? FAILED }
        : { type: 'linkMade', ...data }
    );
  }

  async function newLink(id: string) {
    dispatch({ type: 'rowSent', id });
    const { data, error } = await sendJsonFull<Made>(`${base}/${id}`, 'POST');
    dispatch(
      error || !data ? { type: 'rowFailed', error: error ?? FAILED } : { type: 'linkMade', ...data }
    );
  }

  async function revoke(id: string) {
    dispatch({ type: 'rowSent', id });
    const { error } = await sendJsonFull(`${base}/${id}`, 'DELETE');
    dispatch(error ? { type: 'rowFailed', error } : { type: 'ended', id });
  }

  const { form, link } = state;
  return (
    <Card
      padding="lg"
      role="region"
      aria-label="Invited"
      title="Invited"
      actions={
        <Button variant="secondary" size="sm" onClick={() => dispatch({ type: 'formOpened' })}>
          Invite
        </Button>
      }
    >
      {state.error && (
        <Notice tone="error" className="mb-3">
          {state.error}
        </Notice>
      )}
      {state.invites.length === 0 ? (
        <p className="text-sm text-gray-500">Nobody is invited.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {state.invites.map((listed) => {
            const may = rowOffers(state, listed);
            return (
              <li
                key={listed.id}
                className={`flex flex-wrap items-center justify-between gap-2 p-3 ${insetClass()}`}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{listed.email}</span>
                  <span className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                    {ROLE_LABEL.get(listed.role)}
                    {listed.expired ? (
                      <Badge tone="amber">Expired</Badge>
                    ) : (
                      <span>expires {day(listed.expiresAt)}</span>
                    )}
                  </span>
                </span>
                <span className="flex shrink-0 gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!may.newLink}
                    aria-label={`New link for ${listed.email}`}
                    onClick={() => void newLink(listed.id)}
                  >
                    New link
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={!may.revoke}
                    aria-label={`Revoke the invite of ${listed.email}`}
                    onClick={() => void revoke(listed.id)}
                  >
                    Revoke
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {form && (
        <Modal title="Invite" onClose={() => dispatch({ type: 'formClosed' })} size="sm">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Email
            <Input
              type="email"
              value={form.email}
              autoFocus
              onChange={(event) => dispatch({ type: 'emailChanged', email: event.target.value })}
            />
          </label>
          <label className="mt-3 flex flex-col gap-1 text-sm font-medium">
            Role
            <Select
              value={form.role}
              onChange={(event) => {
                const chosen = INVITE_ROLE_OPTIONS.find(({ role }) => role === event.target.value);
                if (chosen) dispatch({ type: 'roleChosen', role: chosen.role });
              }}
            >
              {INVITE_ROLE_OPTIONS.map(({ role, label }) => (
                <option key={role} value={role}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
          {form.error && (
            <Notice tone="error" className="mt-3">
              {form.error}
            </Notice>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => dispatch({ type: 'formClosed' })}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!canInvite(state)} onClick={() => void invite()}>
              Invite
            </Button>
          </div>
        </Modal>
      )}

      {link && (
        <Modal
          title={link.delivered ? 'Invite sent' : 'Invite link'}
          subtitle={link.email}
          onClose={() => dispatch({ type: 'linkClosed' })}
          size="sm"
        >
          <div className="flex items-center gap-2">
            <Input readOnly value={link.link} aria-label="Invite link" className="font-mono" />
            <Button
              variant="primary"
              onClick={() =>
                void navigator.clipboard
                  .writeText(link.link)
                  .then(() => dispatch({ type: 'copied' }))
                  .catch(() => undefined)
              }
            >
              {link.copied ? 'Copied' : 'Copy link'}
            </Button>
          </div>
          <p className="mt-2 text-xs text-gray-500">Expires {day(link.expiresAt)}</p>
          <div className="mt-4 flex justify-end">
            <Button variant="secondary" onClick={() => dispatch({ type: 'linkClosed' })}>
              Done
            </Button>
          </div>
        </Modal>
      )}
    </Card>
  );
}
