/**
 * why: the questions are the agents' `ask_person` batch shape, read by the same
 * parser (`askedQuestionsOf`), so a form means the same thing wherever it is
 * asked; the answers come back as the same "Q: … A: …" text an agent reads.
 *
 * why: pure, because the tool validates with it, the thread draws the card from
 * it, and the card's model checks and words the answers with it.
 */

import {
  answersForAgent,
  askedQuestionsOf,
  type FormNode,
  type QuestionAnswerValue,
} from '@renkei/agents';

export const ASK_FORM_TOOL = 'chat_ask_form';

export interface AskFormRequest {
  /** invariant: what the model needs and why, said in a sentence or two above the form. */
  intro: string;
  /** invariant: closed by the "Anything else?" box every batch carries. */
  form: FormNode[];
}

export type AskFormParse = { ok: true; request: AskFormRequest } | { ok: false; message: string };

/**
 * why: the agents' parser reads each question as {question, context, answer:
 * {type, options, hint, min, max}}; the tool offers the model one flat object
 * per question, which is easier to write.
 */
function agentQuestion(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
  const question: Record<string, unknown> = { ...raw };
  if (question.answer !== undefined) return question;
  const answer: Record<string, unknown> = {};
  // why: the tool says an untyped question is a short box; the agents' parser
  // would make it a long one.
  answer.type = question.type ?? 'text';
  if (question.options !== undefined) answer.options = question.options;
  if (question.help !== undefined) answer.hint = question.help;
  if (question.min !== undefined) answer.min = question.min;
  if (question.max !== undefined) answer.max = question.max;
  return { question: question.question, context: question.context, answer };
}

export function parseAskFormRequest(input: unknown): AskFormParse {
  const record: Record<string, unknown> =
    typeof input === 'object' && input !== null && !Array.isArray(input) ? { ...input } : {};
  // why: a form is questions; the agents' single reply-box shape is a plain
  // message.
  if (!Array.isArray(record.questions) || record.questions.length === 0) {
    return { ok: false, message: 'chat_ask_form needs a list of questions to put in the form.' };
  }
  const asked = askedQuestionsOf({
    intro: record.intro,
    questions: record.questions.map(agentQuestion),
  });
  if (!asked.ok) return { ok: false, message: asked.error };
  // why: the agents' form lets every question be skipped; here the model may
  // require one (a prompt template's `required: true`), so the mark is put back
  // on that field.
  const form = asked.form.map((node, index): FormNode => {
    const raw: unknown = record.questions instanceof Array ? record.questions[index] : undefined;
    const required =
      typeof raw === 'object' && raw !== null && 'required' in raw && raw.required === true;
    return required && node.kind === 'field' ? { ...node, required: true } : node;
  });
  return { ok: true, request: { intro: asked.message, form } };
}

export function askFormAnswersText(
  request: AskFormRequest,
  answers: Record<string, QuestionAnswerValue>
): string {
  return `My answers:\n\n${answersForAgent(request.form, answers)}`;
}

/** why: the prefix is how the thread tells an answers message from anything the person typed. */
export const ASK_FORM_ANSWER_PREFIX = 'My answers:\n\n';

/** invariant: what `answersForAgent` writes for a question left blank. */
const SKIPPED_ANSWER = '(skipped — no answer given)';

export function isAskFormAnswers(text: string): boolean {
  return text.startsWith(ASK_FORM_ANSWER_PREFIX);
}

export interface AskFormAnswerRow {
  question: string;
  /** invariant: null when they left it blank. */
  answer: string | null;
}

export interface AskFormAnswers {
  rows: AskFormAnswerRow[];
  /** invariant: the closing "Anything else?" box; null when they wrote nothing in it. */
  also: string | null;
}

/**
 * why: the card collapses to this, after a reload as well as the moment it was
 * sent, because the message is all that is kept. Null when the text is not an
 * answers message.
 */
export function parseAskFormAnswers(text: string): AskFormAnswers | null {
  if (!isAskFormAnswers(text)) return null;
  const rows: AskFormAnswerRow[] = [];
  let also: string | null = null;
  for (const block of text.slice(ASK_FORM_ANSWER_PREFIX.length).split(/\n\n(?=Q: |Also: )/)) {
    if (block.startsWith('Also: ')) {
      also = block.slice('Also: '.length);
    } else if (block.startsWith('Q: ')) {
      const rest = block.slice('Q: '.length);
      const split = rest.indexOf('\nA: ');
      if (split < 0) continue;
      const answer = rest.slice(split + '\nA: '.length);
      rows.push({
        question: rest.slice(0, split),
        answer: answer === SKIPPED_ANSWER ? null : answer,
      });
    }
  }
  return { rows, also };
}
