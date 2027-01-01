import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSessionAnywhere, getSessionFromCookies } from '@/lib/session';
import { landingFor, mayUse } from '@/lib/areas';
import { SUPER_ADMIN_SUBJECT } from '@/lib/super-admin';
import { ROLE_OPERATOR } from '@/lib/access';
import { getIdentityDisplay } from '@/lib/identity';
import { signInUrl } from '@/lib/sign-in-url';
import { PATHNAME_HEADER, safeReturnPath } from '@/lib/return-path';
import {
  getCoachMarkPrefs,
  getNotificationPrefs,
  getOrgAppThemes,
  getOrgCodeThemes,
  getThemePrefs,
  pageCodeThemes,
  resolveAppLook,
} from '@renkei/user-prefs';
import { getOrgSettings } from '@renkei/settings';
import { chatSidebarActiveSince, loadChatSidebar } from '@/lib/chat/sidebar';
import { listCoachMarkProgress } from '@/lib/coach-marks/store';
import CoachMarkProvider from '@/components/coach-marks/provider';
import { NotificationCenter } from '@/components/notification-center';
import NotificationCorner from '@/components/notification-corner';
import ConnectedNotice from '@/components/connected-notice';
import DesktopNotifications from '@/components/desktop-notifications';
import KeyGuard from '@/components/key-guard';
import ClientErrorReporter from '@/components/client-error-reporter';
import ThemeScript from '@/components/theme-script';
import ThemeSync from '@/components/theme-sync';
import AppThemeStyle from '@/components/app-theme-style';
import CodeThemesProvider from '@/components/code-themes-provider';
import { CodeLineNumbersProvider } from '@/components/code-display-context';
import { UploadQueueProvider } from '@/components/uploads/upload-queue';
import { AssistantDockProvider } from '@/components/assistant-dock/assistant-dock';
import { getVersionInfo } from '@/lib/version-info';
import AppNav from './nav';
import { hasCodeHost } from '@/lib/code/access';
import { canSeeBatchJobs } from '@/lib/batch-jobs/access';
import { PhotosProvider } from '@/components/photos';
import { photoIndex } from '@/lib/photos/store';
import PreferencesSync from './preferences-sync';

/**
 * Overrides the root layout's `<link rel="manifest">` (app/manifest.ts,
 * `start_url: '/'`) with one scoped to this tenant. Installing the PWA from
 * inside a tenant and launching it from the home screen icon has to land
 * back on `/[slug]`, not on "/" — "/" is the tenant-less sign-in form and
 * never checks a session cookie, so landing there always looks signed out
 * even when this tenant's session is still perfectly valid.
 */
export async function generateMetadata(): Promise<Metadata> {
  return { manifest: `/api/manifest` };
}

/**
 * The shell every tenant page shares: top bar, the menu (a column beside
 * the page on a wide screen, a drawer below it), sign-out.
 *
 * Resolves the slug once and passes ids down through the nav; pages resolve it
 * again for their own data — cheap, and it keeps each page correct when
 * rendered in isolation.
 *
 * This is also where a signed-out visitor is turned away, and the reason it
 * has to be here rather than only in the pages: every page sits behind its
 * own loading.tsx, which is a Suspense boundary, so by the time a page's
 * guard runs the shell around it — nav, skeleton — has already streamed to
 * the browser. The redirect then arrives as a client-side hop, and what the
 * person sees is a flash of the app before the sign-in page. The layout
 * sits above that boundary: a redirect thrown here is a plain 307 and
 * nothing renders first. Every `/*` page requires a session, so
 * there is no allowlist to keep.
 *
 * The pages keep their own guards regardless. A layout does not re-render
 * on a client-side navigation, so a session that expires between two
 * pages is caught by the page, not here — lib/route-auth-coverage.test.ts
 * holds every page to that.
 */
