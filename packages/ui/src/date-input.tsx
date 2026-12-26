'use client';

/**
 * A day (`DateInput`) and a time of day (`TimeInput`). A moment is one of
 * each, side by side: there is no field for both at once.
 *
 * The picker is the browser's or the phone's own; the box around it is
 * ours, because what each draws there differs. An empty field on an
 * iPhone is blank and cannot be emptied again, and a desktop browser
 * writes "mm/dd/yyyy". Here an empty one shows a placeholder until it is
 * in use, and one with a value has a clear button. What shows when is
 * date-input.model.ts.
 */

import { useRef, type InputHTMLAttributes, type MouseEvent } from 'react';
import { cx } from './cx';
import { dateLook, valueOnLeave } from './date-input.model';
import { fieldClass, fieldPad, type FieldSize } from './field';
import { IconButton } from './icon-button';

export interface DateInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'defaultValue' | 'onChange' | 'onBlur'
> {
  /** `2026-12-26` for a day, `09:30` for a time, empty for none. */
  value: string;
  onValue: (value: string) => void;
  uiSize?: FieldSize;
  /** As wide as what it holds, for a row of controls; else as wide as its container. */
  fit?: boolean;
  /** False where a value is always needed: no clear button. A `required` field has none either. */
  clearable?: boolean;
}

const KIND = {
  date: { placeholder: 'Add a date', clear: 'Clear date', room: 'min-w-36' },
  time: { placeholder: 'Add a time', clear: 'Clear time', room: 'min-w-28' },
};

export function DateInput(props: DateInputProps) {
  return <PickerInput type="date" {...props} />;
}

export function TimeInput(props: DateInputProps) {
  return <PickerInput type="time" {...props} />;
}

function PickerInput({
  type,
  value,
  onValue,
  uiSize = 'md',
  fit = false,
  required = false,
  clearable = !required,
  disabled = false,
  placeholder = KIND[type].placeholder,
  className,
  ...rest
}: DateInputProps & { type: 'date' | 'time' }) {
  const input = useRef<HTMLInputElement>(null);
  const look = dateLook(value, clearable, disabled);

  const clear = (event: MouseEvent) => {
    onValue('');
    // The button goes with the value. A key press gives the focus back to
    // the field; a tap does not, as that would open a phone's picker again.
    if (event.detail === 0) input.current?.focus();
  };

  return (
    <span
      className={cx(
        'relative',
        fit ? `inline-block max-w-full align-middle ${KIND[type].room}` : 'block w-full',
        className
      )}
    >
      <input
        ref={input}
        type={type}
        value={value}
        required={required}
        disabled={disabled}
        onChange={(event) => onValue(event.target.value)}
        onBlur={(event) => {
          const left = valueOnLeave(value, event.target.value);
          if (left !== null) onValue(left);
        }}
        className={cx(
          fieldClass(uiSize),
          'peer block disabled:opacity-50 aria-invalid:border-red-500',
          look.empty && 'not-focus:text-transparent',
          look.clears && 'pr-8'
        )}
        {...rest}
      />
      {look.empty ? (
        <span
          aria-hidden="true"
          className={cx(
            'pointer-events-none absolute inset-0 flex items-center border border-transparent text-gray-500 peer-focus:hidden peer-disabled:opacity-50 dark:text-gray-400',
            fieldPad[uiSize]
          )}
        >
          <span className="truncate">{placeholder}</span>
        </span>
      ) : null}
      {look.clears ? (
        <span className="absolute inset-y-0 right-1 flex items-center">
          <IconButton size="sm" label={KIND[type].clear} onClick={clear}>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </IconButton>
        </span>
      ) : null}
    </span>
  );
}
