'use client';

/**
 * The composer's tools as one "+" button, for a phone: the row also
 * carries the settings chip, Stop and Send, so attaching a file, prompt
 * libraries, the speaker and the switch for where uploads go fold into a
 * single menu of two levels — the first names them (Attach a file, Prompt
 * libraries, Voice), the second is the voice panel itself, with a way
 * back. Attach and Prompt libraries act at once; the switch flips and
 * leaves the menu open to show it; only Voice has more to show. The microphone and Ask an agent
 * stay in the row beside it. Those rules are composer-tools-menu.model.ts,
 * tested beside it.
 *
 * The composer draws this in a narrow composer only (its separate buttons
 * come back above 30rem), and only when there is more than the prompt
 * picker to fold in.
 */

import { useCallback, useReducer, useRef, type ReactNode } from 'react';
import { Icon, ICONS } from '@/components/icons';
import { QUIET_BUTTON } from './composer-row';
import { Switch } from './model-select';
import {
  initialToolsMenu,
  menuItems,
  shownLevel,
  TOOLS_LABEL,
  toolsMenuReducer,
} from './composer-tools-menu.model';
import { menuClass, useMenu } from '@renkei/ui';

export default function ComposerToolsMenu({
  disabled,
  canAttach,
  onAttach,
  onPrompts,
  drop,
  voicePanel,
  onVoiceOpen,
}: {
  disabled: boolean;
  canAttach: boolean;
  onAttach: () => void;
  onPrompts: () => void;
  /** The switch for where uploads go, once this browser remembers an answer: on keeps them in artifacts. */
  drop?: { name: string; on: boolean; onSwitch: () => void } | null;
  /** The voice panel, as the menu's second level; absent when the org has no speaker menu. */
  voicePanel?: (level: { onBack: () => void; onClose: () => void }) => ReactNode;
  /** The click that opens the voice level, to unlock playback. */
  onVoiceOpen?: () => void;
}) {
  const [state, dispatch] = useReducer(toolsMenuReducer, initialToolsMenu);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => dispatch({ type: 'closed' }), []);
  useMenu(state.open, ref, close);
  const level = shownLevel(state, Boolean(voicePanel));
  const items = menuItems({
    canAttach,
    hasVoice: Boolean(voicePanel),
    remembersDrop: Boolean(drop),
  });

  const item =
    'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-gray-100 dark:hover:bg-gray-800';

  return (
    <div ref={ref} className="relative @min-[30rem]:hidden">
      <button
        type="button"
        onClick={() => dispatch({ type: 'toggled' })}
        aria-haspopup="menu"
        aria-expanded={state.open}
        aria-label={TOOLS_LABEL}
        title={TOOLS_LABEL}
        disabled={disabled}
        className={`${QUIET_BUTTON} disabled:opacity-40`}
      >
        <Icon path={ICONS.plus} className="h-5 w-5" />
      </button>
      {level === 'tools' ? (
        <div
          role="menu"
          aria-label={TOOLS_LABEL}
          className={`${menuClass()} absolute bottom-full left-0 z-40 mb-1 w-64 p-1 text-sm`}
        >
          {drop && items.includes('drop') ? (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={drop.on}
              onClick={drop.onSwitch}
              className={item}
            >
              <Icon path={ICONS.layers} className="h-4 w-4 shrink-0 text-gray-500" />
              <span className="min-w-0 flex-1">{drop.name}</span>
              <Switch on={drop.on} />
            </button>
          ) : null}
          {items.includes('attach') ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                onAttach();
              }}
              className={item}
            >
              <Icon path={ICONS.paperclip} className="h-4 w-4 shrink-0 text-gray-500" />
              <span className="flex-1">Attach a file</span>
            </button>
          ) : null}
          {items.includes('prompts') ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                onPrompts();
              }}
              className={item}
            >
              <Icon path={ICONS.sparkle} className="h-4 w-4 shrink-0 text-gray-500" />
              <span className="flex-1">Prompt libraries</span>
            </button>
          ) : null}
          {items.includes('voice') ? (
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              onClick={() => {
                onVoiceOpen?.();
                dispatch({ type: 'voiceOpened' });
              }}
              className={item}
            >
              <Icon path={ICONS.speaker} className="h-4 w-4 shrink-0 text-gray-500" />
              <span className="flex-1">Voice</span>
              <Icon path={ICONS.chevron} className="h-4 w-4 shrink-0 text-gray-400" />
            </button>
          ) : null}
        </div>
      ) : null}
      {level === 'voice' && voicePanel
        ? voicePanel({ onBack: () => dispatch({ type: 'backToTools' }), onClose: close })
        : null}
    </div>
  );
}
