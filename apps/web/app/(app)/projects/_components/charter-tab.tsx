'use client';

/**
 * A project's Charter: the version in force, read as a page; beside it,
 * who its sponsor is, the version being written or waiting for their
 * yes, and what has happened to it. What each person is offered is
 * project-screen.model.ts's, by lib/projects/charter.ts's rules.
 */

import { Badge, Button, Card, Notice } from '@renkei/ui';
import {
  APPROVAL_RULE_LABEL,
  CHARTER_LISTS,
  CHARTER_WHY_LABEL,
  charterHistory,
  charterInForce,
  openCharter,
  type CharterText,
  type CharterView,
} from '@/lib/projects/charter';
import { shortDay } from '@/lib/projects/plan';
import { approvalLine, calls, charterForm, charterOffers } from './project-screen.model';
import type { TabProps } from './project-screen';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';
/** A row of presses: they wrap as whole buttons, never inside one. */
const BUTTONS = 'flex flex-wrap gap-2 [&>button]:whitespace-nowrap';

export default function CharterTab({ state, dispatch, act, today }: TabProps) {
  const { project, me, busy } = state;
  const may = charterOffers(project, me);
  const inForce = charterInForce(project.charters);
  const open = openCharter(project.charters);
  const nameOf = (subject: string | null) =>
    project.members.find((member) => member.subject === subject)?.name ?? 'Someone who has left';
  const sponsors = project.sponsors.map(nameOf);
  const sponsor =
    sponsors.length === 0 ? null : sponsors.length === 1 ? sponsors[0] : 'the sponsors';
  const on = (iso: string) => shortDay(iso.slice(0, 10), today);
  const to = calls(project.id);
  const write = () => dispatch({ type: 'opened', form: charterForm(project) });
  const shown = inForce ?? open;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        {project.locked ? <Notice tone="warning">{project.locked}</Notice> : null}

        {open && inForce ? (
          <OpenVersion open={open} author={nameOf(open.authorSubject)} sponsor={sponsor} />
        ) : null}

        {shown ? (
          <Card padding="lg" role="region" aria-label="Project charter">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600 dark:text-gray-400">
              {shown.status === 'approved' ? (
                <>
                  <Badge tone="green">Approved</Badge>
                  <span>
                    by {nameOf(shown.decidedBy)}
                    {shown.override ? ', on the sponsors’ behalf' : ', sponsor'}
                    {shown.decidedAt ? ` · ${on(shown.decidedAt)}` : ''} · version {shown.version}
                  </span>
                </>
              ) : shown.status === 'waiting' ? (
                <>
                  <Badge tone="amber">Waiting for {sponsor ?? 'the sponsor'}</Badge>
                  <span>version {shown.version}</span>
                </>
              ) : (
                <>
                  <Badge>Draft</Badge>
                  <span>not in force until the sponsor says yes</span>
                </>
              )}
            </p>
            <h2 className="mt-2 text-xl font-semibold">Project charter</h2>
            {shown.text ? (
              <CharterPage text={shown.text} />
            ) : (
              <p className={`mt-3 ${MUTED}`}>This version cannot be opened right now.</p>
            )}
          </Card>
        ) : (
          <Card padding="lg">
            <h2 className="text-lg font-semibold">No charter yet</h2>
            <p className={`mt-1 ${MUTED}`}>
              The charter says why this project exists, what done looks like, and what is in and
              out. Everyone on the project reads from it, and it takes effect when the sponsor says
              yes.
            </p>
            {may.write ? (
              <Button className="mt-4" disabled={project.locked !== null} onClick={write}>
                {may.write}
              </Button>
            ) : (
              <p className={`mt-3 ${MUTED}`}>
                The project manager or product owner writes the first one.
              </p>
            )}
          </Card>
        )}
      </div>

      <div className="space-y-4">
        {open ? (
          <Card padding="lg" role="region" aria-label="What happens next">
            <h2 className="font-semibold">
              {open.status === 'waiting'
                ? `Waiting for ${sponsor ?? 'the sponsor'}`
                : open.note
                  ? 'Sent back with a note'
                  : `Version ${open.version} is a draft`}
            </h2>
            {open.note ? (
              <blockquote className="mt-2 border-l-2 border-amber-400 pl-3 text-sm">
                {open.note}
                <footer className="mt-1 text-xs text-gray-500">{nameOf(open.decidedBy)}</footer>
              </blockquote>
            ) : null}
            {open.status === 'waiting' ? (
              <p className={`mt-1 ${MUTED}`}>{approvalLine(project, open)}</p>
            ) : null}
            {may.sendRefusal ? <p className={`mt-1 ${MUTED}`}>{may.sendRefusal}</p> : null}
            <div className={`mt-3 ${BUTTONS}`}>
              {may.approve ? (
                <Button
                  disabled={busy}
                  onClick={() => void act(to.charterStep(open.id, 'approve'))}
                >
                  Approve
                </Button>
              ) : null}
              {may.sendBack ? (
                <>
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      dispatch({
                        type: 'opened',
                        form: { kind: 'returnCharter', id: open.id, note: '' },
                      })
                    }
                  >
                    Send back with a note
                  </Button>
                </>
              ) : null}
              {may.override && !may.approve ? (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    dispatch({ type: 'opened', form: { kind: 'overrideCharter', id: open.id } })
                  }
                >
                  Approve on their behalf
                </Button>
              ) : null}
              {may.edit ? (
                <>
                  <Button
                    disabled={busy || !may.send}
                    onClick={() => void act(to.charterStep(open.id, 'send'))}
                  >
                    Send to {sponsor ?? 'the sponsor'}
                  </Button>
                  <Button variant="secondary" disabled={busy} onClick={write}>
                    Keep writing
                  </Button>
                  <Button
                    variant="quiet"
                    disabled={busy}
                    onClick={() =>
                      dispatch({ type: 'opened', form: { kind: 'withdrawCharter', id: open.id } })
                    }
                  >
                    Throw away
                  </Button>
                </>
              ) : null}
            </div>
          </Card>
        ) : inForce ? (
          <Card padding="lg">
            <h2 className="font-semibold">Changing the charter</h2>
            <p className={`mt-1 ${MUTED}`}>
              Anyone on the project can suggest a change. It takes effect when it is approved.
            </p>
            {may.write ? (
              <Button
                variant="secondary"
                className="mt-3"
                disabled={project.locked !== null}
                onClick={write}
              >
                {may.write}
              </Button>
            ) : null}
          </Card>
        ) : null}

        <Card padding="lg" role="region" aria-label="Sponsors">
          <h2 className="font-semibold">{sponsors.length > 1 ? 'Sponsors' : 'Sponsor'}</h2>
          {sponsors.length > 1 ? (
            <>
              <ul className="mt-1 text-sm">
                {sponsors.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
              <p className={`mt-1 ${MUTED}`}>
                The charter is approved when{' '}
                {APPROVAL_RULE_LABEL[project.charterApproval].toLowerCase()}.
              </p>
            </>
          ) : (
            <p className={`mt-1 ${MUTED}`}>
              {sponsor
                ? `${sponsor} says yes to the charter and to changes to it.`
                : 'Nobody yet. A sponsor is someone who says yes to the charter.'}
            </p>
          )}
          {may.sponsors ? (
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() =>
                dispatch({
                  type: 'opened',
                  form: {
                    kind: 'sponsors',
                    chosen: project.sponsors,
                    rule: project.charterApproval,
                  },
                })
              }
            >
              {sponsor ? 'Change sponsors' : 'Name a sponsor'}
            </Button>
          ) : null}
        </Card>

        {project.charters.length > 0 ? (
          <Card padding="lg" title="History">
            <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
              {charterHistory(project.charters).map((event) => (
                <li key={`${event.at}-${event.what}`} className="py-2">
                  <span className="block font-medium">{event.what}</span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {nameOf(event.who)} · {on(event.at)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

/** A change to the charter in force that is being written or waits: what it would change. */
function OpenVersion({
  open,
  author,
  sponsor,
}: {
  open: CharterView;
  author: string;
  sponsor: string | null;
}) {
  return (
    <Notice>
      <strong className="font-semibold">
        {author} suggested a change{open.summary ? `: ${open.summary}` : ''}.
      </strong>{' '}
      {open.status === 'waiting'
        ? `It is waiting for ${sponsor ?? 'the sponsor'}; until they say yes, the charter below stands.`
        : 'It is still a draft; the charter below stands.'}
    </Notice>
  );
}

function CharterPage({ text }: { text: CharterText }) {
  return (
    <div className="mt-4 space-y-5">
      {text.why ? (
        <section>
          <h3 className="font-semibold">{CHARTER_WHY_LABEL}</h3>
          <p className="mt-1 whitespace-pre-line leading-relaxed">{text.why}</p>
        </section>
      ) : null}
      <div className="grid gap-5 sm:grid-cols-2">
        {CHARTER_LISTS.filter((list) => text[list.key].length > 0).map((list) => (
          <section
            key={list.key}
            className={list.key === 'inScope' || list.key === 'outOfScope' ? '' : 'sm:col-span-2'}
          >
            <h3 className="font-semibold">{list.label}</h3>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {text[list.key].map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
