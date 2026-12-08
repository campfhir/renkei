/** How a local turn's refusals read over HTTP, the same from each of its routes. */

import type { NextResponse } from 'next/server';
import { jsonError } from '@/lib/chat/route-support';
import { USER_MESSAGE_MAX_CHARS } from '@/lib/chat/start-turn';
import type { LocalTurnError } from './turn';

export function localTurnRefusal(error: LocalTurnError): NextResponse {
  switch (error) {
    case 'NOT_FOUND':
      return jsonError(404, 'not-found', 'No such chat or turn.');
    case 'FORBIDDEN':
      return jsonError(403, 'read-only', 'Only the owner can continue this chat.');
    case 'NOT_LOCAL':
      return jsonError(409, 'not-local', 'This chat is not in a local code project.');
    case 'EMPTY':
      return jsonError(400, 'empty', 'Write something first.');
    case 'TOO_LONG':
      return jsonError(
        413,
        'too-long',
        `Messages are limited to ${USER_MESSAGE_MAX_CHARS} characters.`
      );
    case 'ALREADY_RUNNING':
      return jsonError(409, 'turn-running', 'A turn is already in progress in this chat.');
    case 'TOO_MANY_RUNNING':
      return jsonError(
        429,
        'too-many-running',
        'Several of your replies are still running; wait for one to finish.'
      );
    case 'NOT_RUNNING':
      return jsonError(409, 'turn-ended', 'This turn has already ended.');
    case 'CONTENT_KEY':
      return jsonError(500, 'content-key', 'The content encryption key is not configured.');
  }
}
