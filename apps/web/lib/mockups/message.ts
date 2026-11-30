/**
 * The tag every message a mockup's document posts to its frame carries —
 * shared by the document's own script (document.ts, server) and the page
 * that listens (mockup-frame.ts, browser), so it lives where both may
 * import it.
 */
export const MOCKUP_MESSAGE_SOURCE = 'renkei-mockup';

/**
 * How short and how tall a frame may be made to fit the height its
 * document reports — the card and the fullscreen viewer both hold to it
 * (mockup-card.model.ts, mockup-viewer.model.ts).
 */
export const FRAME_HEIGHT_MIN = 80;
export const FRAME_HEIGHT_MAX = 6000;

export function clampFrameHeight(height: number): number {
  return Math.max(FRAME_HEIGHT_MIN, Math.min(FRAME_HEIGHT_MAX, Math.ceil(height)));
}

/** The longest question a mockup may offer the chat. */
export const ASK_MAX_CHARS = 500;

/**
 * A question a mockup offers the chat, as it may be put in the message
 * box: one line of plain text, cut to length — or null when nothing is
 * left to offer. The mockup is code the model wrote, so what it says is
 * only ever shown to the person, who decides whether to send it.
 */
export function offeredQuestion(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const line = text
    // Control characters, line breaks and the marks that reorder text.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, ASK_MAX_CHARS)
    .trim();
  return line === '' ? null : line;
}
