'use client';

/**
 * The composer's Tools button: opens the dialog that says which connectors
 * the chat may use (tools-dialog.tsx, which whoever draws the composer
 * holds), with how many were chosen beside it. A narrow composer folds it
 * into "+" (composer-tools-menu.tsx). It stays on while the message box is
 * off: the tools are the chat's, not the message's.
 */

import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { Icon, ICONS } from '@/components/icons';
import { ROW_HEIGHT } from './composer-row';

export interface ComposerTools {
  /** How many connectors were chosen; null while the defaults apply. */
  count: number | null;
  onOpen: () => void;
}

export default function ComposerToolsButton({
  tools,
  className = '',
}: {
  tools: ComposerTools;
  /** Where the composer hides it (folded into "+" when narrow). */
  className?: string;
}) {
  const anchor = useCoachAnchor('chat-tools');
  return (
    <button
      type="button"
      onClick={tools.onOpen}
      aria-haspopup="dialog"
      aria-label="Tools"
      title="Which tools the assistant may use"
      {...anchor}
      className={`flex ${ROW_HEIGHT} min-w-8 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 ${className}`}
    >
      <Icon path={ICONS.tool} className="h-5 w-5" />
      {tools.count !== null ? <span className="text-xs">{tools.count}</span> : null}
    </button>
  );
}
