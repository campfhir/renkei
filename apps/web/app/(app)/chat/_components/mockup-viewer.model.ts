import { clampFrameHeight } from '@/lib/mockups/message';
import type { MockupRequest } from '@/lib/mockups/request';
import type { FrameMessage } from './mockup-frame';

export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 3, 4];
export const ZOOM_MIN = ZOOM_STEPS[0];
export const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1];
/** invariant: screen pixels, kept around the frame on the stage. */
export const PAD = 24;

export const INITIAL_FRAME_HEIGHT = 600;
/** invariant: one pixel of wheel travel zooms by e^(-deltaY × this). */
const WHEEL_RATE = 0.0025;

export const WIDTH_PRESETS = [
  { label: 'Desktop', width: 1280 },
  { label: 'Tablet', width: 768 },
  { label: 'Phone', width: 390 },
];

export function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
}

export function stepped(zoom: number, direction: -1 | 1): number {
  if (direction > 0) return ZOOM_STEPS.find((step) => step > zoom + 0.001) ?? ZOOM_MAX;
  return [...ZOOM_STEPS].reverse().find((step) => step < zoom - 0.001) ?? ZOOM_MIN;
}

export interface ViewerState {
  designWidth: number;
  /** invariant: null follows what the document reports. */
  fixedHeight: number | null;
  viewWidth: number;
  zoom: number;
  reportedHeight: number | null;
  /**
   * invariant: the hand tool. A drag pans the stage instead of reaching the
   * mockup.
   */
  pan: boolean;
  copied: boolean;
}

export type ViewerAction =
  /** invariant: −1 a step out, 1 a step in, 0 back to 100%. */
  | { type: 'zoom-step'; direction: -1 | 0 | 1 }
  | { type: 'wheel'; deltaY: number }
  /** invariant: `stageWidth` is in screen pixels. */
  | { type: 'fit'; stageWidth: number }
  | { type: 'width'; width: number }
  | { type: 'toggle-pan' }
  | { type: 'frame-size'; height: number }
  | { type: 'copied' }
  | { type: 'copy-reset' };

export type ViewerCommand =
  | ViewerAction
  | { type: 'close' }
  /**
   * invariant: the question is handed on, and the viewer closes over the
   * message box.
   */
  | { type: 'ask'; text: string }
  /**
   * invariant: the error is handed on to the card, which tells the model; the
   * viewer stays open.
   */
  | { type: 'error'; text: string };

export function initViewer(request: Pick<MockupRequest, 'width' | 'height'>): ViewerState {
  return {
    designWidth: request.width,
    fixedHeight: request.height,
    viewWidth: request.width,
    zoom: 1,
    reportedHeight: null,
    pan: false,
    copied: false,
  };
}

export function viewerReducer(state: ViewerState, action: ViewerAction): ViewerState {
  switch (action.type) {
    case 'zoom-step':
      return {
        ...state,
        zoom: action.direction === 0 ? 1 : clampZoom(stepped(state.zoom, action.direction)),
      };
    case 'wheel':
      return { ...state, zoom: clampZoom(state.zoom * Math.exp(-action.deltaY * WHEEL_RATE)) };
    case 'fit':
      // invariant: never blown up past 100%. A design narrower than the stage
      // is shown at its size.
      return {
        ...state,
        zoom: clampZoom(Math.min(1, (action.stageWidth - PAD * 2) / state.viewWidth)),
      };
    case 'width':
      return { ...state, viewWidth: action.width };
    case 'toggle-pan':
      return { ...state, pan: !state.pan };
    case 'frame-size':
      if (state.fixedHeight !== null) return state;
      return { ...state, reportedHeight: clampFrameHeight(action.height) };
    case 'copied':
      return { ...state, copied: true };
    case 'copy-reset':
      return { ...state, copied: false };
  }
}

/**
 * why: the component holds the view's middle across an action that may move
 * the zoom.
 */
export function movesZoom(action: ViewerAction): boolean {
  return action.type === 'zoom-step' || action.type === 'wheel';
}

export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/**
 * why: + (or =), − and 0 zoom only on their own. With ctrl/⌘/alt they are the
 * browser's own page zoom and shortcuts, and left to it.
 */
export function commandForKey(press: KeyPress): ViewerCommand | null {
  if (press.key === 'Escape') return { type: 'close' };
  if (press.ctrlKey || press.metaKey || press.altKey) return null;
  if (press.key === '+' || press.key === '=') return { type: 'zoom-step', direction: 1 };
  if (press.key === '-') return { type: 'zoom-step', direction: -1 };
  if (press.key === '0') return { type: 'zoom-step', direction: 0 };
  return null;
}

/**
 * vendor: a trackpad pinch arrives as a wheel event with ctrl held. A wheel
 * without ctrl/⌘ scrolls.
 */
export function wheelZooms(event: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return event.ctrlKey || event.metaKey;
}

/**
 * why: document.ts forwards what the framed document would otherwise swallow
 * while it has the keyboard or the pointer.
 */
export function commandForFrameMessage(message: FrameMessage): ViewerCommand {
  switch (message.type) {
    case 'size':
      return { type: 'frame-size', height: message.height };
    case 'zoom':
      return { type: 'wheel', deltaY: message.deltaY };
    case 'zoom-step':
      return { type: 'zoom-step', direction: message.direction };
    case 'escape':
      return { type: 'close' };
    case 'ask':
      return { type: 'ask', text: message.text };
    case 'error':
      return { type: 'error', text: message.text };
  }
}

export function zoomLabel(state: ViewerState): string {
  return `${Math.round(state.zoom * 100)}%`;
}

export function frameHeight(state: ViewerState): number {
  return state.fixedHeight ?? state.reportedHeight ?? INITIAL_FRAME_HEIGHT;
}

/**
 * why: the box around the frame is its scaled size plus the padding, so the
 * stage scrolls over exactly what is drawn.
 */
export function stageLayout(state: ViewerState): {
  frameWidth: number;
  frameHeight: number;
  boxWidth: number;
  boxHeight: number;
} {
  const height = frameHeight(state);
  return {
    frameWidth: state.viewWidth,
    frameHeight: height,
    boxWidth: state.viewWidth * state.zoom + PAD * 2,
    boxHeight: height * state.zoom + PAD * 2,
  };
}

export interface WidthButton {
  label: string;
  width: number;
  /** invariant: the button's accessible name. */
  name: string;
  pressed: boolean;
}

export function widthButtons(state: ViewerState): WidthButton[] {
  const all = [{ label: 'As designed', width: state.designWidth }, ...WIDTH_PRESETS];
  return all
    .filter(
      (preset, index) =>
        index === 0 || all.findIndex((other) => other.width === preset.width) === index
    )
    .map((preset) => ({
      ...preset,
      name: `${preset.label}, ${preset.width}px wide`,
      pressed: state.viewWidth === preset.width,
    }));
}

export function copyText(request: Pick<MockupRequest, 'source' | 'css'>): string {
  return request.css ? `${request.source}\n\n/* css */\n${request.css}` : request.source;
}
