/**
 * why: a switch has no words of its own, so `label` says what it switches.
 *
 * invariant: `switchClass` and `switchKnobClass` are the look alone, for a
 * switch drawn on something else.
 */

import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';

export function switchClass(checked: boolean): string {
  return `relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
    checked ? 'bg-green-500' : 'bg-gray-300 dark:bg-gray-700'
  }`;
}

export function switchKnobClass(checked: boolean): string {
  return `inline-block h-[1.125rem] w-[1.125rem] transform rounded-full bg-white shadow transition-transform ${
    checked ? 'translate-x-6' : 'translate-x-1'
  }`;
}

export interface SwitchProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'onChange' | 'role' | 'aria-checked' | 'children'
> {
  checked: boolean;
  /** example: "Jira for this bot", for a screen reader. */
  label: string;
  /** invariant: called with the state a press asks for. */
  onChange: (checked: boolean) => void;
}

export function Switch({ checked, label, onChange, className, ...rest }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx(switchClass(checked), className)}
      {...rest}
    >
      <span className={switchKnobClass(checked)} />
    </button>
  );
}
