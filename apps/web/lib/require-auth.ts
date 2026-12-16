/**
 * why: a page calls this at the start, before any rendering or async data
 * fetching, so the auth check happens in the function body before React
 * evaluates components, not in a server action after rendering starts.
 */

import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';

export async function requireAuth(returnUrl: string) {
  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(returnUrl));
  }
  return session;
}
