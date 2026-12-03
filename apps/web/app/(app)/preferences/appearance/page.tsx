import React from 'react';
import { redirect } from 'next/navigation';
import { getOrgCodeThemes, getThemePrefs } from '@renkei/user-prefs';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { PreferencesSectionBody } from '../section-body';
import CodeThemesEditor from '@/components/code-themes-editor';
import ThemeForm from '../theme-form';

/** Preferences › Appearance: the theme, line numbers in code blocks, and the code themes. */
export default async function AppearancePage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/appearance`));
  const [theme, orgCodeThemes] = await Promise.all([
    getThemePrefs(session.subject, { fresh: true }),
    getOrgCodeThemes({ fresh: true }),
  ]);
  return (
    <PreferencesSectionBody
      title="Appearance"
      description="How Renkei looks on this and every other device you sign into."
    >
      <ThemeForm initial={theme} />
      <div className="mt-4">
        <CodeThemesEditor init={{ owner: 'person', person: theme, org: orgCodeThemes }} />
      </div>
    </PreferencesSectionBody>
  );
}
