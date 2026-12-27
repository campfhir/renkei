'use client';

/**
 * A box to choose one of many: it shows the choice, a press or an arrow
 * opens the list, and typing narrows it by label or note. What a key and
 * a typed word do is combobox.model.ts.
 *
 * `none` names the row that chooses nobody ("Everyone", "No owner yet")
 * and is what the box shows then. For a box that adds to a list, hold
 * `value` at '' and leave the added ones out of `options`.
 */

import { useEffect, useId, useReducer, useRef, type ReactNode } from 'react';
import {
  closedCombobox,
  comboboxKey,
  comboboxReducer,
  comboboxRows,
  type ComboboxOption,
} from './combobox.model';
import { cx } from './cx';
import { fieldClass, type FieldSize } from './field';
import { menuClass } from './surface';

export interface ComboboxProps<Option extends ComboboxOption> {
  /** For a `Field`'s label to point at. */
  id?: string;
  /** What is chosen here, for a screen reader, where no label points at the box. */
  label?: string;
  options: readonly Option[];
  /** The chosen option's id, or ''. */
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  /** The words for choosing nothing; without them a choice is changed, not taken back. */
  none?: string;
  /** What stands before a row's words: a face, an icon. */
  leading?: (option: Option) => ReactNode;
  uiSize?: FieldSize;
  disabled?: boolean;
  /** A form around it is not sent while nothing is chosen. */
  required?: boolean;
  autoFocus?: boolean;
  className?: string;
}

export function Combobox<Option extends ComboboxOption>({
  id,
  label,
  options,
  value,
  onChange,
  placeholder,
  none,
  leading,
  uiSize = 'md',
  disabled,
  required,
  autoFocus,
  className,
}: ComboboxProps<Option>) {
  const [state, dispatch] = useReducer(comboboxReducer, closedCombobox);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const chosen = options.find((option) => option.id === value);
  const shown = chosen?.label ?? none ?? '';
  // Choosing nobody comes first, but never ahead of what a search finds:
  // the first match is what Enter takes.
  const nobody = none === undefined ? [] : [{ id: '', label: none }];
  const { rows, more } = comboboxRows<ComboboxOption>(
    state.query.trim() ? [...options, ...nobody] : [...nobody, ...options],
    state.query
  );

  useEffect(() => {
    if (!state.open || state.active < 0) return;
    list.current?.children[state.active]?.scrollIntoView({ block: 'nearest' });
  }, [state.open, state.active]);

  const open = () =>
    dispatch({ type: 'opened', active: rows.findIndex((row) => row.id === value) });

  const pick = (row: ComboboxOption | undefined) => {
    dispatch({ type: 'closed' });
    if (row && row.id !== value) onChange(row.id);
  };

  function onKey(event: React.KeyboardEvent<HTMLInputElement>) {
    // Enter while an input method is composing ends the word, not the search.
    if (event.nativeEvent.isComposing) return;
    const answer = comboboxKey(event.key, state, rows.length);
    if (!answer) return;
    if (answer.type === 'close' && !answer.keep) {
      dispatch({ type: 'closed' });
      return;
    }
    event.preventDefault();
    if (answer.type === 'open') open();
    else if (answer.type === 'move') dispatch({ type: 'moved', active: answer.active });
    else if (answer.type === 'pick') pick(rows[state.active]);
    else if (answer.type === 'close') {
      // A dialog around the box stays open.
      event.stopPropagation();
      dispatch({ type: 'closed' });
    }
  }

  return (
    <div className={cx('relative', className)}>
      <input
        id={id}
        role="combobox"
        aria-label={label}
        aria-expanded={state.open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          state.open && state.active >= 0 && state.active < rows.length
            ? `${listId}-${state.active}`
            : undefined
        }
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        disabled={disabled}
        required={required}
        value={state.open ? state.query : shown}
        title={state.open ? undefined : chosen?.note}
        placeholder={state.open && shown ? shown : placeholder}
        className={cx(fieldClass(uiSize), 'truncate pr-8 disabled:opacity-50')}
        onChange={(event) => dispatch({ type: 'typed', text: event.target.value, shown })}
        onFocus={(event) => event.target.select()}
        onClick={open}
        onBlur={() => dispatch({ type: 'closed' })}
        onKeyDown={onKey}
      />
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500 dark:text-gray-400"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
      {state.open ? (
        <div
          className={cx(
            menuClass(),
            'absolute left-0 right-0 z-40 mt-1 max-h-64 overflow-y-auto p-1'
          )}
          // The focus stays in the box, whatever in the list is pressed.
          onMouseDown={(event) => event.preventDefault()}
        >
          <ul ref={list} id={listId} role="listbox" aria-label={label ?? placeholder}>
            {rows.map((row, index) => {
              const option = options.find((each) => each.id === row.id);
              return (
                <li
                  key={row.id}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={row.id === value}
                  onMouseMove={() => {
                    if (index !== state.active) dispatch({ type: 'moved', active: index });
                  }}
                  onClick={(event) => {
                    // Inside a <label>, a press would go on to its control.
                    event.preventDefault();
                    pick(row);
                  }}
                  className={cx(
                    'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm',
                    index === state.active && 'bg-gray-100 dark:bg-gray-800'
                  )}
                >
                  {option ? leading?.(option) : null}
                  <span className="min-w-0 flex-1">
                    <span className={cx('block truncate', row.id === value && 'font-medium')}>
                      {row.label}
                    </span>
                    {row.note ? (
                      <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
                        {row.note}
                      </span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
          {rows.length === 0 || more > 0 ? (
            <p className="px-2 py-1.5 text-xs text-gray-500 dark:text-gray-400">
              {rows.length === 0 ? 'Nothing matches.' : `${more} more. Type to find them.`}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
