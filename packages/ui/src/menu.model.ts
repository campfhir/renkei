/**
 * What a key does in an open menu — the behaviour every menu shares, with
 * no React and no document: which item takes the focus next, and when the
 * menu closes. `useMenu` (use-menu.ts) applies the answer.
 *
 * `active` is the focused item's place among the menu's items, or -1 when
 * the focus is elsewhere (on the button that opened it).
 */

export type MenuKeyAnswer =
  /** Move the focus to this item. */
  | { type: 'focus'; index: number }
  /** Close; `returnFocus` puts the focus back on the button that opened it. */
  | { type: 'close'; returnFocus: boolean }
  | null;

export function menuKey(key: string, active: number, count: number): MenuKeyAnswer {
  // Escape hands the focus back; Tab moves on, and takes the focus with it.
  if (key === 'Escape') return { type: 'close', returnFocus: true };
  if (key === 'Tab') return { type: 'close', returnFocus: false };
  if (count === 0) return null;
  switch (key) {
    case 'ArrowDown':
      return { type: 'focus', index: active < 0 ? 0 : (active + 1) % count };
    case 'ArrowUp':
      return { type: 'focus', index: active <= 0 ? count - 1 : active - 1 };
    case 'Home':
      return { type: 'focus', index: 0 };
    case 'End':
      return { type: 'focus', index: count - 1 };
    default:
      return null;
  }
}
