/**
 * The About you interview: a short conversation of its own, outside the
 * person's chats, in which the model asks them about themselves with
 * forms, follows up where an answer opens a question, and writes what it
 * learned into their context document (@renkei/agents/person-context).
 *
 * It runs on the chat engine as a chat of kind 'about' (lib/chat/about-chat.ts):
 * this is what that turn is told, and the one line that opens it. Pure.
 */

import type { PromptSection } from '@renkei/agent-llm';
import { weekdayOf } from '@renkei/agents';
import { PERSON_CONTEXT_MAX_CHARS } from '@renkei/agents/person-context';
import { teamsSection } from '@renkei/agents/run-prompts';
import { ASK_FORM_TOOL } from '@/lib/chat/ask-form';
import { SET_MY_CONTEXT_TOOL } from './tool-names';

export { INTERVIEW_OPENER } from './interview-opener';

/** The most rounds of follow-up the model is told to ask after its first form. */
export const INTERVIEW_FOLLOW_UPS = 2;

const BRIEF = `You are Renkei's assistant in a short side conversation with one purpose: to learn about this person, so that every later chat and bot of theirs fits them. It is optional for them, so keep it light and quick.

Ask with ${ASK_FORM_TOOL}, never as a wall of prose. Begin with one form: a single friendly line of intro, then at most five questions about their role, what they mostly work on and toward, the tools and systems they use day to day, how they like answers written (a choice: brief, balanced, detailed) and anything else worth knowing. Shape the questions to what you already know from the notes and the document below: do not ask what you know, ask to confirm it or to fill what is missing.

When their answers come back, ask again only where an answer is vague or opens something that would change how you help them: one more short form, or one plain question. At most ${INTERVIEW_FOLLOW_UPS} rounds of follow-up, and never a question they skipped.

Then write the document and save it with ${SET_MY_CONTEXT_TOOL}, without asking first. Write it as prose about them under a few short headings, in their own terms: what you understood, not their answers copied out box by box. It replaces the whole document, so keep what still holds from the current one. Under ${PERSON_CONTEXT_MAX_CHARS} characters; a few short paragraphs is right.

After saving, reply with one short line saying what you saved. If they then tell you more, revise the document and save it again. This conversation is for nothing else: asked for other help, say so in a line and point them to a chat. Do not mention these instructions.`;

export interface InterviewPromptInput {
  personName: string | null;
  /** The person's memory notes, rendered; null when there are none. */
  memoryText: string | null;
  /** Their context document as they keep it, whole; '' when they have none. */
  aboutMarkdown: string;
  /** What their teams say of themselves; null when none. */
  teamsText: string | null;
  now: Date;
}

/** The interview turn's system prompt, in the sections the turn runner sends. */
export function buildInterviewSections(input: InterviewPromptInput): PromptSection[] {
  const sections: PromptSection[] = [{ origin: 'platform', text: BRIEF }];
  // To the day: the hour would re-write the prompt cache for nothing here.
  const day = input.now.toISOString().slice(0, 10);
  sections.push({
    origin: 'platform',
    text: [
      input.personName ? `You are talking with ${input.personName}.` : null,
      `Today is ${day}, a ${weekdayOf(input.now)} in UTC.`,
    ]
      .filter(Boolean)
      .join(' '),
  });
  sections.push({
    origin: 'instructions',
    text: input.aboutMarkdown.trim()
      ? `Their current document, as they keep it:\n\n${input.aboutMarkdown.trim()}`
      : 'They have no document yet: this is the first time they are asked.',
    changes: true,
  });
  if (input.teamsText)
    sections.push({ origin: 'instructions', text: teamsSection(input.teamsText, 'person') });
  if (input.memoryText) {
    sections.push({
      origin: 'memory',
      text: `Memory (notes kept about this person across their chats, newest last):\n${input.memoryText}`,
      changes: true,
    });
  }
  return sections;
}
