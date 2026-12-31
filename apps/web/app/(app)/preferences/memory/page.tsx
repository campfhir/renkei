import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { readUserMemory } from '@/lib/chat/user-memory';
import MemoryIndex from '../../chat/_components/memory-index';

/** Preferences › Memory: what chats have kept about the person, to edit or forget. */
export default async function MemoryPage() {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/memory`));
  const memory = await readUserMemory(session.subject, {
    maxEntries: 300,
  });
  return (
    <MemoryIndex
      initialSummary={memory.summary}
      initialEntries={memory.entries.map((entry) => ({
        id: entry.id,
        content: entry.content,
        chatId: entry.chatId,
        createdAt: entry.createdAt.toISOString(),
      }))}
    />
  );
}
