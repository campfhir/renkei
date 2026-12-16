import { isRecord } from '@renkei/guards';
import {
  checkQuestionAnswers,
  otherAnswer,
  otherAnswerText,
  type QuestionAnswerValue,
  type QuestionField,
} from '@renkei/agents';

export interface QuestionState {
  answers: Record<string, QuestionAnswerValue>;
  /** invariant: field name → the message under its control. */
  fieldErrors: Record<string, string>;
  busy: boolean;
  /** invariant: set when the answer is saved but the run is slow to wake (a 502 with a warning). */
  notice: string | null;
  error: string | null;
}

export type SendOutcome =
  | { kind: 'answered' }
  | { kind: 'saved-late'; warning: string }
  | { kind: 'refused'; error: string; fieldErrors: Record<string, string> };

export type QuestionAction =
  | { type: 'answered'; name: string; value: QuestionAnswerValue }
  | { type: 'checkFailed'; fieldErrors: Record<string, string> }
  | { type: 'sent' }
  | { type: 'outcome'; outcome: SendOutcome }
  | { type: 'settled' };

export const initialQuestion: QuestionState = {
  answers: {},
  fieldErrors: {},
  busy: false,
  notice: null,
  error: null,
};

export function questionReducer(state: QuestionState, action: QuestionAction): QuestionState {
  switch (action.type) {
    case 'answered': {
      const { [action.name]: _cleared, ...rest } = state.fieldErrors;
      return {
        ...state,
        answers: { ...state.answers, [action.name]: action.value },
        fieldErrors: state.fieldErrors[action.name] ? rest : state.fieldErrors,
      };
    }
    case 'checkFailed':
      return { ...state, fieldErrors: action.fieldErrors };
    case 'sent':
      return { ...state, busy: true, error: null, notice: null, fieldErrors: {} };
    case 'outcome': {
      const { outcome } = action;
      if (outcome.kind === 'saved-late') return { ...state, notice: outcome.warning };
      if (outcome.kind === 'refused') {
        return {
          ...state,
          error: outcome.error,
          // why: the server is the one whose answer counts, so whatever it named is marked.
          fieldErrors:
            Object.keys(outcome.fieldErrors).length > 0 ? outcome.fieldErrors : state.fieldErrors,
        };
      }
      return state;
    }
    case 'settled':
      return { ...state, busy: false };
  }
}

export function checkBeforeSend(
  fields: QuestionField[],
  answers: Record<string, QuestionAnswerValue>
): Record<string, string> | null {
  if (fields.length === 0) return null;
  const checked = checkQuestionAnswers(fields, answers);
  if (checked.ok) return null;
  return Object.fromEntries(checked.issues.map((issue) => [issue.name, issue.message]));
}

export function sendOutcomeOf(status: number, body: unknown): SendOutcome {
  const record = isRecord(body) ? body : {};
  if (status === 502 && typeof record.warning === 'string') {
    return { kind: 'saved-late', warning: record.warning };
  }
  if (status >= 200 && status < 300) return { kind: 'answered' };
  const issues = Array.isArray(record.issues) ? record.issues : [];
  const fieldErrors = Object.fromEntries(
    issues.flatMap((issue) =>
      isRecord(issue) && typeof issue.name === 'string' && typeof issue.message === 'string'
        ? [[issue.name, issue.message]]
        : []
    )
  );
  return {
    kind: 'refused',
    error: typeof record.error === 'string' ? record.error : `Request failed (${status})`,
    fieldErrors,
  };
}

export function showsSkipHint(fields: QuestionField[]): boolean {
  return fields.length > 1 && fields.every((field) => !field.required);
}

export function sendLabel(fields: QuestionField[]): string {
  return fields.length > 0 ? 'Send the answers' : 'Send';
}

/** example: a batch question `q1` is numbered "1"; any other name gives null. */
export function questionNumber(name: string): string | null {
  return /^q(\d+)$/.exec(name)?.[1] ?? null;
}

export function isPicked(
  field: QuestionField,
  value: QuestionAnswerValue | undefined,
  option: string
): boolean {
  return field.type === 'multi' ? Array.isArray(value) && value.includes(option) : value === option;
}

export function pickedOption(
  field: QuestionField,
  value: QuestionAnswerValue | undefined,
  option: string
): QuestionAnswerValue {
  if (field.type !== 'multi') return option;
  const picks = Array.isArray(value) ? value : [];
  return picks.includes(option) ? picks.filter((pick) => pick !== option) : [...picks, option];
}

export function otherChoiceOf(
  field: QuestionField,
  value: QuestionAnswerValue | undefined
): { checked: boolean; own: string; current: string | undefined } {
  const text = typeof value === 'string' ? value : '';
  const picks = Array.isArray(value) ? value : [];
  const current =
    field.type === 'multi'
      ? picks.find((pick) => otherAnswerText(field, pick) !== null)
      : otherAnswerText(field, text) !== null
        ? text
        : undefined;
  return {
    checked: current !== undefined,
    own: current !== undefined ? (otherAnswerText(field, current) ?? '') : '',
    current,
  };
}

/**
 * why: stored as "Something else: what they wrote", so it still travels as
 * the one string (or one pick) the field binds.
 *
 * invariant: `next` null takes the answer off.
 */
export function withOtherAnswer(
  field: QuestionField,
  value: QuestionAnswerValue | undefined,
  next: string | null
): QuestionAnswerValue {
  const other = field.other ?? '';
  if (field.type !== 'multi') return next === null ? '' : otherAnswer(other, next);
  const picks = Array.isArray(value) ? value : [];
  const { current } = otherChoiceOf(field, value);
  const rest = picks.filter((pick) => pick !== current);
  return next === null ? rest : [...rest, otherAnswer(other, next)];
}

export function toggledOther(
  field: QuestionField,
  value: QuestionAnswerValue | undefined
): QuestionAnswerValue {
  const { checked, own } = otherChoiceOf(field, value);
  return withOtherAnswer(field, value, checked && field.type === 'multi' ? null : own);
}
