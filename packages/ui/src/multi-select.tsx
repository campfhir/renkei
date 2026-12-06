'use client';

/**
 * A box to narrow by several of a handful of options: what is chosen sits
 * in it as pills, each taken out by a press; the list under it ticks
 * options on and off, and typing narrows the list. Nothing chosen means
 * everything, which the placeholder says ("All sources").
 *
 * The list stays open while options are ticked; Done, Escape or a press
 * outside closes it. What a key and a tick do is multi-select.model.ts.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { chipClass } from './badge';
import { Button } from './button';
import { cx } from './cx';
import { fieldClass } from './field';
import {
  chosenOptions,
  matchingOptions,
  multiSelectKey,
  toggledChoice,
  type MultiSelectOption,
} from './multi-select.model';
import { menuClass, menuItemClass } from './surface';

export interface MultiSelectProps {
  /** What the box narrows, for a screen reader: "Sources". */
  label: string;
  options: readonly MultiSelectOption[];
  /** The chosen option ids, in the order they were chosen. */
  chosen: readonly string[];
  onChange: (chosen: string[]) => void;
  /** The box's words while nothing is chosen: "All sources". */
  placeholder: string;
  /** And once something is: "Add a source". */
  addHint: string;
  className?: string;
}

export function MultiSelect({
  label,
  options,
  chosen,
  onChange,
  placeholder,
  addHint,
  className,
}: MultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const matching = matchingOptions(options, typed);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (root.current && event.target instanceof Node && !root.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  function onKey(event: React.KeyboardEvent<HTMLInputElement>) {
    const answer = multiSelectKey(event.key, typed, chosen, matching);
    if (!answer) return;
    // Enter must not send the form the box sits in; Escape stops at the
    // list, so a dialog around it stays open.
    event.preventDefault();
    if (answer.type === 'close') {
      if (open) event.stopPropagation();
      setOpen(false);
    } else if (answer.type === 'toggle') {
      onChange(toggledChoice(chosen, answer.id));
      setTyped('');
    } else {
      onChange(chosen.filter((id) => id !== answer.id));
    }
  }

  return (
    <div ref={root} className={cx('relative', className)}>
      <div className={cx(fieldClass('md'), 'flex flex-wrap items-center gap-1.5')}>
        {chosenOptions(options, chosen).map((option) => (
          <button
            key={option.id}
            type="button"
            className={chipClass()}
            aria-label={`Remove ${option.label}`}
            onClick={() => onChange(chosen.filter((id) => id !== option.id))}
          >
            {option.label} <span aria-hidden="true">✕</span>
          </button>
        ))}
        <input
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          value={typed}
          placeholder={chosen.length > 0 ? addHint : placeholder}
          className="min-w-[6rem] flex-1 bg-transparent text-sm outline-none"
          onChange={(event) => {
            setTyped(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={onKey}
        />
      </div>
      {open && (
        <div id={listId} className={cx(menuClass(), 'absolute left-0 right-0 z-40 mt-1 p-1')}>
          {matching.map((option) => (
            <label
              key={option.id}
              className={cx('flex cursor-pointer items-center gap-2 text-sm', menuItemClass())}
            >
              <input
                type="checkbox"
                checked={chosen.includes(option.id)}
                onChange={() => onChange(toggledChoice(chosen, option.id))}
              />
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.note && (
                <span className="text-xs text-gray-500 dark:text-gray-400">{option.note}</span>
              )}
            </label>
          ))}
          {matching.length === 0 && (
            <p className="px-2 py-1.5 text-sm text-gray-500 dark:text-gray-400">Nothing matches.</p>
          )}
          <div className="mt-1 flex justify-between border-t border-gray-200 pt-1 dark:border-gray-700">
            <Button
              variant="quiet"
              size="sm"
              disabled={chosen.length === 0}
              onClick={() => onChange([])}
            >
              Clear
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
