/**
 * renkei_get_my_context / renkei_set_my_context — what the person in the
 * chat has told Renkei about themselves (@renkei/agents/person-context):
 * the document every chat and bot run of theirs carries, as markdown.
 *
 * Whose document is never an input: it is the subject the turn runs as.
 * Setting replaces the whole document and is an act, so the person is
 * asked first and sees the markdown that would be saved. Neither is built
 * for a temporary chat, which reaches for nothing of the person's, nor in
 * a space, whose thread other members read (index.ts); both check again
 * when called.
 */

import { PERSON_CONTEXT_MAX_CHARS, readPersonContext } from '@renkei/agents/person-context';
import { saveMyContext } from '@/lib/context/person';
import { GET_MY_CONTEXT_TOOL, SET_MY_CONTEXT_TOOL } from '@/lib/context/tool-names';
import { errorResult, textResult, type LocalTool, type LocalToolContext } from '../local-tools';
import { markdownLink } from './shared';

const PAGE = '/preferences/profile';

function refusal(context: LocalToolContext): string | null {
  if (context.temporary)
    return 'A temporary chat neither reads nor changes what the person has told Renkei.';
  if (context.spaceId) {
    return 'What a person has told Renkei about themselves is their own and is not shown or changed in a space\u2019s chat.';
  }
  return null;
}

export function myContextTools(): LocalTool[] {
  return [
    {
      readOnly: true,
      def: {
        name: GET_MY_CONTEXT_TOOL,
        description:
          'What this person has told Renkei about themselves and how they work, as the markdown document they keep: the whole of it, where the prompt may carry a shorter version. Read it before changing it.',
        inputSchema: { type: 'object', properties: {} },
      },
      async execute(_input, context) {
        const refused = refusal(context);
        if (refused) return errorResult(refused);
        const about = await readPersonContext(context.subject);
        if (about.unavailable) return errorResult('Their document could not be opened right now.');
        const page = markdownLink(context, 'Preferences \u203a Profile', PAGE);
        return textResult(
          about.markdown
            ? `What this person has told Renkei about themselves (they edit it on ${page}):\n\n${about.markdown}`
            : `This person has not told Renkei anything about themselves yet. They can write it on ${page}, or tell you and have you save it.`
        );
      },
    },
    {
      def: {
        name: SET_MY_CONTEXT_TOOL,
        description: `Replace what this person has told Renkei about themselves: one markdown document that every chat and bot of theirs reads from then on. Use it when they tell you something lasting about their role, their work, their tools or how they want to be answered, when they ask you to update it, or after they answer a form about themselves. It replaces the whole document, so read the current one with ${GET_MY_CONTEXT_TOOL} first and send it back revised, keeping what still holds. When you need several things from them first, ask with chat_ask_form. Short headed sections and plain lines, in their own words; at most ${PERSON_CONTEXT_MAX_CHARS} characters. It is not for notes about the task at hand; memory is for those.`,
        inputSchema: {
          type: 'object',
          properties: {
            markdown: { type: 'string', description: 'The whole document as it should now read.' },
          },
          required: ['markdown'],
        },
      },
      async execute(input, context) {
        const refused = refusal(context);
        if (refused) return errorResult(refused);
        if (context.readOnly) return errorResult('The organization is in read-only mode.');
        const markdown = typeof input.markdown === 'string' ? input.markdown : '';
        if (!markdown.trim()) {
          return errorResult(
            'Nothing to save: `markdown` is empty. To clear the document the person uses the page.'
          );
        }
        if (markdown.length > PERSON_CONTEXT_MAX_CHARS) {
          return errorResult(`Too long: keep it under ${PERSON_CONTEXT_MAX_CHARS} characters.`);
        }
        const saved = await saveMyContext(context.subject, markdown);
        if (!saved) return errorResult('It could not be saved; nothing was changed.');
        return textResult(
          `Saved. They can read and edit it on ${markdownLink(context, 'Preferences \u203a Profile', PAGE)}.`
        );
      },
    },
  ];
}
