'use client';

/**
 * The two presses beside an item on the briefing: done, and follow up.
 * Follow up opens the actions the briefing suggested for the item; the one
 * chosen goes into the chat box, for the person to finish and send, and
 * "Something else" puts just the item there. With nothing suggested the
 * press goes straight to the box.
 *
 * What a press does to the page is home.model.ts's.
 */

import React, { useCallback, useRef, useState } from 'react';
import { IconButton, MenuItem, buttonClass, menuClass, useMenu } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import type { HomeDone, HomeItem, ItemWords } from './home.model';

/** A button on the lead's own dark card. */
const ON_LEAD =
  'inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/30 px-4 text-sm font-semibold text-white hover:bg-white/10 disabled:opacity-50';

export default function ItemActions({
  item,
  done,
  prominent = false,
  onDone,
  onPutBack,
  onFollowUp,
}: {
  item: Pick<HomeItem, 'title' | 'detail' | 'actions'>;
  /** How it was marked done; null while it is open. */
  done: HomeDone | null;
  /** On the lead: buttons with words, on its dark card. */
  prominent?: boolean;
  onDone: (item: ItemWords) => void;
  onPutBack: (done: HomeDone) => void;
  onFollowUp: (title: string, ask: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useMenu(open, root, close);

  if (done) {
    return (
      <button
        type="button"
        disabled={done.id === null}
        aria-label={`Undo done: “${item.title}”`}
        onClick={() => onPutBack(done)}
        className={prominent ? ON_LEAD : buttonClass('quiet', 'sm')}
      >
        Undo
      </button>
    );
  }

  const choose = (ask: string | null) => {
    close();
    onFollowUp(item.title, ask);
  };
  const followUp = {
    'aria-haspopup': item.actions.length > 0 ? ('menu' as const) : undefined,
    'aria-expanded': item.actions.length > 0 ? open : undefined,
    onClick: () => (item.actions.length > 0 ? setOpen(!open) : choose(null)),
  };
  const doneLabel = `Mark “${item.title}” done`;
  const followUpLabel = `Follow up on “${item.title}”`;

  return (
    <div className={`flex shrink-0 items-center ${prominent ? 'gap-2' : 'gap-0.5'}`}>
      <div ref={root} className="relative">
        {prominent ? (
          <button type="button" aria-label={followUpLabel} className={ON_LEAD} {...followUp}>
            <Icon path={ICONS.sparkles} className="h-4 w-4" />
            Follow up
          </button>
        ) : (
          <IconButton label={followUpLabel} {...followUp}>
            <Icon path={ICONS.sparkles} className="h-4 w-4" />
          </IconButton>
        )}
        {open ? (
          <div
            role="menu"
            aria-label={followUpLabel}
            className={`${menuClass()} absolute top-full z-20 mt-1 w-72 max-w-[calc(100vw-5rem)] p-1 text-gray-900 dark:text-gray-100 ${
              prominent ? 'left-0' : 'right-0'
            }`}
          >
            {item.actions.map((action) => (
              <MenuItem key={action} onClick={() => choose(action)} className="text-left text-sm">
                {/* Clipped here only: the chat box gets every word. */}
                <span className="line-clamp-3">{action}</span>
              </MenuItem>
            ))}
            <MenuItem
              onClick={() => choose(null)}
              className="text-left text-sm text-gray-600 dark:text-gray-400"
            >
              Something else…
            </MenuItem>
          </div>
        ) : null}
      </div>
      {prominent ? (
        <button
          type="button"
          aria-label={doneLabel}
          className={ON_LEAD}
          onClick={() => onDone(item)}
        >
          <Icon path={ICONS.check} className="h-4 w-4" />
          Done
        </button>
      ) : (
        <IconButton label={doneLabel} onClick={() => onDone(item)}>
          <Icon path={ICONS.check} className="h-4 w-4" />
        </IconButton>
      )}
    </div>
  );
}
