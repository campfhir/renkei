'use client';

/**
 * The house modal, extracted: the same overlay/panel recipe the section
 * sheets and dialogs across the app hand-roll (collapsible-section.tsx is
 * the canonical copy). Clicking the backdrop or pressing Escape closes;
 * clicks inside the panel stay inside. No footer API on purpose — callers
 * render their own buttons, because every dialog's actions differ.
 *
 * Portalled to <body>. A dialog is opened from wherever its trigger lives —
 * a chat row inside the nav, a tool card deep in a thread — and rendered in
 * place its `position: fixed` overlay is at the mercy of every ancestor:
 * the desktop nav column is `sticky`, which is a stacking context of its
 * own, so the page's positioned content painted over the dialog and took
 * its clicks; the phone drawer is a fixed, scrolling box that iOS Safari
 * treats as the containing block of fixed descendants, so the dialog was
 * clipped to the drawer's width. At <body> the overlay answers only to the
 * viewport, and z-50 sits above the nav in the documented z-budget (see
 * toast-stack.tsx). React events still bubble through the owner tree, so
 * callers' handlers see clicks exactly as before. Theme is `data-theme`
 * on <html>, so the panel keeps its dark styling outside the shell.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, ICONS } from './icons';
import { dialogClass, iconButtonClass } from '@renkei/ui';

const WIDTH = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-2xl', wide: 'max-w-6xl' };

export default function Modal({
  title,
  subtitle,
  label,
  onClose,
  children,
  size = 'md',
  dismissible = true,
  flush = false,
}: {
  title: string;
  /** A line under the title: what the thing is called underneath, where it came from. */
  subtitle?: ReactNode;
  /** What a screen reader calls the dialog, when that is not its title. */
  label?: string;
  onClose: () => void;
  children: ReactNode;
  /**
   * 'sm' for a yes-or-no; 'lg' for a form with a list in it; 'wide' for
   * content that needs the room — a diff side by side.
   */
  size?: 'sm' | 'md' | 'lg' | 'wide';
  /**
   * False for a dialog the person must answer (an encryption key shown
   * once): no close button, and the backdrop and Escape do nothing.
   */
  dismissible?: boolean;
  /**
   * No padding around the content: it runs to the panel's edges under the
   * title, for content that brings its own (a composer).
   */
  flush?: boolean;
}) {
  // There is no document on the server; the portal target exists only once
  // this has mounted. A dialog is opened by a click, so nobody sees the
  // one-frame delay, and rendering nothing first keeps hydration honest.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const overlay = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !dismissible) return;
      // Over another dialog (a picker opened from this one) Escape is that
      // one's: the newest is last in the document.
      const open = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (open.length > 0 && open[open.length - 1] !== overlay.current) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, dismissible]);

  if (!mounted) return null;

  return createPortal(
    <div
      ref={overlay}
      role="dialog"
      aria-modal="true"
      aria-label={label ?? title}
      onClick={dismissible ? onClose : undefined}
      className="fixed inset-0 z-50 overflow-y-auto bg-black/40"
    >
      {/* Centred at every width, a phone's included; a panel taller than
          the screen grows this box past it, and the overlay scrolls, so
          its top is never cut off the way a centred flex child's is. */}
      <div className="flex min-h-full items-center justify-center p-4">
        <div
          onClick={(event) => event.stopPropagation()}
          className={`w-full ${WIDTH[size]} ${dialogClass()} ${flush ? 'overflow-hidden' : 'p-5'}`}
        >
          <div className={`flex items-start justify-between gap-3 ${flush ? 'px-5 py-3' : 'mb-3'}`}>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">{title}</h2>
              {subtitle ? (
                <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{subtitle}</p>
              ) : null}
            </div>
            {dismissible ? (
              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className={iconButtonClass()}
              >
                <Icon path={ICONS.close} />
              </button>
            ) : null}
          </div>
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}
