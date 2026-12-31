import type { ReactNode } from 'react';
import { hasCodeHost } from '@/lib/code/access';
import { getSessionFromCookies } from '@/lib/session';
import PreferencesFrame from './preferences-nav';

/**
 * Preferences, grouped into sections behind a sidebar inside the main
 * area (preferences-nav.tsx). Each section is its own page and reads only
 * what it shows; the pages keep their own session guards. The sidebar
 * lists Code spaces only for someone with a code host connected.
 */
export default async function PreferencesLayout({ children }: { children: ReactNode }) {
  const session = await getSessionFromCookies();
  const codeHost = session ? await hasCodeHost(session.subject).catch(() => false) : false;
  return <PreferencesFrame hasCodeHost={codeHost}>{children}</PreferencesFrame>;
}
