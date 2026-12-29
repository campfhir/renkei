/**
 * A person's thumbs up or down on a chat reply.
 *
 *   GET    ?chatId=            their own ratings in a chat, by turn
 *   PUT    { chatId, turnKey, rating, … }   rate, or change a rating
 *   DELETE ?chatId=&turnKey=   take one back
 *
 * Anyone who can read the chat may rate a reply in it. The rating goes to
 * the administrators with what is content-free (which reply, which model,
 * which tools); the reply and the question go only when the person said so.
 * Nobody is told of each one: see the hourly digest (@renkei/notifications).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { resolveChatAccess } from '@/lib/chat/access';
import { chatIdOf, parseRating } from '@/lib/reports/shape';

export async function GET(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const chatId = chatIdOf(new URL(request.url).searchParams.get('chatId'));
  if (!chatId) return jsonError(400, 'bad-request', 'Which chat is not said.');
  const ratings = await getDataStore().reports.ratingsOf(ready.context.session.subject, chatId);
  return NextResponse.json({ ratings });
}

export async function PUT(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const parsed = parseRating(await readJsonBody(request));
  if (!parsed.ok) return jsonError(400, 'bad-request', parsed.error);
  if (!(await resolveChatAccess(session.subject, parsed.value.chatId))) {
    return jsonError(404, 'not-found', 'No such chat');
  }
  const saved = await getDataStore().reports.rate({
    subject: session.subject,
    ...parsed.value,
    now: new Date(),
  });
  return NextResponse.json({ id: saved.id, rating: saved.rating });
}

export async function DELETE(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const params = new URL(request.url).searchParams;
  const chatId = chatIdOf(params.get('chatId'));
  const turnKey = params.get('turnKey')?.trim() ?? '';
  if (!chatId || !turnKey) return jsonError(400, 'bad-request', 'Which reply is not said.');
  const removed = await getDataStore().reports.unrate(
    ready.context.session.subject,
    chatId,
    turnKey
  );
  return NextResponse.json({ removed });
}
