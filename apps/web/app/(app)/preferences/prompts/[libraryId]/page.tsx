import { notFound, redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveResourceAccess } from '@/lib/chat/access';
import { getLibrary, listPrompts } from '@/lib/chat/prompts';
import LibraryView from '../../../chat/_components/library-view';

/** One prompt library: its prompts, editable by editors, shareable by the owner. */
export default async function PromptLibraryPage({
  params,
}: {
  params: Promise<{ libraryId: string }>;
}) {
  const { libraryId } = await params;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/prompts/${libraryId}`));
  const access = await resolveResourceAccess(session.subject, 'prompt_library', libraryId);
  const library = access ? await getLibrary(libraryId) : null;
  if (!access || !library) notFound();
  const prompts = await listPrompts(libraryId);
  return (
    <LibraryView
      key={libraryId}
      library={{
        id: library.id,
        name: library.name,
        description: library.description,
        scope: library.scope,
        role: access.role,
      }}
      prompts={prompts.map((prompt) => ({
        id: prompt.id,
        title: prompt.title,
        body: prompt.body,
        updatedAt: prompt.updatedAt.toISOString(),
      }))}
    />
  );
}
