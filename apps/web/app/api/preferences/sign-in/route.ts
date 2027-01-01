/**
 * How the signed-in person signs in, for Preferences › Security.
 *
 *   GET → { methods, linkable }
 *
 * `methods` is their logins, whether one is a password, and the second
 * step beside it; `linkable` the providers they could link an account of.
 */

import { NextResponse } from 'next/server';
import { getSessionFromCookies } from '@/lib/session';
import { signInMethods } from '@/lib/sign-in/methods';
import { offeredSignInProviders } from '@/lib/sign-in/registrations';

export async function GET(): Promise<NextResponse> {
  const session = await getSessionFromCookies();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const offered = await offeredSignInProviders();
  return NextResponse.json({
    methods: await signInMethods(session.subject),
    linkable: offered.ok ? offered.val : [],
  });
}
