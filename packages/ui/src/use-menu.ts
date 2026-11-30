'use client';

/**
 * A menu's behaviour, for a menu a component draws itself: while it is
 * open, a press outside closes it; Escape closes it and gives the focus
 * back to the button that opened it; Tab closes it; and the arrow keys,
 * Home and End walk its items (menu.model.ts says which).
 *
 * `root` holds both the button and the menu, so a press on the button is
 * the menu's own business. Items are whatever inside it has a `menuitem`
 * role (`menuitemcheckbox` and `menuitemradio` too) and is not disabled;
 * the button is the element with `aria-haspopup`.
 *
 * Escape stops at the menu: a dialog the menu sits in stays open.
 */

import { useEffect, type RefObject } from 'react';
import { menuKey } from './menu.model';

function isField(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

const ITEMS = '[role^="menuitem"]:not([disabled]):not([aria-disabled="true"])';

export function useMenu(
  open: boolean,
  root: RefObject<HTMLElement | null>,
  onClose: () => void
): void {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const box = root.current;
      if (!box) return;
      const inside = event.target instanceof Node && box.contains(event.target);
      // The arrows are the menu's only while the focus is in it; Escape is
      // its wherever the focus is.
      if (!inside && event.key !== 'Escape') return;
      // Home and End move the caret in a field the menu holds (a search box).
      if ((event.key === 'Home' || event.key === 'End') && isField(event.target)) return;
      const items = Array.from(box.querySelectorAll<HTMLElement>(ITEMS));
      const active = items.findIndex((item) => item === document.activeElement);
      const answer = menuKey(event.key, active, items.length);
      if (!answer) return;
      if (answer.type === 'focus') {
        event.preventDefault();
        items[answer.index]?.focus();
        return;
      }
      if (event.key === 'Escape') event.stopPropagation();
      onClose();
      if (answer.returnFocus) box.querySelector<HTMLElement>('[aria-haspopup]')?.focus();
    };
    const onDown = (event: MouseEvent) => {
      if (root.current && event.target instanceof Node && !root.current.contains(event.target)) {
        onClose();
      }
    };
    // Capture: before a dialog's own Escape handler on the window.
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, root, onClose]);
}
