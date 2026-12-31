'use client';

/**
 * Teams: your teams, your invitations, and forming a team. What the screen
 * decides is teams-screen.model.ts.
 */

import { useReducer } from 'react';
import Link from 'next/link';
import { Badge, Button, Notice, Textarea, buttonClass, cardClass } from '@renkei/ui';
import Modal from '@/components/modal';
import { sendTeams as send } from '@/lib/teams/client';
import {
  PROMPT_MAX,
  canSavePrompt,
  initTeams,
  memberCount,
  nothingYet,
  promptRequest,
  refusalWords,
  teamsReducer,
  type InvitationRow,
  type TeamRow,
} from './teams-screen.model';

function TeamList({ label, teams }: { label: string; teams: TeamRow[] }) {
  if (teams.length === 0) return null;
  return (
    <section aria-label={label} className={`${cardClass('none')} overflow-hidden`}>
      <h2 className="border-b border-gray-200 bg-gray-50 px-4 py-2 text-xs font-semibold tracking-wide text-gray-500 uppercase dark:border-gray-800 dark:bg-gray-900">
        {label}
      </h2>
      <ul>
        {teams.map((team, index) => (
          <li
            key={team.id}
            className={index > 0 ? 'border-t border-gray-200 dark:border-gray-800' : ''}
          >
            <Link
              href={`/preferences/teams/${team.id}`}
              className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-gray-900"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{team.name}</span>
              {team.role === 'leader' ? <Badge tone="blue">Leader</Badge> : null}
              <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">
                {memberCount(team.members)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function TeamsScreen(props: {
  teams: TeamRow[];
  invitations: InvitationRow[];
  others: TeamRow[];
  prompt: string | null;
}) {
  const [state, dispatch] = useReducer(teamsReducer, props, initTeams);
  const dialog = state.dialog;

  async function answer(teamId: string, accept: boolean) {
    dispatch({ type: 'answerSent', teamId });
    const result = await send(`/api/teams/${teamId}/invitation`, 'POST', { accept });
    if (result.ok) dispatch({ type: 'answered', teamId, accept });
    else dispatch({ type: 'answerFailed', problem: refusalWords(result.body) });
  }

  async function savePrompt() {
    dispatch({ type: 'dialogSent' });
    const request = promptRequest(state);
    const result = await send('/api/admin/org-settings', 'PUT', request);
    if (result.ok) dispatch({ type: 'promptStored', prompt: request.teamContextPrompt });
    else dispatch({ type: 'dialogFailed', problem: refusalWords(result.body, 'Could not save.') });
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 text-lg font-semibold">Teams</h2>
        {state.prompt !== null ? (
          <Button variant="secondary" onClick={() => dispatch({ type: 'promptOpened' })}>
            Context prompt
          </Button>
        ) : null}
        <Link href="/preferences/teams/new" className={buttonClass()}>
          New team
        </Link>
      </header>

      {state.problem ? <Notice tone="error">{state.problem}</Notice> : null}

      {state.invitations.length > 0 ? (
        <section aria-label="Invitations" className="space-y-2">
          {state.invitations.map((invitation) => (
            <div key={invitation.id} className={`${cardClass()} flex flex-wrap items-center gap-3`}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{invitation.name}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {invitation.invitedBy} asked you to join · {memberCount(invitation.members)}
                </p>
              </div>
              <Button
                size="sm"
                onClick={() => void answer(invitation.id, true)}
                disabled={state.answering !== null}
              >
                Accept
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void answer(invitation.id, false)}
                disabled={state.answering !== null}
              >
                Decline
              </Button>
            </div>
          ))}
        </section>
      ) : null}

      <TeamList label="Your teams" teams={state.teams} />
      <TeamList label="Other teams" teams={state.others} />
      {nothingYet(state) ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">No teams yet.</p>
      ) : null}

      {dialog?.kind === 'prompt' ? (
        <Modal title="Context prompt" size="lg" onClose={() => dispatch({ type: 'dialogClosed' })}>
          <div className="space-y-3">
            <Textarea
              aria-label="Context prompt"
              rows={10}
              maxLength={PROMPT_MAX}
              value={dialog.text}
              onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
              placeholder="Empty uses Renkei’s own wording."
              className="w-full text-sm"
            />
            {dialog.problem ? (
              <p className="text-sm text-red-600 dark:text-red-400">{dialog.problem}</p>
            ) : null}
            <div className="flex justify-end">
              <Button onClick={() => void savePrompt()} disabled={!canSavePrompt(state)}>
                Save
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
