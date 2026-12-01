'use client';

/**
 * The composer's paperclip where it is a button of its own (a composer
 * wide enough not to fold its tools into "+"). It attaches a file at
 * once — until this browser remembers where the project's uploads go:
 * then it opens a menu of two rows, Attach a file and the switch for
 * that destination, so the switch has a home without a control of its
 * own in the row. Open and closed are composer-tools-menu.model.ts's.
 */

import { useCallback, useReducer, useRef } from 'react';
import type { CoachAnchorProps } from '@/components/coach-marks/anchor';
import { Icon, ICONS } from '@/components/icons';
import { QUIET_BUTTON } from './composer-row';
import { initialToolsMenu, toolsMenuReducer } from './composer-tools-menu.model';
import { Switch } from './model-select';
import { menuClass, useMenu } from '@renkei/ui';

const ITEM =
  'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-gray-100 dark:hover:bg-gray-800';

export default function ComposerAttachMenu({
  disabled,
  onAttach,
  drop,
  className,
  anchor,
}: {
  disabled: boolean;
  onAttach: () => void;
  /** The switch for where uploads go, once this browser remembers an answer: on keeps them in artifacts. */
  drop: { name: string; on: boolean; onSwitch: () => void } | null;
  /** Where the composer hides the paperclip (folded into "+" when narrow). */
  className: string;
  /** The coach mark's anchor for the paperclip. */
  anchor: CoachAnchorProps;
}) {
  const [state, dispatch] = useReducer(toolsMenuReducer, initialToolsMenu);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => dispatch({ type: 'closed' }), []);
  const open = state.open && drop !== null;
  useMenu(open, ref, close);

  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => (drop ? dispatch({ type: 'toggled' }) : onAttach())}
        aria-label="Attach a file"
        title="Attach a file"
        aria-haspopup={drop ? 'menu' : undefined}
        aria-expanded={drop ? open : undefined}
        {...anchor}
        disabled={disabled}
        className={QUIET_BUTTON}
      >
        <Icon path={ICONS.paperclip} className="h-5 w-5" />
      </button>
      {open && drop ? (
        <div
          role="menu"
          aria-label="Attach a file"
          className={`${menuClass()} absolute bottom-full left-0 z-40 mb-1 w-64 p-1 text-sm`}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              close();
              onAttach();
            }}
            className={ITEM}
          >
            <Icon path={ICONS.paperclip} className="h-4 w-4 shrink-0 text-gray-500" />
            <span className="flex-1">Attach a file</span>
          </button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={drop.on}
            onClick={drop.onSwitch}
            className={ITEM}
          >
            <Icon path={ICONS.layers} className="h-4 w-4 shrink-0 text-gray-500" />
            <span className="min-w-0 flex-1">{drop.name}</span>
            <Switch on={drop.on} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
