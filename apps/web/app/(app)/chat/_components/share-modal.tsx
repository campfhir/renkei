'use client';

/**
 * One sharing dialog for chats, spaces and prompt libraries: who has
 * access, add a person (with a role where the resource has roles, and an
 * optional expiry), revoke; or share with a whole team
 * (components/team-sharing.tsx). People come from the tenant directory. There
 * is no "publish to the organization": a space's content is under a key
 * wrapped to the people invited (docs/delegate-key-design.md, decision 1),
 * and no tenant-wide key exists to publish under.
 */

import { useCallback, useEffect, useReducer } from 'react';
import { useRouter } from 'next/navigation';
import Modal from '@/components/modal';
import TeamSharing from '@/components/team-sharing';
import ShareChatCopy from './share-chat-copy';
import LocalTime from '@/components/local-time';
import { PersonCombobox } from '@/components/person-combobox';
import { chatClient } from '@/lib/chat/client';
import type { ResourceKind } from '@/lib/chat/access';
import { LoadingRegion, SkeletonList } from '@/components/skeleton';
import {
  canShare,
  grantAbility,
  granteeName,
  grantRequest,
  hasRoles,
  initialShare,
  shareIntro,
  shareReducer,
} from './share-modal.model';
import { isRecord } from '@renkei/guards';
import { buttonClass, DateInput, fieldClass, Notice, TimeInput } from '@renkei/ui';
import { sendJson } from '@/lib/fetch-json';

export default function ShareModal({
  kind,
  resourceId,
  title,
  chatTitle,
  onClose,
}: {
  kind: ResourceKind;
  resourceId: string;
  title: string;
  /** A chat's own name, for the file Download chat saves; only a chat has one. */
  chatTitle?: string | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(shareReducer, initialShare);
  const { grants, chosen, busy, error } = state;

  const load = useCallback(async () => {
    const result = await chatClient.grants(kind, resourceId);
    if (result.error) dispatch({ type: 'loadFailed', error: result.error });
    else dispatch({ type: 'grantsLoaded', grants: result.data?.grants ?? [] });
  }, [kind, resourceId]);
  useEffect(() => {
    void load();
    void chatClient.people().then((result) => {
      if (result.data) dispatch({ type: 'peopleLoaded', people: result.data.people });
    });
  }, [load]);

  const add = async () => {
    const body = grantRequest(kind, state);
    if (!body) return;
    dispatch({ type: 'sent', clearsError: true });
    const result = await chatClient.grant(kind, resourceId, body);
    if (result.error) {
      dispatch({
        type: 'failed',
        error: result.error,
        ceiling: isRecord(result.data) && result.data.code === 'ceiling',
      });
      return;
    }
    dispatch({ type: 'shared' });
    await load();
    router.refresh();
  };

  /** Ask an administrator to let the person have the role that was just refused. */
  const ask = async () => {
    if (!state.askable) return;
    dispatch({ type: 'sent', clearsError: true });
    const error = await sendJson(
      `/api/spaces/${resourceId}/access-requests`,
      'POST',
      state.askable
    );
    dispatch(error ? { type: 'failed', error } : { type: 'asked' });
  };

  const revoke = async (grantId: string) => {
    dispatch({ type: 'sent', clearsError: false });
    const result = await chatClient.revoke(kind, resourceId, grantId);
    dispatch({ type: 'revoked', error: result.error });
    await load();
    router.refresh();
  };

  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-gray-600 dark:text-gray-400">{shareIntro(kind)}</p>

        <div className="space-y-2">
          <label htmlFor="share-person" className="block text-xs font-medium text-gray-500">
            Add a person
          </label>
          <PersonCombobox
            id="share-person"
            people={state.people}
            value={chosen?.subject ?? ''}
            onChange={(subject) => dispatch({ type: 'chosen', subject })}
            uiSize="sm"
          />
          <div className="flex flex-wrap items-center gap-2">
            {hasRoles(kind) ? (
              <select
                value={state.role}
                onChange={(event) =>
                  dispatch({
                    type: 'roleChanged',
                    role: event.target.value === 'editor' ? 'editor' : 'viewer',
                  })
                }
                className={fieldClass('sm', true)}
              >
                <option value="viewer">Can view</option>
                <option value="editor">Can edit</option>
              </select>
            ) : null}
            <DateInput
              uiSize="sm"
              fit
              value={state.expiresOn}
              onValue={(expiresOn) => dispatch({ type: 'expiryDayChanged', expiresOn })}
              aria-label="Expires on"
              placeholder="Never expires"
            />
            {state.expiresOn ? (
              <TimeInput
                uiSize="sm"
                fit
                value={state.expiresTime}
                onValue={(expiresTime) => dispatch({ type: 'expiryTimeChanged', expiresTime })}
                aria-label="Expires at"
                placeholder="End of day"
              />
            ) : null}
            <button
              type="button"
              disabled={!canShare(state)}
              onClick={() => void add()}
              className={buttonClass()}
            >
              Share
            </button>
          </div>
        </div>

        <TeamSharing kind={kind} resourceId={resourceId} onChanged={() => void load()} />

        <div>
          <p className="mb-1 text-xs font-medium text-gray-500">Who has access</p>
          {grants === null ? (
            <LoadingRegion label="Loading who has access…">
              <SkeletonList rows={2} />
            </LoadingRegion>
          ) : grants.length === 0 ? (
            <p className="text-gray-500">Nobody yet.</p>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-800">
              {grants.map((grant) => (
                <li key={grant.id} className="flex items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate">
                    {granteeName(grant)}
                    <span className="ml-1 text-xs text-gray-500">
                      {grantAbility(kind, grant)}
                      {grant.expiresAt ? (
                        <>
                          {' · '}
                          {grant.expired ? 'expired ' : 'until '}
                          <LocalTime at={grant.expiresAt} format="date" />
                        </>
                      ) : null}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void revoke(grant.id)}
                    className="text-xs text-red-600 hover:underline dark:text-red-400"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {error ? <p className="text-red-600">{error}</p> : null}
        {state.askable ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void ask()}
            className={buttonClass('secondary', 'sm')}
          >
            Ask an admin
          </button>
        ) : null}
        {state.notice ? <Notice tone="success">{state.notice}</Notice> : null}
        {kind === 'chat' ? <ShareChatCopy chatId={resourceId} title={chatTitle ?? null} /> : null}
      </div>
    </Modal>
  );
}
