/**
 * The app's key set: the public half of every key it signs with as a
 * client of another service (lib/message-service/keys.ts), for that
 * service to check a signature against. Public by its purpose, and it
 * holds nothing private.
 *
 *   GET → { keys: [JWK, …] }   (RFC 7517)
 */

import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { publishedKeySet } from '@/lib/message-service/keys';

export async function GET(): Promise<NextResponse> {
  try {
    return NextResponse.json(await publishedKeySet(), {
      headers: { 'Cache-Control': 'public, max-age=300' },
    });
  } catch (error) {
    logger.error('the key set was asked for, but the keys could not be read; it got a 500', {
      component: 'api/auth/jwks',
      error,
    });
    return NextResponse.json({ error: 'Could not read the keys' }, { status: 500 });
  }
}
