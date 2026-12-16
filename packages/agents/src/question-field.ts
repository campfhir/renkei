/**
 * why: shared by the engine (which snapshots the form onto the question
 * card), the card UI, and the answer checks (question-answers.ts), so all
 * three read a field the same way.
 */

/**
 * invariant: 'text' and 'longtext' differ only in the control's height;
 * both bind a string.
 *
 * why: the other four exist because the answer's SHAPE is knowable when
 * the model builds the form and it should not have to parse for it: a
 * number arrives as digits, a choice arrives as one of the options given,
 * a date arrives as YYYY-MM-DD. What cannot be checked at the card is
 * still the agent's job: "CIO-12" is a well-formed string and a wrong
 * issue either way.
 */
export type QuestionFieldType = 'text' | 'longtext' | 'number' | 'choice' | 'multi' | 'date';

export interface QuestionField {
  /**
   * invariant: the variable this field binds. Two fields in the same form
   * cannot share a name, and neither can a field and a saved result.
   *
   * why: it is also the KEY an answer comes back under, and there is
   * deliberately no id beside it. An id would survive renaming a field
   * while a card waits behind it, but renaming a binding already breaks
   * every chip referencing it. Paying for that everywhere (uuids in
   * hand-built JSON, a name→id map at every boundary) buys consistency in
   * one rare window and costs legibility in all of them.
   */
  name: string;
  /** invariant: what the person is asked for, rendered above the control. */
  label: string;
  /**
   * invariant: what the DESTINATION calls this, when the answer is headed
   * somewhere that has its own identifier: `customfield_10016` for Story
   * Points, a column name, a form id. Optional, opaque, and never
   * interpreted here.
   *
   * why: it rides along so the step that writes the answer has the key and
   * the value together ("Story Points [customfield_10016]: 8") instead of
   * resolving a display name at run time and hoping.
   */
  key?: string;
  type: QuestionFieldType;
  /** invariant: nothing sends until it has a value. */
  required: boolean;
  /** invariant: choice/multi only. What the card offers, and the only values it accepts. */
  options?: string[];
  /** invariant: number only. Inclusive bounds, enforced at the card and on submit. */
  min?: number;
  max?: number;
  /** invariant: a line under the control: units, format, where to look it up. */
  help?: string;
  /**
   * invariant: the evidence behind the question, shown between the question
   * and its control (ask-questions.ts).
   */
  context?: string;
  /**
   * invariant: choice/multi only. A free-text choice beside the options,
   * labelled this ("Something else"). Picking it opens a box, and the answer
   * is stored as `${other}: what they wrote` (otherAnswer).
   *
   * why: a reply that fits none of the options is never forced into one.
   */
  other?: string;
}

/** example: "Something else: what they wrote", as stored. */
export function otherAnswer(other: string, text: string): string {
  return `${other}: ${text}`;
}

/** invariant: null when `value` is one of the options. */
export function otherAnswerText(field: Pick<QuestionField, 'other'>, value: string): string | null {
  if (!field.other) return null;
  const prefix = `${field.other}:`;
  return value.startsWith(prefix) ? value.slice(prefix.length).trimStart() : null;
}

/** why: a form, not a questionnaire. */
export const MAX_QUESTION_FIELDS = 10;
export const MAX_QUESTION_FIELD_OPTIONS = 25;
export const MAX_QUESTION_FIELD_LABEL_CHARS = 200;
export const MAX_QUESTION_FIELD_OPTION_CHARS = 200;
export const MAX_QUESTION_FIELD_HELP_CHARS = 500;
export const MAX_QUESTION_FIELD_KEY_CHARS = 200;

const QUESTION_FIELD_TYPES = new Set<string>([
  'text',
  'longtext',
  'number',
  'choice',
  'multi',
  'date',
]);

/** invariant: structural only. Business rules are the validator's. */
export function isQuestionField(value: unknown): value is QuestionField {
  if (typeof value !== 'object' || value === null) return false;
  const field: {
    name?: unknown;
    label?: unknown;
    key?: unknown;
    type?: unknown;
    required?: unknown;
    options?: unknown;
    min?: unknown;
    max?: unknown;
    help?: unknown;
    context?: unknown;
    other?: unknown;
  } = value;
  if (typeof field.name !== 'string') return false;
  if (typeof field.label !== 'string') return false;
  if (field.key !== undefined && typeof field.key !== 'string') return false;
  if (typeof field.type !== 'string' || !QUESTION_FIELD_TYPES.has(field.type)) return false;
  if (typeof field.required !== 'boolean') return false;
  if (
    field.options !== undefined &&
    (!Array.isArray(field.options) || !field.options.every((option) => typeof option === 'string'))
  ) {
    return false;
  }
  if (field.min !== undefined && typeof field.min !== 'number') return false;
  if (field.max !== undefined && typeof field.max !== 'number') return false;
  if (field.help !== undefined && typeof field.help !== 'string') return false;
  if (field.context !== undefined && typeof field.context !== 'string') return false;
  if (field.other !== undefined && typeof field.other !== 'string') return false;
  return true;
}

/**
 * why: a `'question'` card stores a SNAPSHOT of the run-time form the
 * model built, so the feed can render controls without re-reading the
 * run. `parseFormNodes` (question-form.ts) reads the whole tree, groups
 * and paragraphs included; this is the flat-list half other consumers
 * (answer checking, the old single-list card) still want.
 *
 * why: anything malformed is dropped rather than thrown on. A card whose
 * spec cannot be read still has to render as something a person can
 * answer.
 */
export function parseQuestionFields(value: unknown): QuestionField[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isQuestionField).slice(0, MAX_QUESTION_FIELDS);
}
