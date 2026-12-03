import type { NextRequest } from 'next/server';

/** The slot's token from `Authorization: Bearer …`; empty when there is none. */
export function bearerOf(request: NextRequest): string {
  const auth = request.headers.get('authorization') ?? '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}
