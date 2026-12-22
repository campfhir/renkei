/**
 * What a person marked done on their briefing. It is kept for a while
 * after, sealed like the briefing, and told to every briefing written in
 * that time: a message they answered by phone still reads as unanswered
 * to whoever looks at their mail.
 */

import { isRecord, isString } from '@renkei/guards';
import { BRIEFING_LIMITS, type BriefingDocument } from './document';

/** How long a thing marked done is kept from coming back. */
export const DONE_DAYS = 14;

/** One thing marked done, in the words the briefing had for it. */
export interface DoneItem {
  title: string;
  detail: string | null;
}

/** One as it is stored: which it is, and when it was marked. */
export interface DoneEntry extends DoneItem {
  id: string;
  doneAt: Date;
}

/** The start of the time things marked done still count from. */
export function doneSince(now: Date): Date {
  return new Date(now.getTime() - DONE_DAYS * 24 * 60 * 60_000);
}

/** A thing to mark done, as a request or the store has it; null when it names nothing. */
export function parseDoneItem(value: unknown): DoneItem | null {
  if (!isRecord(value) || !isString(value.title) || value.title.trim() === '') return null;
  return {
    title: value.title.trim().slice(0, BRIEFING_LIMITS.titleChars),
    detail: isString(value.detail)
      ? value.detail.trim().slice(0, BRIEFING_LIMITS.detailChars)
      : null,
  };
}

/** Whether a briefing was written knowing exactly the things now marked done. */
export function knowsWhatIsDone(
  briefing: Pick<BriefingDocument, 'doneIds'>,
  done: readonly Pick<DoneEntry, 'id'>[]
): boolean {
  const known = new Set(briefing.doneIds);
  return known.size === done.length && done.every((entry) => known.has(entry.id));
}

const sameItem = (a: DoneItem, b: DoneItem) => a.title === b.title && a.detail === b.detail;

/** A briefing without what is marked done, for the time before its redraft. */
export function withoutDone(
  briefing: BriefingDocument,
  done: readonly DoneItem[]
): BriefingDocument {
  const { lead } = briefing;
  const open = <Item extends DoneItem>(items: Item[]) =>
    items.filter((item) => !done.some((entry) => sameItem(entry, item)));
  return {
    ...briefing,
    lead: lead && open([{ title: lead.title, detail: lead.why }]).length > 0 ? lead : null,
    waitingOnYou: open(briefing.waitingOnYou),
    waitingOnOthers: open(briefing.waitingOnOthers),
    goodToKnow: open(briefing.goodToKnow),
  };
}
