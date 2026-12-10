/**
 * Which version the renkei command's builds here are, and each one's
 * SHA-256 (lib/cli/downloads.ts). The command asks at most once a day to
 * offer `renkei update`, and `renkei update` asks before it downloads.
 * No session: the answer is the same for everybody and holds nothing of
 * this organization.
 */

import { NextResponse } from 'next/server';
import { cliRelease } from '@/lib/cli/downloads';

export async function GET(): Promise<Response> {
  return NextResponse.json(await cliRelease(), { headers: { 'cache-control': 'no-cache' } });
}
