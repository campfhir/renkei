/**
 * The code pane's layout beside the chat (code-pane.tsx): how wide the
 * file tree is, where it may be dragged to, and whether the open files'
 * tabs still fit their row.
 *
 * The component measures and listens (the pane's width, a drag, the tab
 * row's scroll width) and keeps the saved width; what the numbers mean is
 * here, and tested in pane-layout.model.test.ts.
 */

export const TREE_DEFAULT_PX = 224;
export const TREE_MIN_PX = 160;
export const TREE_MAX_PX = 480;
/** The editor never gets narrower than this, whatever the tree is dragged to. */
export const EDITOR_MIN_PX = 320;
/** The handle between the tree and the editor (code-pane.tsx's `w-1`). */
export const HANDLE_PX = 4;
/** One arrow press on the handle; Shift moves ten times as far. */
export const KEY_STEP_PX = 16;

/** The widest the tree may be in a pane this wide: the editor keeps its minimum. */
export function treeMaxFor(paneWidth: number): number {
  return Math.max(
    TREE_MIN_PX,
    Math.min(TREE_MAX_PX, Math.floor(paneWidth) - EDITOR_MIN_PX - HANDLE_PX)
  );
}

/** A width brought inside what the pane allows (a pane not measured yet allows the fixed range). */
export function clampTreeWidth(width: number, paneWidth: number | null): number {
  const max = paneWidth === null ? TREE_MAX_PX : treeMaxFor(paneWidth);
  return Math.round(Math.min(max, Math.max(TREE_MIN_PX, width)));
}

/** The width kept in storage, or the default when it holds anything else. */
export function readTreeWidth(raw: string | null): number {
  if (raw === null || raw.trim() === '') return TREE_DEFAULT_PX;
  const value = Number(raw);
  if (!Number.isFinite(value)) return TREE_DEFAULT_PX;
  return clampTreeWidth(value, null);
}

/** Where a drag has put the tree: the pointer's distance from the pane's left edge. */
export function widthFromPointer(clientX: number, paneLeft: number, paneWidth: number): number {
  return clampTreeWidth(clientX - paneLeft, paneWidth);
}

/** The width after a key on the handle, or null for a key that does nothing there. */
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

/** The tab row has more tabs than it can show: the overflow button appears. */
export function tabsOverflow(scrollWidth: number, clientWidth: number): boolean {
  return scrollWidth > clientWidth + 1;
}

/** The code pane beside the chat is never narrower than its tree and editor together. */
export const CODE_PANE_MIN_PX = TREE_MIN_PX + HANDLE_PX + EDITOR_MIN_PX;
/** The chat column beside the code pane keeps at least this much. */
export const CHAT_MIN_PX = 400;
/** The divider between the code pane and the chat. */
export const SPLIT_HANDLE_PX = 4;
/** A page frame narrower than this has the code pane as a tab, whatever else fits. */
export const SPLIT_MIN_PX = 1024;

/**
 * Beside the chat, or a Code tab next to it: beside only where the frame
 * holds the pane's minimum (tree and editor) and the chat's minimum. A
 * frame not measured yet is drawn as the split.
 */
export function paneLayoutFor(frameWidth: number | null): 'split' | 'tabs' {
  if (frameWidth === null) return 'split';
  const needed = CODE_PANE_MIN_PX + SPLIT_HANDLE_PX + CHAT_MIN_PX;
  return frameWidth < Math.max(SPLIT_MIN_PX, needed) ? 'tabs' : 'split';
}

/**
 * The code pane's share of the frame: the saved ratio, held between what
 * leaves the pane its minimum and what leaves the chat its minimum.
 */
export function codeRatioFor(ratio: number, frameWidth: number | null): number {
  if (frameWidth === null) return ratio;
  const min = CODE_PANE_MIN_PX / frameWidth;
  const max = 1 - (CHAT_MIN_PX + SPLIT_HANDLE_PX) / frameWidth;
  return Math.max(min, Math.min(ratio, max));
}
