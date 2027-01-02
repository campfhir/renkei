import type { ReactNode } from 'react';
import { getDataStore } from '@renkei/db';
import { hasCodeHost } from '@/lib/code/access';
import { getSessionFromCookies } from '@/lib/session';
import PreferencesFrame from './preferences-nav';

/**
 * Preferences, grouped into sections behind a sidebar inside the main
 * area (preferences-nav.tsx). Each section is its own page and reads only
 * what it shows; the pages keep their own session guards. The sidebar
 * lists Code spaces only for someone with a code host connected. Someone
 * whose email is not verified is told so above every section: it is why
 * the rest of the app is closed to them.
 */
export default async function PreferencesLayout({ children }: { children: ReactNode }) {
  const session = await getSessionFromCookies();
  const codeHost = session ? await hasCodeHost(session.subject).catch(() => false) : false;
  const verified = session
    ? await getDataStore()
        .identities.emailVerifiedAt(session.subject)
        .then((at) => at !== null)
        .catch(() => true)
    : true;
  return (
    <PreferencesFrame
      hasCodeHost={codeHost}
      permissions={session?.permissions ?? []}
      emailVerified={verified}
    >
      {children}
    </PreferencesFrame>
  );
}