export default async function TenantLayout({ children }: { children: ReactNode }) {
  const session = await getSessionFromCookies();
  if (!session) {
    // Signed in, but this page is outside the areas they were given: to a
    // page of theirs, not to a sign-in that would bring them back here.
    const held = await getSessionAnywhere();
    if (held) redirect(landingFor(held.areas));
    // Back to the page they asked for, query and all — the proxy put it on
    // the request. Without it (the proxy's own error path), the home page.
    const requested = safeReturnPath((await headers()).get(PATHNAME_HEADER));
    redirect(signInUrl(requested ?? `/`));
  }
  const isOperator = session.roles.includes(ROLE_OPERATOR);

  // The nav shows a person, not an OIDC subject: the identity spine has the
  // display name and email recorded at sign-in. The subject is the fallback
  // for a session recorded before the spine existed.
  // Independent reads, side by side: this shell renders on every page,
  // and each of these awaited in turn was a round trip the page waited
  // on before its own data could start.
  // The org's switch for the tours (the escape hatch) — off, the engine
  // mounts inert and the Tutorials door goes away. A settings read that
  // fails reads as on: the switch is for a misbehaving tour, not a
  // misbehaving database.
  // The menu carries the person's chats on every page, and the coach-mark
  // engine needs to know which tours this person has already settled.
  // A chat list that cannot be read leaves the menu without chats, as it
  // always has when the database is down. Code is offered to someone with
  // Bitbucket or GitHub connected; a read that fails leaves it out.
  const [
    identity,
    prefs,
    theme,
    coachMarks,
    orgSettings,
    orgCodeThemes,
    orgAppThemes,
    chats,
    coachMarkProgress,
    photos,
    codeHost,
    seesBatchJobs,
  ] = await Promise.all([
    getIdentityDisplay(session.subject),
    getNotificationPrefs(session.subject, { fresh: true }),
    getThemePrefs(session.subject, { fresh: true }),
    getCoachMarkPrefs(session.subject, { fresh: true }),
    getOrgSettings(),
    getOrgCodeThemes(),
    getOrgAppThemes(),
    // Someone without Chat has no chats to list: the menu leaves the list out.
    mayUse(session.areas, '/chat')
      ? loadChatSidebar(session.subject, { since: chatSidebarActiveSince() }).catch(() => null)
      : null,
    listCoachMarkProgress(session.subject),
    photoIndex(),
    hasCodeHost(session.subject).catch(() => false),
    canSeeBatchJobs(session).catch(() => false),
  ]);
  const userName = identity?.displayName ?? identity?.email ?? session.subject;
  const coachMarksEnabled = orgSettings.ok ? orgSettings.val.coachMarksEnabled : true;

  const version = getVersionInfo();

  /*
    The notification centre wraps the nav AND the page, because both read
    the same poll: the nav wants the unread count, the toast stack wants
    what has arrived since this tab opened. One poller, two readers.

    ThemeScript has to be the very first thing this layout renders — see
    its own comment. ThemeSync follows it: it is what guarantees
    `data-theme` exists when the script never ran (a client-side mount of
    this layout). AppThemeStyle draws the person's app theme (their pick,
    else the organization's default) and stands before anything visible
    for the same reason: no page is painted in another theme first.
  */
  return (
    <PhotosProvider photos={photos}>
      <CodeThemesProvider themes={pageCodeThemes(theme, orgCodeThemes)}>
        <CodeLineNumbersProvider value={theme.codeLineNumbers}>
          <ThemeScript />
          <AppThemeStyle look={resolveAppLook(orgAppThemes, theme)} />
          <ThemeSync mode={theme.mode} />
          {/* A preference changed outside its own form (the chat's model, another
          tab): this shell is rendered again, which is what carries the new
          theme, code themes and gutter into the providers above. */}
          <PreferencesSync />
          <ClientErrorReporter />
          <NotificationCenter>
            {/* Uploads outlive the dialog they start from (upload-queue.tsx):
            the queue sits above every page so a navigation inside the app
            leaves them running. */}
            <UploadQueueProvider>
              <div className="min-h-screen bg-gray-50 text-gray-900 lg:pr-(--doc-panel,0px) dark:bg-black dark:text-gray-100">
                {/* The person's encryption key, kept connected from this browser
              (docs/delegate-key-design.md); its banners sit above the nav. */}
                {/* The super admin keeps nothing a key would open: no chats, no connectors. */}
                {session.subject !== SUPER_ADMIN_SUBJECT && (
                  <KeyGuard account={identity?.email ?? identity?.displayName ?? null} />
                )}
                {/* The nav frames the page: it owns the <main> so the menu column can
              stand beside it on a wide screen. */}
                {/* The coach marks wrap the nav AND the page: a tour spotlights
              both, and walks across pages without unmounting. */}
                <CoachMarkProvider
                  isOperator={isOperator}
                  enabled={coachMarksEnabled}
                  autoStart={coachMarks.autoStart}
                  progress={coachMarkProgress}
                >
                  {/* A page's assistant floats above everything, in one dock
                (components/assistant-dock); it draws only while a page
                has put one in it. */}
                  <AssistantDockProvider>
                    <AppNav
                      userSubject={session.subject}
                      userName={userName}
                      userEmail={identity?.email ?? null}
                      isOperator={isOperator}
                      hasCodeHost={codeHost}
                      seesBatchJobs={seesBatchJobs}
                      areas={session.areas}
                      chats={chats}
                      version={version}
                    >
                      {children}
                    </AppNav>
                  </AssistantDockProvider>
                </CoachMarkProvider>
                <ConnectedNotice />
                <NotificationCorner
                  corner={prefs?.toastCorner ?? 'bottom-right'}
                  toastsEnabled={prefs?.toastsEnabled ?? false}
                />
                {/* Renders nothing — it only turns arrivals into OS banners while the
              tab is in the background, and only for somebody whose browser has
              granted permission. The opt-in it checks lives in this browser's
              localStorage, not here — see desktop-notifications.tsx. */}
                <DesktopNotifications />
              </div>
            </UploadQueueProvider>
          </NotificationCenter>
        </CodeLineNumbersProvider>
      </CodeThemesProvider>
    </PhotosProvider>
  );
}
