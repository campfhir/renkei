import React from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import CliSignIn from './sign-in';

export const metadata: Metadata = { title: 'Sign in the Renkei CLI' };

export default async function CliSignInPage({
  params,
}: {
  params: Promise<{ signInId: string }>;
}): Promise<React.ReactNode> {
  const { signInId } = await params;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/cli/sign-in/${signInId}`));
  return <CliSignIn signInId={signInId} />;
}
