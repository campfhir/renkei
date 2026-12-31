'use client';

/**
 * One team: its people, asked and in, and its context as markdown, which
 * its leaders edit and its members read. What the screen decides is
 * team-screen.model.ts.
 */

import { useReducer } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Badge, Button, Input, Notice, Textarea, cardClass, fieldClass } from '@renkei/ui';
import Modal from '@/components/modal';
import { sendTeams as send } from '@/lib/teams/client';
import PersonFace from '@/components/person-face';
import { PersonCombobox } from '@/components/person-combobox';
import { chatClient } from '@/lib/chat/client';
import type { PickablePerson } from '@/lib/person-combobox.model';
import {
  ROW_ACTION_LABEL,
  TEAM_NAME_MAX,
  canInvite,
  canRename,
  canSaveContext,
  chatOpener,
  contextRequest,
  initTeam,
  inviteRequest,
  pickable,
  refusalWords,
  renameRequest,
  roomLeft,
  rowActions,
  teamReducer,
  type RowAction,
  type TeamMember,
} from './team-screen.model';

export default function TeamScreen(props: {
  id: string;
  name: string;
  me: string;
  canManage: boolean;
  canLeave: boolean;
  members: TeamMember[];
  people: PickablePerson[];
  context: string;
  contextMax: number;
  contextUnavailable: boolean;
}) {
  const [state, dispatch] = useReducer(teamReducer, props, initTeam);
  const router = useRouter();
  const base = `/api/teams/${state.id}`;
  const dialog = state.dialog;
  const room = roomLeft(state);

  /** Send, then say what happened: the reducer keeps what was typed when it is refused. */
  async function act(what: string, call: () => ReturnType<typeof send>, done: () => void) {
    dispatch({ type: 'sent', what });
    const result = await call();
    if (result.ok) done();
    else dispatch({ type: 'failed', problem: refusalWords(result.body) });
  }

  const invite = () => {
    const person = state.people.find((row) => row.subject === state.pick);
    if (!person) return;
    void act(
      'invite',
      () => send(`${base}/members`, 'POST', inviteRequest(state)),
      () => dispatch({ type: 'invited', person, role: state.pickRole })
    );
  };

  const onRow = (member: TeamMember, action: RowAction) => {
    const url = `${base}/members/${encodeURIComponent(member.subject)}`;
    if (action === 'lead' || action === 'unlead') {
      const role = action === 'lead' ? 'leader' : 'member';
      void act(
        `${action}:${member.subject}`,
        () => send(url, 'PATCH', { role }),
        () => dispatch({ type: 'roleChanged', subject: member.subject, role })
      );
      return;
    }
    void act(
      `${action}:${member.subject}`,
      () => send(url, 'DELETE'),
      () => dispatch({ type: 'removed', subject: member.subject })
    );
  };

  const leave = () =>
    void act(
      'leave',
      () => send(`${base}/members/${encodeURIComponent(state.me)}`, 'DELETE'),
      () => {
        router.push('/preferences/teams');
        router.refresh();
      }
    );

  const remove = () =>
    void act(
      'delete',
      () => send(base, 'DELETE'),
      () => {
        router.push('/preferences/teams');
        router.refresh();
      }
    );

  const rename = () => {
    const request = renameRequest(state);
    void act(
      'rename',
      () => send(base, 'PATCH', request),
      () => dispatch({ type: 'renamed', name: request.name })
    );
  };

  const saveContext = () => {
    const request = contextRequest(state);
    void act(
      'context',
      () => send(`${base}/context`, 'PUT', request),
      () => dispatch({ type: 'contextStored', markdown: request.markdown.trim() })
    );
  };

  // A new chat with the ask waiting in its box, for the leader to send.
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
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <Link
            href="/preferences/teams"
            className="text-xs text-gray-500 hover:underline dark:text-gray-400"
          >
            Teams
          </Link>
          <h2 className="truncate text-lg font-semibold">{state.name}</h2>
        </div>
        {state.canManage ? (
          <Button
            variant="secondary"
            onClick={() => dispatch({ type: 'dialogOpened', kind: 'rename' })}
          >
            Rename
          </Button>
        ) : null}
        {state.canLeave ? (
          <Button
            variant="secondary"
            onClick={() => dispatch({ type: 'dialogOpened', kind: 'leave' })}
          >
            Leave
          </Button>
        ) : null}
        {state.canManage ? (
          <Button
            variant="danger"
            onClick={() => dispatch({ type: 'dialogOpened', kind: 'delete' })}
          >
            Delete
          </Button>
        ) : null}
      </header>

      {state.problem && dialog === null ? <Notice tone="error">{state.problem}</Notice> : null}

      <section aria-labelledby="team-context" className={`${cardClass()} flex items-center gap-3`}>
        <h2 id="team-context" className="min-w-0 flex-1 text-sm font-semibold">
          Team context
        </h2>
        {props.contextUnavailable ? (
          <span className="text-sm text-red-600 dark:text-red-400">Could not be opened</span>
        ) : (
          <>
            {state.canManage ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void openChat()}
                disabled={state.opening}
              >
                Update with chat
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => dispatch({ type: 'dialogOpened', kind: 'context' })}
            >
              {state.canManage ? 'Edit' : 'View'}
            </Button>
          </>
        )}
      </section>

      <section aria-labelledby="team-people" className={`${cardClass('none')} overflow-hidden`}>
        <h2
          id="team-people"
          className="border-b border-gray-200 bg-gray-50 px-4 py-2 text-xs font-semibold tracking-wide text-gray-500 uppercase dark:border-gray-800 dark:bg-gray-900"
        >
          People
        </h2>
        {state.canManage ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-3 dark:border-gray-800">
            <PersonCombobox
              label="Someone to ask"
              people={pickable(state)}
              value={state.pick}
              onChange={(subject) => dispatch({ type: 'picked', subject })}
              className="min-w-0 flex-1"
            />
            <select
              className={fieldClass('md', true)}
              aria-label="Ask them in as"
              value={state.pickRole}
              onChange={(event) =>
                dispatch({
                  type: 'pickRoleChanged',
                  role: event.target.value === 'leader' ? 'leader' : 'member',
                })
              }
            >
              <option value="member">As a member</option>
              <option value="leader">As a leader</option>
            </select>
            <Button onClick={invite} disabled={!canInvite(state)}>
              Invite
            </Button>
          </div>
        ) : null}
        <ul>
          {state.members.map((member, index) => (
            <li
              key={member.subject}
              className={`flex flex-wrap items-center gap-3 px-4 py-3 ${index > 0 ? 'border-t border-gray-200 dark:border-gray-800' : ''}`}
            >
              <PersonFace subject={member.subject} name={member.name} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{member.name}</p>
                {member.email && member.email !== member.name ? (
                  <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                    {member.email}
                  </p>
                ) : null}
              </div>
              {member.role === 'leader' ? <Badge tone="blue">Leader</Badge> : null}
              {member.status === 'invited' ? <Badge tone="amber">Invited</Badge> : null}
              {rowActions(state, member).map((action) => (
                <Button
                  key={action}
                  size="sm"
                  variant={action === 'remove' || action === 'withdraw' ? 'danger' : 'secondary'}
                  aria-label={`${ROW_ACTION_LABEL[action]}: ${member.name}`}
                  onClick={() => onRow(member, action)}
                  disabled={state.busy !== null}
                >
                  {ROW_ACTION_LABEL[action]}
                </Button>
              ))}
            </li>
          ))}
        </ul>
      </section>

      {dialog?.kind === 'context' ? (
        <Modal title="Team context" size="lg" onClose={() => dispatch({ type: 'dialogClosed' })}>
          <div className="space-y-2">
            <Textarea
              aria-label="Team context"
              rows={16}
              readOnly={!state.canManage}
              value={dialog.text}
              onChange={(event) => dispatch({ type: 'dialogTyped', text: event.target.value })}
              placeholder={'# What we do\n\n# How we work\n\n# What we are aiming for'}
              className="w-full font-mono text-sm"
            />
            {state.canManage ? (
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className={`flex-1 text-xs tabular-nums ${room.over ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}
                >
                  {room.label}
                </span>
                {state.problem ? (
                  <span className="text-sm text-red-600 dark:text-red-400">{state.problem}</span>
                ) : null}
                <Button onClick={saveContext} disabled={!canSaveContext(state)}>
                  Save
                </Button>
              </div>
            ) : null}
          </div>
        </Modal>
      ) : null}

      {dialog?.kind === 'rename' ? (
        <Modal title="Rename team" size="sm" onClose={() => dispatch({ type: 'dialogClosed' })}>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (canRename(state)) rename();
            }}
          >
            <Input
              aria-label="Team name"
              autoFocus
              maxLength={TEAM_NAME_MAX}
              value={dialog.text}
              onChange={(event) => dispatch({ type: 'dialogTyped', text: event.target.value })}
              className="w-full"
            />
            {state.problem ? (
              <p className="text-sm text-red-600 dark:text-red-400">{state.problem}</p>
            ) : null}
            <div className="flex justify-end">
              <Button type="submit" disabled={!canRename(state)}>
                Rename
              </Button>
            </div>
          </form>
        </Modal>
      ) : null}

      {dialog?.kind === 'leave' || dialog?.kind === 'delete' ? (
        <Modal
          title={dialog.kind === 'leave' ? `Leave ${state.name}?` : `Delete ${state.name}?`}
          size="sm"
          onClose={() => dispatch({ type: 'dialogClosed' })}
        >
          <div className="space-y-3">
            {state.problem ? (
              <p className="text-sm text-red-600 dark:text-red-400">{state.problem}</p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => dispatch({ type: 'dialogClosed' })}>
                Cancel
              </Button>
              <Button
                variant="dangerSolid"
                onClick={dialog.kind === 'leave' ? leave : remove}
                disabled={state.busy !== null}
              >
                {dialog.kind === 'leave' ? 'Leave' : 'Delete'}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
