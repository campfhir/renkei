/**
 * space_memory_remember / space_memory_forget — how a chat inside a
 * space leaves notes for the space's other chats. Offered only when
 * the chat is in a space and the org is not read-only; who may write
 * is decided by the space's access (owner, editor, or any member — a
 * member's chat is theirs, and their notes are attributed).
 */

import { appendSpaceMemory, forgetSpaceMemory, readSpaceMemory } from './memory';
import { errorResult, textResult, type LocalTool } from './local-tools';

export function memoryTools(): LocalTool[] {
  return [
    {
      def: {
        name: 'space_memory_remember',
        description:
          "Save a short note to this space's memory so every chat in the space sees it from now on. Use it for durable facts, decisions and preferences — not for the current answer. One sentence or two; at most 500 characters.",
        inputSchema: {
          type: 'object',
          properties: { note: { type: 'string', description: 'What to remember.' } },
          required: ['note'],
        },
      },
      async execute(input, context) {
        if (!context.spaceId || !context.spaceCipher) {
          return errorResult('This chat is not in a space.');
        }
        if (context.readOnly) return errorResult('The organization is in read-only mode.');
        const note = typeof input.note === 'string' ? input.note.trim() : '';
        if (!note) return errorResult('Nothing to remember: `note` is empty.');
        const id = await appendSpaceMemory({
          spaceId: context.spaceId,
          content: note,
          authorSubject: context.subject,
          cipher: context.spaceCipher,
          chatId: context.chatId,
        });
        return id
          ? textResult(`Remembered (memory id ${id}).`)
          : errorResult('Could not save the note.');
      },
    },
    {
      def: {
        name: 'space_memory_forget',
        description:
          "Delete one of this space's memory notes by id (the ids are listed by space_memory_list). Use it when a remembered fact is wrong or no longer true.",
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string', description: 'The memory id to delete.' } },
          required: ['id'],
        },
      },
      async execute(input, context) {
        if (!context.spaceId || !context.spaceCipher) {
          return errorResult('This chat is not in a space.');
        }
        if (context.readOnly) return errorResult('The organization is in read-only mode.');
        const id = typeof input.id === 'string' ? input.id : '';
        const deleted = await forgetSpaceMemory(context.spaceId, {
          kind: 'entries',
          ids: [id],
        });
        return deleted > 0 ? textResult('Forgotten.') : errorResult('No memory with that id.');
      },
    },
    {
      def: {
        name: 'space_memory_list',
        description: "List this space's memory notes with their ids and when they were written.",
        inputSchema: { type: 'object', properties: {} },
      },
      readOnly: true,
      async execute(_input, context) {
        if (!context.spaceId || !context.spaceCipher) {
          return errorResult('This chat is not in a space.');
        }
        const memory = await readSpaceMemory(context.spaceId, context.spaceCipher, {
          maxEntries: 100,
        });
        if (!memory.summary && memory.entries.length === 0)
          return textResult('The space has no memory yet.');
        const lines = [
          ...(memory.summary ? [`Summary: ${memory.summary}`] : []),
          ...memory.entries.map(
            (entry) =>
              `- ${entry.id} [${entry.createdAt.toISOString().slice(0, 10)}] ${entry.content}`
          ),
        ];
        return textResult(lines.join('\n'));
      },
    },
  ];
}
