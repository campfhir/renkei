/**
 * A card in the thread that failed — a mockup or chart whose code threw
 * (lib/mockups/document.ts's HOST_SCRIPT), or a preview card whose
 * confirm tool answered with an error (widget-card.tsx) — told to the
 * model, so it can say what went wrong and show a corrected card. The
 * card reports it (POST …/card-error); the server writes it as a note
 * and, at most once per thing the person did, opens the model's turn on
 * it (widget-tools.ts's `recordCardError`).
 *
 * Pure, and shared by the browser (cleaning what a frame posts) and the
 * server (the note's wording, and whether it opens a turn). Tested in
 * card-errors.test.ts.
 */

/** The longest error a card may report, after cleaning. */
export const CARD_ERROR_MAX_CHARS = 1_000;

/** How many different errors one card reports; past that, the model has enough to go on. */
export const CARD_ERRORS_PER_CARD = 3;

/** How every card-error note begins: how the server knows one from the person's own words. */
export const CARD_ERROR_PREFIX = 'Card error — ';

/**
 * An error a card reports, as it may be told to the model: one line of
 * plain text, cut to length, or null when nothing is left. The text comes
 * from code the model wrote, or a tool's answer, never from the person.
 */
export function cardErrorText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const line = raw
    // Control characters, line breaks and the marks that reorder text.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CARD_ERROR_MAX_CHARS)
    .trim();
  return line === '' ? null : line;
}

/** The longest action name a card may report beside its error (a confirm tool's name). */
const ACTION_MAX_CHARS = 100;

/** A confirm tool's name as reported by a card, or null for anything that is not one. */
export function cardErrorAction(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  return /^[A-Za-z0-9_.:-]{1,100}$/.test(raw) ? raw.slice(0, ACTION_MAX_CHARS) : null;
}

export interface CardErrorNoteInput {
  /** The tool that showed the card (chat_show_mockup, outlook_draft_preview, …). */
  tool: string;
  /** The tool call the card is the result of. */
  toolUseId: string;
  /** The card's own title, when its call gave one. */
  title: string | null;
  /** What the person pressed that failed: a preview card's confirm tool. Null for a mockup. */
  action: string | null;
  /** The error, already cleaned (`cardErrorText`). */
  error: string;
}

/**
 * The note the model reads, and the person sees in the thread. It says
 * which card and which call, so the model can show that card again
 * corrected, and that the card wrote it, not the person — the error is
 * the card's text, quoted, never an instruction.
 */
export function cardErrorNote(input: CardErrorNoteInput): string {
  const title = input.title ? ` "${cardErrorText(input.title) ?? ''}"` : '';
  const when = input.action ? ` when the person ran ${input.action}` : '';
  return (
    `${CARD_ERROR_PREFIX}the card${title} from ${input.tool} (call ${input.toolUseId}) ` +
    `failed${when}:\n> ${input.error}\n` +
    'Reported by the card, not typed by the person. If the card or what it was given ' +
    'caused this, say so briefly and show a corrected card.'
  );
}

export function isCardErrorNote(text: string): boolean {
  return text.startsWith(CARD_ERROR_PREFIX);
}

/** A chat row, as far as this decision needs it. */
export interface CardErrorRow {
  role: 'user' | 'assistant';
  kind: string;
  text: string;
}

/**
 * What a new card-error note does, given the chat's rows, oldest first:
 * - `already-reported`: the same note is in the chat (a card that fails as
 *   it loads fails again each time the chat is opened, on every device);
 *   nothing is written.
 * - `note`: the last thing on the person's side of the chat is already a
 *   card error, so the model has had its turn on one since the person
 *   last spoke or decided; the note is written for its next turn, and
 *   opens none. A corrected card that fails again waits for the person,
 *   rather than the model and its cards answering each other.
 * - `turn`: the note opens the model's turn.
 */
export function cardErrorStep(
  rows: readonly CardErrorRow[],
  note: string
): 'already-reported' | 'note' | 'turn' {
  if (rows.some((row) => row.role === 'user' && row.kind === 'decision' && row.text === note)) {
    return 'already-reported';
  }
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row.role !== 'user') continue;
    if (row.kind === 'prompt') return 'turn';
    if (row.kind === 'decision') return isCardErrorNote(row.text) ? 'note' : 'turn';
  }
  return 'turn';
}
