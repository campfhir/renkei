/**
 * What a bot is waiting on a person for, said the way the person would
 * say it. A bot stops and asks in two ways: it has prepared changes and
 * wants a go-ahead (an approval), or it needs a fact it could not find (a
 * question). Either puts a card wherever the person meets the bot: in the
 * chat that asked it, on its task's row and on the task's page.
 *
 * The card leads with a summary, not the calls, and the summary is the
 * bot's own: its headline for what it wants to do, then the line it wrote
 * for each change when it prepared it ("Tell Grace the call moved to
 * Thursday"). What it will actually call, tool by tool with the arguments
 * it gave, sits behind Details, for the person whose decision it is.
 *
 * Whose decision it is rides on the ask: theirs (`cardId` is set and the
 * card has its buttons) or someone else's (`cardId` is null, and the card
 * only says who it is waiting for).
 *
 * components/pending-ask.tsx renders from this. Tested in pending-ask.test.ts.
 */

import type { FormNode } from '@renkei/agents';
import {
  proposedActions,
  questionFormFrom,
  type ProposedAction,
  type ProposedCallView,
} from '@/app/(app)/cards.model';

export type PendingAsk =
  | {
      kind: 'approval';
      /** The card to decide; null when the decision is someone else's. */
      cardId: string | null;
      /** Who it waits for, as the viewer would say it: "you", or a name. */
      decider: string;
      /** The bot's own words for what the changes do and why. */
      headline: string;
      /** The bot's own line for each change, in the order they would run. */
      lines: string[];
      /** Each change as the call it is, with its arguments; only for the person who decides. */
      details: ProposedAction[];
    }
  | {
      kind: 'question';
      cardId: string | null;
      decider: string;
      /** What it asks. */
      message: string;
      /** The form to answer on; only for the person who answers. */
      form: FormNode[];
    };

/** A pause card as the store holds it (agentRuns.findPauseCard). */
export interface PauseCard {
  id: string;
  kind: string;
  summary: string;
  suggestedAction: unknown;
}

/** The argument rows that say what a call is about, most telling first. */
const ABOUT_ROWS = ['title', 'name', 'subject', 'summary', 'path', 'query', 'channel', 'to'];

/** Who or what one call is about, in a few words. */
export function aboutOf(call: ProposedCallView): string | null {
  if (call.kind === 'email') {
    const to = call.rows.find((row) => row.label === 'To')?.value;
    const parts = [to ? `to ${to}` : null, call.subject ? `“${call.subject}”` : null];
    return parts.filter((part) => part !== null).join(' · ') || null;
  }
  if (call.kind === 'issue') {
    const parts = [call.summary ? `“${call.summary}”` : null, call.subtitle || null];
    return parts.filter((part) => part !== null).join(' · ') || null;
  }
  for (const label of ABOUT_ROWS) {
    const row = call.rows.find((candidate) => candidate.label === label);
    if (row && row.value.trim()) return row.value.trim();
  }
  return null;
}

/**
 * The line a change gets on the card: what the bot wrote for it. A change
 * staged with no words of the bot's (a card from before it had to write
 * them) is named by its tool and what it is about instead.
 */
function lineOf(action: ProposedAction): string {
  if (action.reason.trim()) return action.reason.trim();
  const about = aboutOf(action.call);
  return about ? `${action.label} · ${about}` : action.label;
}

/**
 * A pause card as the ask a person reads. `mine` is whether the viewer
 * decides it; when they do not, the changes in full and the form are left
 * off: they are for the person who answers.
 */
export function pendingAskOf(card: PauseCard, mine: boolean, decider: string): PendingAsk | null {
  if (card.kind === 'question') {
    return {
      kind: 'question',
      cardId: mine ? card.id : null,
      decider: mine ? 'you' : decider,
      message: card.summary,
      form: mine ? questionFormFrom(card.suggestedAction) : [],
    };
  }
  if (card.kind !== 'approval') return null;
  const actions = proposedActions(card.suggestedAction);
  return {
    kind: 'approval',
    cardId: mine ? card.id : null,
    decider: mine ? 'you' : decider,
    headline: card.summary,
    lines: actions.map(lineOf),
    details: mine ? actions : [],
  };
}

/** The strip over the card: whose move it is. */
export function askHeading(ask: PendingAsk): string {
  if (ask.cardId !== null) {
    return ask.kind === 'approval' ? 'Needs your OK' : 'A question for you';
  }
  return ask.kind === 'approval'
    ? `Waiting for ${ask.decider} to approve`
    : `Waiting for ${ask.decider} to answer`;
}

/** The small line under an approval's buttons. */
export const NOTHING_UNTIL_APPROVED = 'Nothing is done until you approve.';

/** What the card says once the person has decided, until the bot moves on. */
export function decidedLine(decision: 'approve' | 'decline' | 'answer'): string {
  switch (decision) {
    case 'approve':
      return 'You approved. It is carrying this out.';
    case 'decline':
      return 'You declined. None of this was done.';
    case 'answer':
      return 'You answered. It is carrying on.';
  }
}
