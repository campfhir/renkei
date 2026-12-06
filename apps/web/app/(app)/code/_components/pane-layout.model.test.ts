/**
 * The code pane's tree width and tab row (pane-layout.model.ts), as a
 * person dragging and typing would describe them.
 */

import {
  CHAT_MIN_PX,
  CODE_PANE_MIN_PX,
  EDITOR_MIN_PX,
  HANDLE_PX,
  TREE_DEFAULT_PX,
  TREE_MAX_PX,
  TREE_MIN_PX,
  clampTreeWidth,
  codeRatioFor,
  paneLayoutFor,
  readTreeWidth,
  tabsOverflow,
  treeMaxFor,
  widthFromKey,
  widthFromPointer,
} from './pane-layout.model';

describe('how wide the tree may be', () => {
  it('stops at its own minimum and maximum in a roomy pane', () => {
    expect(clampTreeWidth(10, 1200)).toBe(TREE_MIN_PX);
    expect(clampTreeWidth(900, 1200)).toBe(TREE_MAX_PX);
    expect(clampTreeWidth(300, 1200)).toBe(300);
  });

  it('leaves the editor its minimum in a narrow pane', () => {
    const pane = 700;
    expect(treeMaxFor(pane)).toBe(pane - EDITOR_MIN_PX - HANDLE_PX);
    expect(clampTreeWidth(480, pane)).toBe(pane - EDITOR_MIN_PX - HANDLE_PX);
  });

  it('a pane measured to a fraction of a pixel still leaves the editor its minimum', () => {
    expect(treeMaxFor(700.7) + HANDLE_PX + EDITOR_MIN_PX).toBeLessThanOrEqual(700.7);
  });

  it('never goes below the minimum, even where the pane is too small for both', () => {
    expect(treeMaxFor(400)).toBe(TREE_MIN_PX);
    expect(clampTreeWidth(300, 400)).toBe(TREE_MIN_PX);
  });

  it('a pane not measured yet allows the fixed range', () => {
    expect(clampTreeWidth(900, null)).toBe(TREE_MAX_PX);
  });
});

describe('the saved width', () => {
  it('is the default when nothing, or something unreadable, was saved', () => {
    expect(readTreeWidth(null)).toBe(TREE_DEFAULT_PX);
    expect(readTreeWidth('')).toBe(TREE_DEFAULT_PX);
    expect(readTreeWidth('wide')).toBe(TREE_DEFAULT_PX);
  });

  it('a saved width outside the range is brought back into it', () => {
    expect(readTreeWidth('280')).toBe(280);
    expect(readTreeWidth('5000')).toBe(TREE_MAX_PX);
    expect(readTreeWidth('3')).toBe(TREE_MIN_PX);
  });
});

describe('dragging the handle', () => {
  it('sets the tree to the pointer’s distance from the pane’s left edge', () => {
    expect(widthFromPointer(500, 100, 1000)).toBe(400);
  });

  it('a drag past the editor’s minimum stops there', () => {
    expect(widthFromPointer(1100, 100, 700)).toBe(700 - EDITOR_MIN_PX - HANDLE_PX);
  });

  it('a drag back past the left edge stops at the tree’s minimum', () => {
    expect(widthFromPointer(0, 100, 1000)).toBe(TREE_MIN_PX);
  });
});

describe('keys on the handle', () => {
  it('arrows move the tree a step, Shift ten steps', () => {
    expect(widthFromKey('ArrowRight', false, 240, 1200)).toBe(256);
    expect(widthFromKey('ArrowLeft', false, 240, 1200)).toBe(224);
    expect(widthFromKey('ArrowRight', true, 240, 1200)).toBe(400);
  });

  it('Home and End go to the ends of what the pane allows', () => {
    expect(widthFromKey('Home', false, 300, 1200)).toBe(TREE_MIN_PX);
    expect(widthFromKey('End', false, 300, 1200)).toBe(TREE_MAX_PX);
    expect(widthFromKey('End', false, 300, 700)).toBe(700 - EDITOR_MIN_PX - HANDLE_PX);
  });

  it('other keys do nothing', () => {
    expect(widthFromKey('a', false, 300, 1200)).toBeNull();
  });
});

describe('the tab row', () => {
  it('has the overflow button only when the tabs no longer fit', () => {
    expect(tabsOverflow(400, 400)).toBe(false);
    expect(tabsOverflow(401, 400)).toBe(false); // a pixel of rounding is not overflow
    expect(tabsOverflow(520, 400)).toBe(true);
  });
});

describe('beside the chat, or a tab', () => {
  it('the pane’s minimum is its tree and editor at their minimums', () => {
    expect(CODE_PANE_MIN_PX).toBe(TREE_MIN_PX + HANDLE_PX + EDITOR_MIN_PX);
  });

  it('is split in a wide frame, and before the frame is measured', () => {
    expect(paneLayoutFor(1400)).toBe('split');
    expect(paneLayoutFor(null)).toBe('split');
  });

  it('is the Code tab once the frame cannot hold the pane and the chat', () => {
    expect(paneLayoutFor(1023)).toBe('tabs');
    expect(paneLayoutFor(700)).toBe('tabs');
  });

  it('the pane never shares a frame that leaves it under its minimum', () => {
    for (let width = 600; width <= 2000; width += 7) {
      if (paneLayoutFor(width) === 'split') {
        expect(codeRatioFor(0.2, width) * width).toBeGreaterThanOrEqual(CODE_PANE_MIN_PX - 0.001);
        expect(width - codeRatioFor(0.9, width) * width).toBeGreaterThanOrEqual(CHAT_MIN_PX);
      }
    }
  });

  it('a saved ratio in between is kept', () => {
    expect(codeRatioFor(0.5, 1400)).toBe(0.5);
  });
});
