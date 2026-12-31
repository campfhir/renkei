'use client';

/**
 * Sharing with a team: the part of a sharing dialog that gives a whole
 * team of people access at once. It lists the teams the thing is shared
 * with and offers the person's other teams. Someone on no team sees
 * nothing of it. What it decides is team-sharing.model.ts.
 */

import { useCallback, useEffect, useReducer } from 'react';
import { Button, fieldClass } from '@renkei/ui';
import { sendTeams } from '@/lib/teams/client';
import {
  canShare,
  hasRoles,
  hidden,
  initialTeamSharing,
  loadedFrom,
  offeredTeams,
  refusalWords,
  shareAbility,
  shareRequest,
  teamSharingReducer,
  type TeamShareKind,
} from './team-sharing.model';

export default function TeamSharing({
  kind,
  resourceId,
  onChanged,
}: {
  kind: TeamShareKind;
  resourceId: string;
  /** People were given or lost access: the host's own list is stale. */
  onChanged?: () => void;
}) {
  const [state, dispatch] = useReducer(teamSharingReducer, initialTeamSharing);
  const query = `kind=${kind}&resourceId=${encodeURIComponent(resourceId)}`;

  const load = useCallback(async () => {
    const result = await sendTeams(`/api/teams/shares?${query}`, 'GET');
    dispatch({ type: 'loaded', ...loadedFrom(result.ok ? result.body : null) });
  }, [query]);
  useEffect(() => {
    void load();
  }, [load]);

  const change = async (call: () => ReturnType<typeof sendTeams>) => {
    dispatch({ type: 'sent' });
    const result = await call();
    if (!result.ok) {
      dispatch({ type: 'failed', problem: refusalWords(result.body) });
      return;
    }
    await load();
    onChanged?.();
  };

  if (state.shares === null || hidden(state)) return null;
  const offered = offeredTeams(state);

  return (
    <section aria-label="Teams" className="space-y-2">
      <p className="text-xs font-medium text-gray-500">Teams</p>
      {offered.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Share with a team"
            value={state.chosen}
            onChange={(event) => dispatch({ type: 'chosen', teamId: event.target.value })}
            className={`${fieldClass('sm', true)} min-w-0 flex-1`}
          >
            <option value="">Share with a team</option>
            {offered.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
          {hasRoles(kind) ? (
            <select
              className={fieldClass('sm', true)}
              aria-label="What the team can do"
              value={state.role}
              onChange={(event) =>
                dispatch({
                  type: 'roleChanged',
                  role: event.target.value === 'editor' ? 'editor' : 'viewer',
                })
              }
            >
              <option value="viewer">Can view</option>
              <option value="editor">Can edit</option>
            </select>
          ) : null}
          <Button
            size="sm"
            disabled={!canShare(state)}
            onClick={() =>
              void change(() =>
                sendTeams(
                  `/api/teams/${state.chosen}/shares`,
                  'POST',
                  shareRequest(kind, resourceId, state)
                )
              )
            }
          >
            Share with team
          </Button>
        </div>
      ) : null}
      {state.shares.length > 0 ? (
        <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
          {state.shares.map((share) => (
            <li key={share.teamId} className="flex items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 truncate">
                {share.teamName}
                <span className="ml-1 text-xs text-gray-500">{shareAbility(kind, share)}</span>
              </span>
              <button
                type="button"
                disabled={state.busy}
                aria-label={`Stop sharing with ${share.teamName}`}
                onClick={() =>
                  void change(() =>
                    sendTeams(`/api/teams/${share.teamId}/shares?${query}`, 'DELETE')
                  )
                }
                className="text-xs text-red-600 hover:underline dark:text-red-400"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {state.problem ? (
        <p className="text-sm text-red-600 dark:text-red-400">{state.problem}</p>
      ) : null}
    </section>
  );
}
