import { redirect } from 'next/navigation';
import { sandboxWorkspacesEnabled } from '@renkei/sandbox-client';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { codeSpaceProviderAccess } from '@/lib/code/access';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import NewCodeSpace from '../_components/new-code-space';

/**
 * invariant: without a connection on at least one host that carries what a
 * space runs on (lib/code/access.ts), the person is sent back to the Code
 * page, which says what to connect.
 */
export default async function NewCodeSpacePage() {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/code/new`));
  if (!(await sandboxWorkspacesEnabled())) redirect(`/code`);
  const access = await codeSpaceProviderAccess(session.subject);
  const bitbucketConnected = access[ATLASSIAN_BITBUCKET]!.ok;
  const githubConnected = access[GITHUB]!.ok;
  if (!bitbucketConnected && !githubConnected) redirect(`/code`);
  return <NewCodeSpace bitbucketConnected={bitbucketConnected} githubConnected={githubConnected} />;
}
