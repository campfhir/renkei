/**
 * What a day or time field shows and sends, with no React and no
 * document. `DateInput` and `TimeInput` (date-input.tsx) apply the
 * answers. A value is as the browser's own field holds it: `2026-12-26`,
 * `09:30`, or empty.
 */

export interface DateLook {
  /** Nothing in it: the placeholder shows until the field is in use. */
  empty: boolean;
  /** The clear button is there: something to clear, and the field may be left empty. */
  clears: boolean;
}

export function dateLook(value: string, clearable: boolean, disabled: boolean): DateLook {
  return { empty: value === '', clears: value !== '' && clearable && !disabled };
}

/**
 * What to send as the field is left, or null for nothing: a phone's
 * picker can fill an empty field with today and say nothing about it.
 */
export function valueOnLeave(known: string, held: string): string | null {
  return held === known ? null : held;
}
