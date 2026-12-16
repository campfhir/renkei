import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { ROLE_OPERATOR } from '@/lib/access';
import { getIdentityDisplay } from '@/lib/identity';
import { signInUrl } from '@/lib/sign-in-url';
import { PATHNAME_HEADER, safeReturnPath } from '@/lib/return-path';
import {
  getCoachMarkPrefs,
  getNotificationPrefs,
  getOrgCodeThemes,
  getThemePrefs,
  pageCodeThemes,
} from '@renkei/user-prefs';
import { getOrgSettings } from '@renkei/settings';
import { chatSidebarActiveSince, loadChatSidebar } from '@/lib/chat/sidebar';
import { listCoachMarkProgress } from '@/lib/coach-marks/store';
import CoachMarkProvider from '@/components/coach-marks/provider';
import { NotificationCenter } from '@/components/notification-center';
import NotificationCorner from '@/components/notification-corner';
import DesktopNotifications from '@/components/desktop-notifications';
import KeyGuard from '@/components/key-guard';
import ClientErrorReporter from '@/components/client-error-reporter';
import ThemeScript from '@/components/theme-script';
import ThemeSync from '@/components/theme-sync';
import CodeThemesProvider from '@/components/code-themes-provider';
import { CodeLineNumbersProvider } from '@/components/code-display-context';
import { UploadQueueProvider } from '@/components/uploads/upload-queue';
import { AssistantDockProvider } from '@/components/assistant-dock/assistant-dock';
import { getVersionInfo } from '@/lib/version-info';
import AppNav from './nav';
import { hasCodeHost } from '@/lib/code/access';
import { PhotosProvider } from '@/components/photos';
import { photoIndex } from '@/lib/photos/store';
import PreferencesSync from './preferences-sync';

/**
 * why: installing the PWA from inside a tenant and launching it from the home
 * screen icon has to land back on `/[slug]`, not on "/". "/" is the tenant-less
 * sign-in form and never checks a session cookie, so landing there always looks
 * signed out even when this tenant's session is still valid. Hence a manifest
 * scoped to this tenant over the root layout's (app/manifest.ts, `start_url:
 * '/'`).
 */
export async function generateMetadata(): Promise<Metadata> {
  return { manifest: `/api/manifest` };
}

/**
 * why: a signed-out visitor is turned away here and not only in the pages.
 * Every page sits behind its own loading.tsx, a Suspense boundary, so by the
 * time a page's guard runs the shell around it (nav, skeleton) has already
 * streamed to the browser. The redirect then arrives as a client-side hop, and
 * the person sees a flash of the app before the sign-in page. The layout sits
 * above that boundary: a redirect thrown here is a plain 307 and nothing
 * renders first. Every page under it requires a session, so there is no
 * allowlist to keep.
 *
 * invariant: the pages keep their own guards. A layout does not re-render on a
 * client-side navigation, so a session that expires between two pages is caught
 * by the page, not here. lib/route-auth-coverage.test.ts holds every page to
 * that.
 */
export default async function TenantLayout({ children }: { children: ReactNode }) {
  const session = await getSessionFromCookies();
  if (!session) {
    // why: back to the page they asked for, query and all; the proxy put it on
    // the request. Without it (the proxy's own error path), the home page.
    const requested = safeReturnPath((await headers()).get(PATHNAME_HEADER));
    redirect(signInUrl(requested ?? `/`));
  }
  const isOperator = session.roles.includes(ROLE_OPERATOR);

  // why: independent reads, side by side. This shell renders on every page, and
  // each of these awaited in turn was a round trip the page waited on before
  // its own data could start.
  //
  // invariant: a settings read that fails reads as tours on: the org's switch
  // is for a misbehaving tour, not a misbehaving database. A chat list that
  // cannot be read leaves the menu without chats, and a code-host read that
  // fails leaves Code out. The subject is the name's fallback for a session
  // recorded before the identity spine existed.
  const [
    identity,
    prefs,
    theme,
    coachMarks,
    orgSettings,
    orgCodeThemes,
    chats,
    coachMarkProgress,
    photos,
    codeHost,
  ] = await Promise.all([
    getIdentityDisplay(session.subject),
    getNotificationPrefs(session.subject, { fresh: true }),
    getThemePrefs(session.subject, { fresh: true }),
    getCoachMarkPrefs(session.subject, { fresh: true }),
    getOrgSettings(),
    getOrgCodeThemes(),
    loadChatSidebar(session.subject, { since: chatSidebarActiveSince() }).catch(() => null),
    listCoachMarkProgress(session.subject),
    photoIndex(),
    hasCodeHost(session.subject).catch(() => false),
  ]);
  const userName = identity?.displayName ?? identity?.email ?? session.subject;
  const coachMarksEnabled = orgSettings.ok ? orgSettings.val.coachMarksEnabled : true;

  const version = getVersionInfo();

  /*
   * why: the notification centre wraps the nav and the page because both read
   * the same poll: the nav wants the unread count, the toast stack wants what
   * has arrived since this tab opened. One poller, two readers.
   *
   * invariant: ThemeScript is the very first thing this layout renders (see its
   * own comment). ThemeSync follows it: it is what guarantees `data-theme`
   * exists when the script never ran (a client-side mount of this layout).
   */
  return (
    <PhotosProvider photos={photos}>
      <CodeThemesProvider themes={pageCodeThemes(theme, orgCodeThemes)}>
        <CodeLineNumbersProvider value={theme.codeLineNumbers}>
          <ThemeScript />
          <ThemeSync mode={theme.mode} />
          {/*
           * why: when a preference changes outside its own form (the chat's
           * model, another tab), this shell is rendered again, which is what
           * carries the new theme, code themes and gutter into the providers
           * above.
           */}
          <PreferencesSync />
          <ClientErrorReporter />
          <NotificationCenter>
            {/*
             * why: uploads outlive the dialog they start from. The queue sits
             * above every page so a navigation inside the app leaves them
             * running.
             */}
            <UploadQueueProvider>
              <div className="min-h-screen bg-gray-50 text-gray-900 dark:bg-black dark:text-gray-100">
                <KeyGuard />
                {/*
                 * why: the nav owns the <main> so the menu column can stand
                 * beside it on a wide screen.
                 */}
                {/*
                 * why: the coach marks wrap the nav and the page: a tour
                 * spotlights both, and walks across pages without unmounting.
                 */}
                <CoachMarkProvider
                  isOperator={isOperator}
                  enabled={coachMarksEnabled}
                  autoStart={coachMarks.autoStart}
                  progress={coachMarkProgress}
                >
                  <AssistantDockProvider>
                    <AppNav
                      userSubject={session.subject}
                      userName={userName}
                      userEmail={identity?.email ?? null}
                      isOperator={isOperator}
                      hasCodeHost={codeHost}
                      chats={chats}
                      version={version}
                    >
                      {children}
                    </AppNav>
                  </AssistantDockProvider>
                </CoachMarkProvider>
                <NotificationCorner
                  corner={prefs?.toastCorner ?? 'bottom-right'}
                  toastsEnabled={prefs?.toastsEnabled ?? false}
                />
                {/*
                 * invariant: renders nothing. The opt-in it checks lives in
                 * this browser's localStorage, not here
                 * (desktop-notifications.tsx).
                 */}
                <DesktopNotifications />
              </div>
            </UploadQueueProvider>
          </NotificationCenter>
        </CodeLineNumbersProvider>
      </CodeThemesProvider>
    </PhotosProvider>
  );
}
