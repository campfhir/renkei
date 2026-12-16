import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { sandboxWorkspacesEnabled } from '@renkei/sandbox-client';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { loadChatSidebar } from '@/lib/chat/sidebar';
import { codeSpaceProviderAccess, codeSpaceAccessMessage } from '@/lib/code/access';
import { describeSpacesFromReadme } from '@/lib/code/describe-spaces';
import CodeIndex from './_components/code-index';
import { codeIndexQuery, codeIndexView } from './_components/code-index.model';

/**
 * why: the page is there for everyone, so the feature stays discoverable.
 * Making a space waits on a Bitbucket or GitHub connection that carries what
 * one runs on (lib/code/access.ts); until then the page says what to connect.
 */
export default async function CodePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/code`));
  const query = codeIndexQuery(await searchParams);
  const [sidebar, access] = await Promise.all([
    loadChatSidebar(session.subject),
    codeSpaceProviderAccess(session.subject),
  ]);
  const bitbucketAccess = access[ATLASSIAN_BITBUCKET]!;
  const githubAccess = access[GITHUB]!;
  const canCreate = bitbucketAccess.ok || githubAccess.ok;
  // why: neither host is ready, so point at whichever is further along:
  // already connected but missing a capability beats "connect it at all".
  const accessNotice = canCreate
    ? null
    : ((bitbucketAccess.connected
        ? codeSpaceAccessMessage(bitbucketAccess, ATLASSIAN_BITBUCKET)
        : null) ??
      (githubAccess.connected ? codeSpaceAccessMessage(githubAccess, GITHUB) : null) ??
      `${codeSpaceAccessMessage(bitbucketAccess, ATLASSIAN_BITBUCKET)} Or connect GitHub instead.`);
  // why: a space of mine with no description gets one from its README after
  // the response, so it shows from the next visit.
  const undescribed = sidebar.code.spaces.filter(
    (space) => space.role === 'owner' && !space.description && space.repoFullName
  );
  if (undescribed.length > 0) {
    const subject = session.subject;
    after(async () => {
      await describeSpacesFromReadme(subject, undescribed);
    });
  }
  return (
    <CodeIndex
      spaces={sidebar.code.spaces}
      query={query}
      view={codeIndexView(sidebar.code.spaces, query)}
      enabled={await sandboxWorkspacesEnabled()}
      canCreate={canCreate}
      accessNotice={accessNotice}
    />
  );
}
