/**
 * A whole chat as one Markdown document, for the chat's Export (the
 * dialog copies it, `…/chats/[chatId]/export` downloads it). Pure.
 *
 * The title, then the thread in order: each of the person's messages
 * under "Prompt" with the names of the files sent with it, each reply
 * under "Reply". A reply is what its Copy gives (copy-text.ts): the prose
 * alone, or with `toolCalls` each call's name, input and result between
 * the prose. Thinking is never exported, and neither are the rows the
 * thread draws no bubble for (a nudge, a note, a card's decision).
 */

import { promptText, replyCopyText, type CopyOptions } from './copy-text';
import { segment, type ToolResult } from './segment';
import type { ChatMessageView } from './views';

const UNTITLED = 'Untitled chat';

export function chatMarkdown(
  title: string | null,
  messages: ChatMessageView[],
  options: CopyOptions = {}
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
    const text = replyText(reply, results, options);
    if (text) sections.push(`## Reply\n\n${text}`);
    reply = [];
  };
  for (const message of messages) {
    if (message.kind !== 'prompt') {
      reply.push(message);
      continue;
    }
    endReply();
    const files = message.attachments.map((file) => file.filename);
    const text = [promptText(message), files.length > 0 ? `Attached: ${files.join(', ')}` : '']
      .filter(Boolean)
      .join('\n\n');
    if (text) sections.push(`## Prompt\n\n${text}`);
  }
  endReply();
  return `${sections.join('\n\n')}\n`;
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
