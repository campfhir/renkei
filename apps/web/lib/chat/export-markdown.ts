/**
 * A whole chat as one Markdown document, for Copy chat and Download chat in the chat's
 * Share dialog, served by `…/chats/[chatId]/export`. Pure.
 *
 * The title, then the thread in order: each of the person's messages
 * under "Prompt" with the files sent with it, each reply under "Reply"
 * with the files and pictures it made. A reply is what its Copy gives
 * (copy-text.ts): the prose alone, or with `toolCalls` each call's name,
 * input and result between the prose. Thinking is never exported, and
 * neither are the rows the thread draws no bubble for (a nudge, a note,
 * a card's decision).
 *
 * A file is a link to its download in the app, by name — never its
 * bytes or its text: Markdown is text, and whoever opens the link is
 * asked who they are like anyone else. Without `origin` (nowhere to link
 * to) a file is its name alone.
 */

import { promptText, replyCopyText, type CopyOptions } from './copy-text';
import { segment, type ToolResult } from './segment';
import type { AttachmentView, ChatMessageView } from './views';

const UNTITLED = 'Untitled chat';

export interface ExportOptions extends CopyOptions {
  /** The files tools made in the chat (`ChatView.artifacts`), each with the row that carried it. */
  artifacts?: AttachmentView[];
  /** The app's address, for the links: `https://renkei.example.com`. */
  origin?: string;
}

export function chatMarkdown(
  title: string | null,
  messages: ChatMessageView[],
  options: ExportOptions = {}
): string {
  const results = new Map<string, ToolResult>();
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool_result') results.set(block.toolUseId, block);
    }
  }
  const sections = [`# ${title?.trim() || UNTITLED}`];
  let reply: ChatMessageView[] = [];
  const endReply = () => {
    const made = (options.artifacts ?? []).filter((file) =>
      reply.some((row) => row.id === file.messageId)
    );
    const text = [replyText(reply, results, options), fileLine('Files', made, options.origin)]
      .filter(Boolean)
      .join('\n\n');
    if (text) sections.push(`## Reply\n\n${text}`);
    reply = [];
  };
  for (const message of messages) {
    if (message.kind !== 'prompt') {
      reply.push(message);
      continue;
    }
    endReply();
    const text = [promptText(message), fileLine('Attached', message.attachments, options.origin)]
      .filter(Boolean)
      .join('\n\n');
    if (text) sections.push(`## Prompt\n\n${text}`);
  }
  endReply();
  return `${sections.join('\n\n')}\n`;
}

/** "Attached: [a.pdf](…), [b.png](…)", or nothing without files. */
function fileLine(label: string, files: AttachmentView[], origin: string | undefined): string {
  if (files.length === 0) return '';
  const names = files.map((file) => {
    const name = file.filename.replace(/[[\]\\]/g, '\\$&');
    return origin ? `[${name}](${origin}/api/chat/attachments/${file.id})` : name;
  });
  return `${label}: ${names.join(', ')}`;
}

function replyText(
  rows: ChatMessageView[],
  results: Map<string, ToolResult>,
  options: CopyOptions
): string {
  const pieces = [replyCopyText(segment(rows, results), options)];
  // A reply that failed says why where it stopped, as the thread does.
  for (const row of rows) {
    if (row.status === 'failed' && row.error) pieces.push(`_The reply failed: ${row.error}_`);
  }
  return pieces.filter(Boolean).join('\n\n');
}

/** The file's name: the chat's title, without what a file name cannot hold. */
export function exportFilename(title: string | null): string {
  const base = (title ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
    .trim();
  return `${base || UNTITLED}.md`;
}
