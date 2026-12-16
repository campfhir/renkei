/**
 * security: this input comes from an org admin and runs inside a shared,
 * multi-tenant Node process, against text of a size the admin does not
 * control, so it is not a regular expression. JavaScript's engine
 * backtracks: `(a+)+$` against a 31-character string took over a minute of
 * blocked event loop when measured. One org's settings row would stall
 * every other org's requests. A regex cannot be interrupted once started,
 * so a timeout around it does not work; that would need a separate engine
 * or a worker per call. Static analysis of submitted expressions is a
 * heuristic: star-height checks miss cases, and being nearly right is not
 * a security property.
 *
 * invariant: every pattern compiles to a fixed sequence of
 * single-character classes with bounded repetition. No nesting, no
 * alternation and no unbounded quantifier, so there is nothing to
 * backtrack over and matching is linear in the length of the text.
 *
 *   #        one digit
 *   @        one letter
 *   *        one letter or digit
 *   {n}      the previous placeholder, exactly n times
 *   {n,m}    the previous placeholder, n to m times
 *   anything else is a literal character, escaped
 *
 * example: `MR-#######` matches MR-4417732, and `@#{6,8}` matches a letter
 * followed by six to eight digits.
 *
 * why: the letter placeholder is `@`, not the more obvious `A`, because
 * `A` is itself a letter: `PATIENT` would have compiled to "P, any letter,
 * TIENT" and quietly matched more than it said.
 */

/** invariant: the longest a single placeholder may repeat. */
const MAX_REPEAT = 40;
/** invariant: the longest a whole pattern may be, in characters of input it can match. */
const MAX_MATCH_LENGTH = 120;
/** invariant: the longest pattern source that is parsed at all. */
export const MAX_FORMAT_SOURCE = 120;

const CLASSES: Record<string, string> = {
  '#': '\\d',
  '@': '[A-Za-z]',
  '*': '[A-Za-z0-9]',
};

/** security: a literal is escaped so it cannot smuggle in regex syntax. */
function literal(character: string): string {
  return character.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
}

export interface CompiledFormat {
  regex: RegExp;
  /** invariant: the greatest number of characters this pattern can match. */
  maxLength: number;
}

/**
 * why: null, not a throw, when the format is not usable. This is called
 * both when an admin saves (where the answer becomes an error message) and
 * when a tool result is scanned (where a row written by an older version
 * must be skipped, not allowed to break every tool call).
 */
export function compileFormat(source: string): CompiledFormat | null {
  const trimmed = source.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_FORMAT_SOURCE) return null;

  let pattern = '';
  let maxLength = 0;
  /** invariant: the class most recently emitted, which `{n}` may repeat. */
  let repeatable: string | null = null;

  for (let i = 0; i < trimmed.length; i += 1) {
    const character = trimmed[i];
    if (character === undefined) return null;

    if (character === '{') {
      const close = trimmed.indexOf('}', i);
      if (close === -1 || repeatable === null) return null;
      const spec = trimmed.slice(i + 1, close);
      const match = /^(\d{1,2})(?:,(\d{1,2}))?$/.exec(spec);
      if (!match) return null;
      const min = Number(match[1]);
      const max = match[2] === undefined ? min : Number(match[2]);
      if (min < 1 || max < min || max > MAX_REPEAT) return null;

      // why: `X{n}` means n of X in total, not one plus n. The class is already
      // in the pattern and the quantifier applies to it. Emitting n-1 here is
      // what made `*{8}` match eight characters as seven.
      pattern += match[2] === undefined ? `{${min}}` : `{${min},${max}}`;
      // why: one was already counted for the class itself.
      maxLength += max - 1;
      repeatable = null;
      i = close;
      continue;
    }

    const characterClass = CLASSES[character];
    if (characterClass) {
      pattern += characterClass;
      repeatable = characterClass;
    } else {
      pattern += literal(character);
      repeatable = null;
    }
    maxLength += 1;
    if (maxLength > MAX_MATCH_LENGTH) return null;
  }

  // why: a pattern of pure literals is a phrase, not a record-number format,
  // and would redact every ordinary mention of that word.
  if (!/[#@*]/.test(trimmed)) return null;
  if (maxLength > MAX_MATCH_LENGTH) return null;

  try {
    // why: not `\b`. A word boundary sits between a digit and a hyphen, so
    // `####-##` matched `2026-08` inside `2026-08-13`, and a generic format
    // would have redacted every ISO date in every tool result. These
    // lookarounds refuse a match with a letter, digit or hyphen touching
    // either end, so a pattern only fires on a whole token.
    return {
      regex: new RegExp(`(?<![A-Za-z0-9-])${pattern}(?![A-Za-z0-9-])`, 'g'),
      maxLength,
    };
  } catch {
    return null;
  }
}

/**
 * invariant: generic means the format has no fixed text of its own:
 * `####-##`, not `MR-######`.
 *
 * why: not an error, since plenty of sites really do write bare numbers,
 * and only they know. But a shape with nothing literal in it matches
 * anything else of that shape, and `####-##` also describes an invoice
 * number and a year-month, so it is worth saying before someone turns it
 * on across every tool result.
 */
export function formatIsGeneric(source: string): boolean {
  return !/[A-Za-z0-9]/.test(source.replace(/\{\d+(?:,\d+)?\}/g, '').replace(/[#@*]/g, ''));
}

export function describeFormatProblem(source: string): string | null {
  const trimmed = source.trim();
  if (trimmed.length === 0) return 'Empty pattern';
  if (trimmed.length > MAX_FORMAT_SOURCE) {
    return `Longer than ${MAX_FORMAT_SOURCE} characters`;
  }
  if (!/[#@*]/.test(trimmed)) {
    return 'Needs at least one # (digit), @ (letter) or * (letter or digit) — a pattern of plain text would redact that word everywhere';
  }
  if (compileFormat(trimmed) === null) {
    return 'Not a valid pattern. Use # for a digit, @ for a letter, * for either, and {3} or {3,5} to repeat the one before it';
  }
  return null;
}
