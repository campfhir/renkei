import React from 'react';
import { redirect } from 'next/navigation';
import { getOrgAppThemes, getOrgCodeThemes, getThemePrefs } from '@renkei/user-prefs';
import { hasCodeHost } from '@/lib/code/access';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import CodeThemesEditor from '@/components/code-themes-editor';
import { PreferencesSectionBody } from '../section-body';
import ThemeForm from '../theme-form';

/**
 * Preferences › Appearance: light or dark, the app theme, and line numbers
 * in code blocks. The themes code is drawn in are picked under Code
 * spaces; someone with no code host is not offered that section, and a
 * chat's replies carry code too, so they pick them here.
 */
export default async function AppearancePage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/appearance`));
  const [theme, org, orgCodeThemes, codeHost] = await Promise.all([
    getThemePrefs(session.subject, { fresh: true }),
    getOrgAppThemes({ fresh: true }),
    getOrgCodeThemes({ fresh: true }),
    hasCodeHost(session.subject).catch(() => false),
  ]);
  return (
    <PreferencesSectionBody
      title="Appearance"
      description="How Renkei looks on this and every other device you sign into."
    >
      <ThemeForm initial={theme} org={org} />
      {codeHost ? null : (
        <CodeThemesEditor init={{ owner: 'person', person: theme, org: orgCodeThemes }} />
      )}
    </PreferencesSectionBody>
  );
}
