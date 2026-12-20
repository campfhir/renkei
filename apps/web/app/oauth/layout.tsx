import type { ReactNode } from 'react';
import { getOrgAppThemes, resolveAppLook } from '@renkei/user-prefs';
import AppThemeStyle from '@/components/app-theme-style';

/**
 * A page outside the app's shell has nobody's preferences to read: it is
 * drawn in the organization's default theme, font and spacing.
 */
export default async function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      <AppThemeStyle look={resolveAppLook(await getOrgAppThemes(), null)} />
      {children}
    </>
  );
}
