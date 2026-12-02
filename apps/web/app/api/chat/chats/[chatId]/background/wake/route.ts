/**
 * Wake now: the person ends their chat's sleep early (lib/chat/tasks/
 * wake.ts). The chat is woken as it would have been at its time, with a
 * note saying who woke it. Owner only — a viewer of a shared chat sees
 * the sleep, and wakes nothing. While a reply is under way the sleep
 * stays as it is and the answer says so.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { getChatForOwner } from '@/lib/chat/store';
import { wakeSleepNow } from '@/lib/chat/tasks/wake';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
): Promise<Response> {
  const { chatId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const chat = await getChatForOwner(session.subject, chatId);
  if (!chat) return jsonError(404, 'not-found', 'No such chat');
  const actor = who(session);
  const outcome = await wakeSleepNow(chat.id, actor.user ?? 'the person');
  const fields = { component: 'chat/tasks', ...actor, chatId: chat.id };
  if (outcome === 'woken') {
    logger.info('{actor} woke their sleeping chat early; a note turn was opened', fields);
    return NextResponse.json({ ok: true, woken: true });
  }
  if (outcome === 'not-asleep') {
    logger.info(
      '{actor} asked to wake their chat, which was not asleep; nothing was woken',
      fields
    );
    return NextResponse.json({ ok: true, woken: false });
  }
  if (outcome === 'running') {
    logger.info(
      '{actor} asked to wake their sleeping chat while a reply was under way; the sleep stays until its time',
      fields
    );
    return jsonError(
      409,
      'running',
      'The assistant is replying. The sleep stays until that reply ends.'
    );
  }
  logger.warn(
    '{actor} asked to wake their sleeping chat, but no turn could be opened; the chat stays asleep until its time',
    fields
  );
  return jsonError(
    503,
    'unavailable',
    'The chat could not be woken. It stays asleep until its time.'
  );
}
