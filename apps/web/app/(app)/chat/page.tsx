import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { listOwnedChats } from '@/lib/chat/store';

export default async function ChatIndexPage() {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/chat`));

  const [latest] = await listOwnedChats(session.subject);
  redirect(latest ? `/chat/${latest.id}` : `/chat/new`);
}
