export const TREE_DEFAULT_PX = 224;
export const TREE_MIN_PX = 160;
export const TREE_MAX_PX = 480;
/** invariant: the editor never gets narrower than this, whatever the tree is dragged to. */
export const EDITOR_MIN_PX = 320;
/** invariant: the width of the handle between the tree and the editor, code-pane.tsx's `w-1`. */
export const HANDLE_PX = 4;
/** invariant: one arrow press on the handle; Shift moves ten times as far. */
export const KEY_STEP_PX = 16;

export function treeMaxFor(paneWidth: number): number {
  return Math.max(
    TREE_MIN_PX,
    Math.min(TREE_MAX_PX, Math.floor(paneWidth) - EDITOR_MIN_PX - HANDLE_PX)
  );
}

/** invariant: a pane not measured yet (null) allows the fixed range. */
export function clampTreeWidth(width: number, paneWidth: number | null): number {
  const max = paneWidth === null ? TREE_MAX_PX : treeMaxFor(paneWidth);
  return Math.round(Math.min(max, Math.max(TREE_MIN_PX, width)));
}

export function readTreeWidth(raw: string | null): number {
  if (raw === null || raw.trim() === '') return TREE_DEFAULT_PX;
  const value = Number(raw);
  if (!Number.isFinite(value)) return TREE_DEFAULT_PX;
  return clampTreeWidth(value, null);
}

export function widthFromPointer(clientX: number, paneLeft: number, paneWidth: number): number {
  return clampTreeWidth(clientX - paneLeft, paneWidth);
}

export function widthFromKey(
  key: string,
  shift: boolean,
  width: number,
  paneWidth: number
): number | null {
  const step = shift ? KEY_STEP_PX * 10 : KEY_STEP_PX;
  switch (key) {
    case 'ArrowLeft':
      return clampTreeWidth(width - step, paneWidth);
    case 'ArrowRight':
      return clampTreeWidth(width + step, paneWidth);
    case 'Home':
      return TREE_MIN_PX;
    case 'End':
      return clampTreeWidth(TREE_MAX_PX, paneWidth);
    default:
      return null;
  }
}

export function tabsOverflow(scrollWidth: number, clientWidth: number): boolean {
  return scrollWidth > clientWidth + 1;
}

/** invariant: the code pane beside the chat is never narrower than its tree and editor together. */
export const CODE_PANE_MIN_PX = TREE_MIN_PX + HANDLE_PX + EDITOR_MIN_PX;
/** invariant: the chat column beside the code pane keeps at least this much. */
export const CHAT_MIN_PX = 400;

export const SPLIT_HANDLE_PX = 4;
/** invariant: a page frame narrower than this has the code pane as a tab, whatever else fits. */
export const SPLIT_MIN_PX = 1024;

/** invariant: a frame not measured yet is drawn as the split. */
export function paneLayoutFor(frameWidth: number | null): 'split' | 'tabs' {
  if (frameWidth === null) return 'split';
  const needed = CODE_PANE_MIN_PX + SPLIT_HANDLE_PX + CHAT_MIN_PX;
  return frameWidth < Math.max(SPLIT_MIN_PX, needed) ? 'tabs' : 'split';
}

export function codeRatioFor(ratio: number, frameWidth: number | null): number {
  if (frameWidth === null) return ratio;
  const min = CODE_PANE_MIN_PX / frameWidth;
  const max = 1 - (CHAT_MIN_PX + SPLIT_HANDLE_PX) / frameWidth;
  return Math.max(min, Math.min(ratio, max));
}
