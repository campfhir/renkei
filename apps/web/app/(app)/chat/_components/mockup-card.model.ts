/**
 * The inline mockup card's state (mockup-card.tsx): how wide the card is,
 * the height its document reported, and whether the fullscreen viewer is
 * open — and which errors its code threw, to tell the model.
 *
 * Two kinds of card. A design to look at is a picture: scaled down to the
 * card, cropped to its top when tall, and opened full screen to be used.
 * A live one (a chart, a small tool: `interactive`) is used where it
 * sits: laid out at the card's width, full size, shown whole.
 *
 * The component measures the card and listens to the frame; what it
 * decides from that — how far the design is scaled down to fit, how tall
 * the preview may be before it is cropped to its top, where a narrow
 * design sits — is here, and tested in mockup-card.model.test.ts.
 */

import { CARD_ERRORS_PER_CARD } from '@/lib/chat/card-errors';
import { clampFrameHeight } from '@/lib/mockups/message';
import type { MockupRequest } from '@/lib/mockups/request';

/** How tall the preview may be before it is cropped to its top; the viewer shows the rest. */
export const INLINE_MAX_HEIGHT = 440;
/** The frame's height until the document reports its own. */
export const INITIAL_CARD_FRAME_HEIGHT = 400;

export interface CardState {
  designWidth: number;
  fixedHeight: number | null;
  /** A live card: drawn at the card's own width and used where it sits. */
  interactive: boolean;
  /** The card's inner width in CSS pixels; 0 until measured. */
  boxWidth: number;
  reportedHeight: number | null;
  open: boolean;
  /**
   * The different errors the mockup's code threw, in the card or the
   * viewer, oldest first and no more than a few: each is told to the
   * model once (mockup-card.tsx), so it can show the mockup corrected.
   */
  errors: string[];
}

export type CardAction =
  | { type: 'measured'; width: number }
  | { type: 'frame-size'; height: number }
  /** The mockup's code threw, in the card's frame or the viewer's. */
  | { type: 'frame-error'; text: string }
  | { type: 'open' }
  | { type: 'close' };

export function initCard(
  request: Pick<MockupRequest, 'width' | 'height' | 'interactive'>
): CardState {
  return {
    designWidth: request.width,
    fixedHeight: request.height,
    interactive: request.interactive,
    boxWidth: 0,
    reportedHeight: null,
    open: false,
    errors: [],
  };
}

export function cardReducer(state: CardState, action: CardAction): CardState {
  switch (action.type) {
    case 'measured':
      return state.boxWidth === action.width ? state : { ...state, boxWidth: action.width };
    case 'frame-size':
      if (state.fixedHeight !== null) return state;
      return { ...state, reportedHeight: clampFrameHeight(action.height) };
    case 'frame-error':
      // The card and the viewer frame the same document, and a mockup that
      // throws on every click throws the same thing each time.
      if (state.errors.includes(action.text) || state.errors.length >= CARD_ERRORS_PER_CARD) {
        return state;
      }
      return { ...state, errors: [...state.errors, action.text] };
    case 'open':
      return { ...state, open: true };
    case 'close':
      return { ...state, open: false };
  }
}

export interface CardLayout {
  /** The scale the design is drawn at: down to the card's width, never up. */
  scale: number;
  /** The width the frame's document is laid out at. */
  frameWidth: number;
  /** The frame's own (unscaled) height. */
  frameHeight: number;
  /** How tall the preview is on screen. */
  shownHeight: number;
  /** Whether the design runs past the preview, which then shows its top with a fade. */
  cropped: boolean;
  /** The frame's left edge: a design narrower than the card sits in its middle. */
  left: number;
}

export function cardLayout(state: CardState): CardLayout {
  const frameHeight = state.fixedHeight ?? state.reportedHeight ?? INITIAL_CARD_FRAME_HEIGHT;
  if (state.interactive) {
    // A live card is not a picture of a design: its document is laid out
    // at the card's own width, at full size, and shown whole — a crop
    // would hide controls the person came to press.
    return {
      scale: 1,
      frameWidth: state.boxWidth > 0 ? state.boxWidth : state.designWidth,
      frameHeight,
      shownHeight: frameHeight,
      cropped: false,
      left: 0,
    };
  }
  const scale = state.boxWidth > 0 ? Math.min(1, state.boxWidth / state.designWidth) : 1;
  const fullHeight = frameHeight * scale;
  return {
    scale,
    frameWidth: state.designWidth,
    frameHeight,
    shownHeight: Math.min(fullHeight, INLINE_MAX_HEIGHT),
    // A pixel of slack, so rounding never crops a design that fits.
    cropped: fullHeight > INLINE_MAX_HEIGHT + 1,
    left: Math.max(0, (state.boxWidth - state.designWidth * scale) / 2),
  };
}
