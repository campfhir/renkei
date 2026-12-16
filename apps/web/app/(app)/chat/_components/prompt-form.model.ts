import { checkQuestionAnswers, type QuestionAnswerValue, type QuestionField } from '@renkei/agents';
import {
  fillPromptTemplate,
  type PromptAnswer,
  type PromptVariables,
} from '@/lib/chat/prompt-variables';

export function initialPromptAnswers(
  variables: Pick<PromptVariables, 'fields' | 'defaults'>
): Record<string, QuestionAnswerValue> {
  const answers: Record<string, QuestionAnswerValue> = {};
  for (const field of variables.fields) {
    const given = variables.defaults[field.name];
    if (given !== undefined) answers[field.name] = given;
  }
  return answers;
}

export type PromptFormResult =
  { ok: true; text: string } | { ok: false; fieldErrors: Record<string, string> };

export function promptFormResult(
  variables: Pick<PromptVariables, 'template' | 'fields'>,
  answers: Record<string, QuestionAnswerValue>
): PromptFormResult {
  const checked = checkQuestionAnswers(variables.fields, answers);
  if (!checked.ok) {
    return {
      ok: false,
      fieldErrors: Object.fromEntries(checked.issues.map((issue) => [issue.name, issue.message])),
    };
  }
  const values: Record<string, PromptAnswer> = checked.values;
  return { ok: true, text: fillPromptTemplate(variables.template, variables.fields, values) };
}

export function promptFormNodes(fields: QuestionField[]): ({ kind: 'field' } & QuestionField)[] {
  return fields.map((field) => ({ kind: 'field' as const, ...field }));
}

/** why: named Insert because it fills the message box and does not send. */
export const PROMPT_FORM_SUBMIT_LABEL = 'Insert';
