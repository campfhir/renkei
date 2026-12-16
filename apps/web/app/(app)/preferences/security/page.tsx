import React from 'react';
import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { keyStatusView } from '@/lib/keys/status';
import { PreferencesSectionBody } from '../section-body';
import EncryptionKeySection from '../encryption-key-section';
import { cardClass } from '@renkei/ui';

export default async function SecurityPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/security`));
  // why: the delegate answers; unreachable, and there is nothing to show.
  const keyStatus = await keyStatusView(session);
  return (
    <PreferencesSectionBody
      title="Security"
      description="The key that keeps your chats and your bots’ credentials sealed."
    >
      {keyStatus ? (
        <EncryptionKeySection initial={keyStatus} />
      ) : (
        <p className={`${cardClass()} text-sm text-gray-600 dark:text-gray-400`}>
          Your key&rsquo;s status could not be read right now. Try again in a moment.
        </p>
      )}
    </PreferencesSectionBody>
  );
}
