/**
 * Form fields: a text input, a textarea and a select that look alike, the
 * label above one and the hint under it. `Field` puts the three together
 * and ties the label to its control.
 *
 * Three sizes: `md` in a form that is the page (a connector's settings),
 * `sm` in a dense one (a row editor, a dialog), `xs` in a toolbar or a
 * table cell, where the text is small too.
 */

import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cx } from './cx';

export type FieldSize = 'xs' | 'sm' | 'md';

/** The room inside a control, by size. */
export const fieldPad: Record<FieldSize, string> = {
  xs: 'px-2 py-1 text-xs',
  sm: 'px-2 py-1.5 text-sm',
  md: 'px-3 py-2 text-sm',
};

/**
 * A control's classes; full width unless `fit`. A fitted control is as wide
 * as what it holds, and never wider than its container: a long option in a
 * select is cut short on a phone rather than pushing the page sideways.
 */
export function fieldClass(size: FieldSize = 'md', fit = false): string {
  return cx(
    fit ? 'max-w-full' : 'w-full',
    'rounded-md border border-gray-300 bg-white',
    fieldPad[size],
    'dark:border-gray-700 dark:bg-gray-900'
  );
}

export const labelClass = 'block text-sm font-medium mb-1';
export const hintClass = 'mt-1 text-xs text-gray-500 dark:text-gray-400';
export const errorClass = 'mt-1 text-xs text-red-700 dark:text-red-300';

interface Sized {
  /** `uiSize`, not `size`: an <input> and a <select> have a `size` of their own. */
  uiSize?: FieldSize;
}

export function Input({
  uiSize = 'md',
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & Sized) {
  return <input className={cx(fieldClass(uiSize), className)} {...rest} />;
}

export function Textarea({
  uiSize = 'md',
  className,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & Sized) {
  return <textarea className={cx(fieldClass(uiSize), className)} {...rest} />;
}

export function Select({
  uiSize = 'md',
  className,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & Sized) {
  return <select className={cx(fieldClass(uiSize), className)} {...rest} />;
}

export interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  /** What is wrong with the value; shown in place of the hint. */
  error?: ReactNode;
  /** The control, given the id the label points at. */
  children: (id: string) => ReactNode;
}

export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children(id)}
      {error ? (
        <p className={errorClass}>{error}</p>
      ) : hint ? (
        <p className={hintClass}>{hint}</p>
      ) : null}
    </div>
  );
}
