/**
 * Putting one of the chat's stored files into the checkout: the one code
 * tool that moves a file the model never reads. A file too large to
 * hand to a tool as bytes (an archive, a data set, a disk image) still
 * belongs in a repository's working tree sometimes; this starts a
 * transfer (lib/transfers/transfers.ts), which the worker carries out in
 * the background a piece at a time, and answers at once.
 */

import { getDataStore } from '@renkei/db';
import { validateWorkspacePath } from '@renkei/connector-sandbox';
import { errorResult, textResult, type LocalTool } from '@/lib/chat/local-tools';
import { getAttachment } from '@/lib/chat/attachments';
import { getProjectRow } from '@/lib/chat/projects';
import { whoIs } from '@/lib/log-actor';
import { readableByteSize } from '@/lib/byte-size';
import { startWorkspaceTransfer } from '@/lib/transfers/transfers';

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

export function transferTools(binding: { ref: { id: string } }): LocalTool[] {
  return [
    {
      def: {
        name: 'code_add_chat_file',
        description:
          'Put a file attached to this chat or its project into the checkout at a path, by ' +
          'attachment id — for a file of any size, including ones too large to read ' +
          '(an archive, a data set). The copy runs in the background and this answers at once: ' +
          'the chat gets a note when the file is there, and the person can pause or cancel it. ' +
          'Do not wait for it or poll; carry on, and use the file once the note says it arrived. ' +
          'Replaces a file already at the path. Nothing under .git.',
        inputSchema: {
          type: 'object',
          properties: {
            attachmentId: { type: 'string', description: 'The attachment’s id.' },
            path: {
              type: 'string',
              minLength: 1,
              maxLength: 1024,
              description: 'Where the file goes, relative to the repository root.',
            },
          },
          required: ['attachmentId', 'path'],
        },
      },
      async execute(input, context) {
        if (context.readOnly) return errorResult('The organization is in read-only mode.');
        if (!context.projectId) return errorResult('This chat has no code project.');
        const path = validateWorkspacePath(str(input.path), { forWrite: true });
        if (!path.ok || !path.path) {
          return errorResult(path.ok ? 'Say where the file goes.' : path.message);
        }
        // The chat's own file, or one its project holds; anything else is "not found".
        const row = await getAttachment(str(input.attachmentId));
        const held =
          row &&
          (row.chatId === context.chatId ||
            (await getDataStore().artifacts.getForProject(context.projectId, row.id)) !== null);
        if (!row || !held) return errorResult('No such attachment in this chat or its project.');
        const project = await getProjectRow(context.projectId);
        if (!project) return errorResult('This chat has no code project.');
        const started = await startWorkspaceTransfer(
          context.actor ?? (await whoIs(context.subject)),
          {
            artifactId: row.id,
            projectId: project.id,
            projectName: project.name,
            workspaceId: binding.ref.id,
            path: path.path,
            chatId: context.chatId,
          }
        );
        if (!started.ok) return errorResult(started.refusal.message);
        return textResult(
          `Started putting "${row.filename}" (${readableByteSize(row.sizeBytes)}) at ${path.path} in the ` +
            'background. A note in this chat says when it is there; there is nothing to wait for.'
        );
      },
    },
  ];
}
