/**
 * The composer's queue, kept server-side (`chat_queued_sends`): messages
 * (and compaction requests) held behind a running turn. The page rewrites
 * the whole list on every change and reads it back with the chat, so a
 * reload or a second tab sees what is still waiting.
 */

import { getDataStore } from '@renkei/db';
import type { AttachmentView, QueuedSend } from './views';
import { recordOrNull } from '@renkei/guards';
import { isUuid } from '@/lib/uuid';

const MAX_ITEMS = 50;
const MAX_TEXT_CHARS = 200_000;
const MAX_ATTACHMENTS = 50;

function parseAttachment(value: unknown): AttachmentView | null {
  const v = recordOrNull(value);
  if (!v) return null;
  if (
    typeof v.id !== 'string' ||
    typeof v.filename !== 'string' ||
    typeof v.contentType !== 'string' ||
    typeof v.sizeBytes !== 'number' ||
    typeof v.extractStatus !== 'string'
  ) {
    return null;
  }
  return {
    id: v.id,
    filename: v.filename,
    contentType: v.contentType,
    sizeBytes: v.sizeBytes,
    extractStatus: v.extractStatus,
  };
}

/** The queue a request or a stored row describes, or null when any item is malformed. */
export function parseQueue(value: unknown): QueuedSend[] | null {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return null;
  const queue: QueuedSend[] = [];
  for (const raw of value) {
    const item = recordOrNull(raw);
    if (!item) return null;
    if (typeof item.id !== 'number' || !Number.isSafeInteger(item.id)) return null;
    const from = {
      ...(item.from === 'machine' ? { from: 'machine' as const } : {}),
      ...(typeof item.sendId === 'string' && isUuid(item.sendId) ? { sendId: item.sendId } : {}),
    };
    if (item.kind === 'compact') {
      queue.push({ id: item.id, kind: 'compact', ...from });
      continue;
    }
    const input = recordOrNull(item.input);
    if (item.kind !== 'message' || !input) return null;
    if (typeof input.text !== 'string' || input.text.length > MAX_TEXT_CHARS) return null;
    if (!Array.isArray(input.attachments) || input.attachments.length > MAX_ATTACHMENTS) {
      return null;
    }
    const attachments: AttachmentView[] = [];
    for (const attachment of input.attachments) {
      const parsed = parseAttachment(attachment);
      if (!parsed) return null;
      attachments.push(parsed);
    }
    queue.push({
      id: item.id,
      kind: 'message',
      input: { text: input.text, attachments, ...(input.voice === true ? { voice: true } : {}) },
      ...from,
    });
  }
  return queue;
}

export async function loadQueuedSends(chatId: string): Promise<QueuedSend[]> {
  return parseQueue(await getDataStore().chatThreads.getQueue(chatId)) ?? [];
}

export async function saveQueuedSends(chatId: string, queue: QueuedSend[]): Promise<void> {
  if (queue.length === 0) {
    await getDataStore().chatThreads.deleteQueue(chatId);
    return;
  }
  await getDataStore().chatThreads.saveQueue(chatId, queue);
}
