import type { NextRequest } from 'next/server';

/** invariant: empty when there is no `Authorization: Bearer …`. */
export function bearerOf(request: NextRequest): string {
  const auth = request.headers.get('authorization') ?? '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}
