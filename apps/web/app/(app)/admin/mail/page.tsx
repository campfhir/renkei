import React from 'react';
import { redirect } from 'next/navigation';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { getOrigin } from '@/lib/get-origin';
import { mailSetup } from '@/lib/message-service/setup';
import MailSetup from './mail-setup';

export const dynamic = 'force-dynamic';

/**
 * Organization › Mail: the message service the app sends mail through,
 * the keys it signs with, and a test message.
 */
export default async function MailPage(): Promise<React.ReactNode> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) redirect('/admin');
  const origin = await getOrigin();
  return (
    <div className="max-w-3xl">
      <h1 className="mb-4 text-xl font-bold">Mail</h1>
      <MailSetup
        initial={await mailSetup(origin.ok ? origin.val : '')}
        me={access.actor.email ?? ''}
      />
    </div>
  );
}
