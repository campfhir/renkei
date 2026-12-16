import { asRecord } from '@renkei/guards';
import { doneStateOf, parseLinks, splitAddresses, str, strings, type DoneState } from './ui';

/** invariant: how far ahead a scheduled send has to be, at the least. */
export const MIN_LEAD_MS = 60_000;

const pad = (n: number) => String(n).padStart(2, '0');

/** invariant: the form a date input holds, in the local calendar (`YYYY-MM-DD`). */
export function localDateValue(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** invariant: the form a time input holds, on the local clock (`HH:mm`). */
export function localTimeValue(at: Date): string {
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/**
 * why: a time already too close to schedule gives none, like no time or
 * nonsense: pre-filling a refusal helps nobody.
 */
export function suggestedSendFields(
  sendAt: string,
  now: number
): { day: string; clock: string } | null {
  if (!sendAt) return null;
  const at = new Date(sendAt);
  if (Number.isNaN(at.getTime()) || at.getTime() < now + MIN_LEAD_MS) return null;
  return { day: localDateValue(at), clock: localTimeValue(at) };
}

/** invariant: anything in Send later makes it Schedule. */
export function sendLabel(day: string, clock: string): 'Schedule' | 'Send' {
  return day || clock ? 'Schedule' : 'Send';
}

export interface EmailDraft {
  draftId: string;
  kind: string;
  /** invariant: the message a reply or forward answers; '' on a card from before previews carried it. */
  messageId: string;
  to: string;
  cc: string;
  subject: string;
  body: string;
}

/** invariant: `body` is null where the card shows no editable text. */
export interface EmailFields {
  to: string;
  cc: string | null;
  subject: string;
  body: string | null;
  /** invariant: Send later's two halves, as the inputs hold them ('' when empty). */
  day: string;
  clock: string;
}

export type SendPlan =
  | { ok: true; args: Record<string, unknown>; when: Date | null; to: string[]; subject: string }
  | { ok: false; error: string };

/** why: a reply rebuilds the text around the thread, so it needs the message it answers. */
export function textEditable(draft: Pick<EmailDraft, 'kind' | 'messageId'>): boolean {
  return draft.kind === 'compose' || draft.messageId !== '';
}

/**
 * invariant: a new email sends every field. A reply goes out as previewed
 * except for what changed: a changed recipient or subject is a plain
 * override, and only a changed text rebuilds the draft (`replyTo`).
 */
export function planSend(draft: EmailDraft, fields: EmailFields, now: number): SendPlan {
  const compose = draft.kind === 'compose';
  const to = splitAddresses(fields.to);
  const cc = fields.cc === null ? [] : splitAddresses(fields.cc);
  let args: Record<string, unknown>;
  if (compose) {
    args = {
      overrides: { to, cc, subject: fields.subject, body: fields.body ?? draft.body },
    };
  } else {
    const comment = fields.body ?? draft.body;
    const textEdited =
      draft.messageId !== '' && fields.body !== null && comment.trim() !== draft.body.trim();
    if (textEdited && !comment.trim() && draft.kind !== 'forward') {
      return { ok: false, error: 'Write the reply, or discard it.' };
    }
    const overrides = {
      ...(to.join(', ') !== draft.to ? { to } : {}),
      ...(fields.cc !== null && cc.join(', ') !== draft.cc ? { cc } : {}),
      ...(fields.subject.trim() !== draft.subject.trim() ? { subject: fields.subject } : {}),
      ...(textEdited ? { comment } : {}),
    };
    args = {
      ...(Object.keys(overrides).length > 0 ? { overrides } : {}),
      ...(textEdited ? { replyTo: { messageId: draft.messageId, kind: draft.kind } } : {}),
    };
  }
  if (to.length === 0) return { ok: false, error: 'Add someone to send it to.' };

  let when: Date | null = null;
  if (fields.day || fields.clock) {
    if (!fields.day || !fields.clock) {
      return { ok: false, error: 'Pick both a send date and a time.' };
    }
    // vendor: with no offset in the string, Date reads it as the viewer's local time.
    when = new Date(`${fields.day}T${fields.clock}`);
    if (Number.isNaN(when.getTime()) || when.getTime() < now + MIN_LEAD_MS) {
      return { ok: false, error: 'Pick a send time at least a minute from now.' };
    }
  }
  return {
    ok: true,
    args: { draftId: draft.draftId, ...args, ...(when ? { sendAt: when.toISOString() } : {}) },
    when,
    to,
    subject: fields.subject,
  };
}

export const KIND_TITLES: Record<string, string> = {
  compose: 'New email',
  reply: 'Reply',
  replyAll: 'Reply all',
  forward: 'Forward',
};

export interface PreviewedDraft extends EmailDraft {
  bcc: string;
  /** invariant: the server's rendering of the body, shown where the text is read-only. */
  bodyHtml: string;
  /** invariant: the send time the model suggested (an instant), or ''. */
  sendAt: string;
  /** invariant: one draft, one key. */
  stateKey: string;
  /** invariant: the receipt the server holds for this draft, if it was decided (on any device). */
  resolved: DoneState | null;
}

export type DraftRead = { ok: true; draft: PreviewedDraft } | { ok: false; error: string };

/**
 * invariant: `errorText` is the result's own text, the line shown when the
 * tool failed or made no draft.
 */
export function readDraft(
  structuredContent: unknown,
  isError: boolean,
  errorText: string
): DraftRead {
  const draft = asRecord(structuredContent);
  const draftId = str(draft.draftId);
  if (isError || !draftId) {
    return { ok: false, error: errorText || 'The draft could not be created.' };
  }
  return {
    ok: true,
    draft: {
      draftId,
      kind: str(draft.kind) || 'compose',
      messageId: str(draft.messageId),
      to: strings(draft.to).join(', '),
      cc: strings(draft.cc).join(', '),
      bcc: strings(draft.bcc).join(', '),
      subject: str(draft.subject),
      body: str(draft.body),
      bodyHtml: str(draft.bodyHtml),
      sendAt: str(draft.sendAt),
      stateKey: `renkei-email:${draftId}`,
      resolved: doneStateOf(draft.resolved),
    },
  };
}

/**
 * invariant: the server's receipt comes first, else this browser's.
 *
 * why: keyed by the draft, so deciding one card never turns another into a
 * receipt: the next draft in the chat opens as a live form.
 */
export function openingReceipt(
  draft: Pick<PreviewedDraft, 'resolved'>,
  remembered: DoneState | null
): DoneState | null {
  return draft.resolved ?? remembered;
}

export interface EmailLayout {
  title: string;
  /** invariant: To and Subject are always editable; Cc only when the draft has one. */
  ccEditable: boolean;
  /** invariant: shown read-only; null for none. */
  bcc: string | null;
  /** invariant: null where the text is read-only. */
  textLabel: 'Body' | 'Note' | null;
  /** invariant: the server's rendering where it sent one, else the plain text. */
  readonlyBody: { html: string } | { text: string } | null;
  /** invariant: a reply or forward: the quoted thread goes out under the person's text. */
  quotedThreadNote: boolean;
}

export function emailLayout(draft: PreviewedDraft): EmailLayout {
  const editable = textEditable(draft);
  return {
    title: KIND_TITLES[draft.kind] ?? 'Email',
    ccEditable: draft.cc !== '',
    bcc: draft.bcc || null,
    textLabel: !editable ? null : draft.kind === 'forward' ? 'Note' : 'Body',
    readonlyBody: editable
      ? null
      : draft.bodyHtml
        ? { html: draft.bodyHtml }
        : { text: draft.body },
    quotedThreadNote: draft.kind !== 'compose',
  };
}

export type Outcome =
  | { ok: true; done: DoneState; context: string }
  /** invariant: the card shows this line and its buttons come back, so the person can try again. */
  | { ok: false; error: string };

type PlannedSend = Extract<SendPlan, { ok: true }>;

export function sendOutcome(
  kind: string,
  plan: PlannedSend,
  answer: { isError: boolean; text: string }
): Outcome {
  const { when } = plan;
  if (answer.isError) {
    return { ok: false, error: answer.text || (when ? 'Scheduling failed' : 'Send failed') };
  }
  const sentTo = plan.to.join(', ');
  const what = `To ${sentTo}${plan.subject ? ` — “${plan.subject}”` : ''}`;
  const links = parseLinks(answer.text);
  const card = KIND_TITLES[kind] ?? 'email';
  return {
    ok: true,
    done: {
      icon: 'sent',
      ...(links.length > 0 ? { links } : {}),
      headline: when ? 'Scheduled' : 'Sent',
      detail: when ? `${what} — sends ${when.toLocaleString()}` : what,
    },
    context: when
      ? `The user reviewed the ${card} preview and scheduled it to ${sentTo} for ${when.toISOString()}.`
      : `The user reviewed the ${card} preview and sent it to ${sentTo}.`,
  };
}

/** invariant: Discard deletes the draft, whatever the fields say: it sends only the draft's id. */
export function discardCall(draft: Pick<EmailDraft, 'draftId'>): {
  name: 'outlook_discard_draft_confirm';
  args: { draftId: string };
} {
  return { name: 'outlook_discard_draft_confirm', args: { draftId: draft.draftId } };
}

export function discardOutcome(answer: { isError: boolean; text: string }): Outcome {
  if (answer.isError) return { ok: false, error: answer.text || 'Discard failed' };
  return {
    ok: true,
    done: { icon: 'cancelled', headline: 'Discarded', detail: 'Nothing was sent.' },
    context: 'The user discarded the email draft from the preview card. Nothing was sent.',
  };
}
