/**
 * why: no session, because the answer is the same for everybody and holds
 * nothing of this organization.
 */

import { NextResponse } from 'next/server';
import { cliRelease } from '@/lib/cli/downloads';

export async function GET(): Promise<Response> {
  return NextResponse.json(await cliRelease(), { headers: { 'cache-control': 'no-cache' } });
}
