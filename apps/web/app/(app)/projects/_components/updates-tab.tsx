'use client';

/**
 * A project's Updates tab: the updates posted to everyone on it, and
 * for whoever runs the plan the draft of the next one. The project
 * manager corrects or deletes what was posted. What each press sends is
 * updates-tab.model.ts's.
 */

import { useReducer } from 'react';
import { Button, Card, Notice, Textarea } from '@renkei/ui';
import { shortDay } from '@/lib/projects/plan';
import { canPostUpdates, postedUpdates, UPDATE_MAX_CHARS } from '@/lib/projects/updates';
import type { Call } from './project-screen.model';
import type { TabProps } from './project-screen';
import {
  correctCall,
  corrects,
  deleteCall,
  discardCall,
  draftedLine,
  draftText,
  initUpdates,
  openDraft,
  postCall,
  saveCall,
  updatesReducer,
  writeCall,
} from './updates-tab.model';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';
const BUTTONS = 'flex flex-wrap gap-2 [&>button]:whitespace-nowrap';

export default function UpdatesTab({ state: screen, act, today }: TabProps) {
  const { project, busy } = screen;
  const [state, dispatch] = useReducer(updatesReducer, undefined, initUpdates);
  const nameOf = (subject: string | null) =>
    project.members.find((member) => member.subject === subject)?.name ?? 'Someone who has left';
  const on = (day: string) => shortDay(day.slice(0, 10), today);
  const draft = openDraft(project);
  const posted = postedUpdates(project.updates);

  const send = async (call: Call | null) => {
    if (call && (await act(call))) dispatch({ type: 'saved' });
  };

  return (
    <div className="space-y-4">
      {project.locked ? <Notice tone="warning">{project.locked}</Notice> : null}
      {canPostUpdates(project.myRole) ? (
        <Card padding="lg" title="Next update" role="region" aria-label="Next update">
          {draft ? (
            <>
              <p className={MUTED}>
                {draftedLine(draft, nameOf)} Covers {on(draft.periodStart)} to {on(draft.periodEnd)}
                . Nobody else sees it until you post it.
              </p>
              <Textarea
                aria-label="Draft update"
                className="mt-3"
                rows={12}
                maxLength={UPDATE_MAX_CHARS}
                value={draftText(state, draft)}
                onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
              />
              <div className={`${BUTTONS} mt-3`}>
                <Button
                  disabled={busy || postCall(state, project) === null}
                  onClick={() => void send(postCall(state, project))}
                >
                  Post update
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy || saveCall(state, project) === null}
                  onClick={() => void send(saveCall(state, project))}
                >
                  Save draft
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void send(writeCall(project))}
                >
                  Write it again
                </Button>
                <Button
                  variant="quiet"
                  disabled={busy}
                  onClick={() => void send(discardCall(project))}
                >
                  Discard
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className={MUTED}>
                A draft is written from the plan and the last week’s work: what was done, what is
                waiting and what needs attention. You read and change it, then post it to everyone
                on the project.
              </p>
              <div className="mt-3">
                <Button disabled={busy} onClick={() => void send(writeCall(project))}>
                  {busy ? 'Writing…' : 'Draft this week’s update'}
                </Button>
              </div>
            </>
          )}
        </Card>
      ) : null}

      <Card padding="lg" title="Updates" role="region" aria-label="Updates">
        {posted.length === 0 ? (
          <p className={MUTED}>No update has been posted yet.</p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-800">
            {posted.map((update) => (
              <li key={update.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                <p className={MUTED}>
                  {nameOf(update.postedBy)} · {on(update.postedAt ?? update.createdAt)}
                  {update.editedAt ? ` · edited ${on(update.editedAt)}` : ''}
                </p>
                {state.correcting?.id === update.id ? (
                  <>
                    <Textarea
                      aria-label="The update, corrected"
                      rows={8}
                      autoFocus
                      maxLength={UPDATE_MAX_CHARS}
                      value={state.correcting.text}
                      onChange={(event) =>
                        dispatch({ type: 'correctTyped', text: event.target.value })
                      }
                    />
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded-sm border-gray-300"
                        checked={state.correcting.tell}
                        onChange={(event) =>
                          dispatch({ type: 'tellSet', tell: event.target.checked })
                        }
                      />
                      Tell everyone it was corrected
                    </label>
                    <div className={BUTTONS}>
                      <Button
                        size="sm"
                        disabled={busy || correctCall(state, project) === null}
                        onClick={() => void send(correctCall(state, project))}
                      >
                        Save
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => dispatch({ type: 'closed' })}
                      >
                        Cancel
                      </Button>
                    </div>
                  </>
                ) : (
                  <p className="max-w-prose whitespace-pre-wrap text-sm leading-relaxed">
                    {update.text ?? 'This update cannot be read right now.'}
                  </p>
                )}
                {state.deleting === update.id ? (
                  <Notice tone="warning">
                    <p>
                      Delete this update? Nobody on the project will see it any more, and the
                      assistant stops answering from it. This cannot be undone.
                    </p>
                    <div className={`${BUTTONS} mt-2`}>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => dispatch({ type: 'closed' })}
                      >
                        Keep it
                      </Button>
                      <Button
                        variant="dangerSolid"
                        size="sm"
                        disabled={busy}
                        onClick={() => void send(deleteCall(state, project))}
                      >
                        Delete update
                      </Button>
                    </div>
                  </Notice>
                ) : corrects(project) && !project.locked && state.correcting?.id !== update.id ? (
                  <div className={BUTTONS}>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => dispatch({ type: 'correctOpened', update })}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => dispatch({ type: 'deleteAsked', id: update.id })}
                    >
                      Delete
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
