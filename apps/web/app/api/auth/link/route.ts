/**
 * Link another account to the person who is signed in, from Preferences.
 *
 *   POST (form) provider=microsoft|google|github → off to the provider
 *
 * A form post, so another site cannot start it with this person's
 * session; on a recent sign-in, as every change to how someone signs in.
 * It marks the browser and hands over to the provider's ordinary start
 * (../sign-in/[provider]), whose answer becomes one more login of this
 * person (lib/sign-in/linking.ts).
 */

import { NextRequest, NextResponse } from 'next/server';
import { signedInRecently } from '@/lib/access';
import { getOrigin } from '@/lib/get-origin';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { getSessionFromRequest } from '@/lib/session';
import { linkedUrl, LINK_RETURN_PATH, setLinkIntent } from '@/lib/sign-in/linking';
import { isExternalProvider, PROVIDER_LABELS } from '@/lib/sign-in/providers';
import { offeredSignInProviders } from '@/lib/sign-in/registrations';
import { reauthenticateHref } from '@/lib/reauthenticate';
import { providerSignInUrl, signInPageUrl } from '@/lib/sign-in-url';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const origin = await getOrigin(request);
  if (!origin.ok) return NextResponse.json({ error: 'Config error' }, { status: 500 });
  const to = (path: string) => NextResponse.redirect(new URL(path, origin.val), 303);

  const session = await getSessionFromRequest(request);
  if (!session) return to(signInPageUrl(LINK_RETURN_PATH));
  const provider = String((await request.formData().catch(() => null))?.get('provider') ?? '');
  const offered = await offeredSignInProviders();
  if (!isExternalProvider(provider) || !offered.ok || !offered.val.includes(provider)) {
    return to(linkedUrl('unavailable'));
  }
  if (!signedInRecently(session)) {
    logger.warn(
      '{actor} tried to link a {provider} account on a sign-in older than 15 minutes; refused, nothing was linked',
      { component: 'auth/link', ...who(session), provider: PROVIDER_LABELS[provider] }
    );
    // Straight to the sign-in, and back to where Link is pressed.
    return to(reauthenticateHref(LINK_RETURN_PATH));
  }
  const response = to(providerSignInUrl(provider, LINK_RETURN_PATH));
  setLinkIntent(response, provider);
  return response;
}
