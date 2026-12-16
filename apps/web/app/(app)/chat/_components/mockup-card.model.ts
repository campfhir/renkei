/**
 * invariant: two kinds of card. A design to look at is a picture: scaled down
 * to the card, cropped to its top when tall, and opened full screen to be
 * used. A live one (a chart, a small tool: `interactive`) is used where it
 * sits: laid out at the card's width, full size, shown whole.
 */

import { CARD_ERRORS_PER_CARD } from '@/lib/chat/card-errors';
import { clampFrameHeight } from '@/lib/mockups/message';
import type { MockupRequest } from '@/lib/mockups/request';

/**
 * invariant: CSS pixels. A taller preview is cropped to its top; the viewer
 * shows the rest.
 */
export const INLINE_MAX_HEIGHT = 440;

export const INITIAL_CARD_FRAME_HEIGHT = 400;

export interface CardState {
  designWidth: number;
  fixedHeight: number | null;

  interactive: boolean;
  /** invariant: CSS pixels; 0 until measured. */
  boxWidth: number;
  reportedHeight: number | null;
  open: boolean;
  /**
   * invariant: the different errors the mockup's code threw, in the card or
   * the viewer, oldest first and no more than a few.
   *
   * why: each is told to the model once (mockup-card.tsx), so it can show the
   * mockup corrected.
   */
  errors: string[];
}

export type CardAction =
  | { type: 'measured'; width: number }
  | { type: 'frame-size'; height: number }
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
      // why: the card and the viewer frame the same document, and a mockup
      // that throws on every click throws the same thing each time.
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
  /** invariant: down to the card's width, never up. */
  scale: number;

  frameWidth: number;
  /** invariant: unscaled. */
  frameHeight: number;
  /** invariant: on screen, after scaling. */
  shownHeight: number;

  cropped: boolean;

  left: number;
}

export function cardLayout(state: CardState): CardLayout {
  const frameHeight = state.fixedHeight ?? state.reportedHeight ?? INITIAL_CARD_FRAME_HEIGHT;
  if (state.interactive) {
    // why: a live card is not a picture of a design. A crop would hide
    // controls the person came to press.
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
    // why: a pixel of slack, so rounding never crops a design that fits.
    cropped: fullHeight > INLINE_MAX_HEIGHT + 1,
    left: Math.max(0, (state.boxWidth - state.designWidth * scale) / 2),
  };
}
