import { notFound, redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveChatAccess } from '@/lib/chat/access';
import { loadChatView } from '@/lib/chat/chat-view';
import { listChatModelsFor } from '@/lib/chat/models';
import { tenantBlobStoreConfigured } from '@renkei/blob-store';
import { getOrgSettings } from '@renkei/settings';
import { loadVoiceAvailability } from '@/lib/voice/availability';
import ChatThread from '../_components/chat-thread';

/**
 * invariant: the owner gets the composer; a viewer (shared by name, or a
 * fellow member of the chat's space) reads it and watches it live.
 *
 * security: someone with neither gets a 404, never a 403.
 */
export default async function ChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ chatId: string }>;
  /**
   * invariant: `?agent=` addresses the first message to that agent (an agent's "Ask in a chat").
   */
  searchParams: Promise<{ agent?: string }>;
}) {
  const { chatId } = await params;
  const { agent } = await searchParams;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/chat/${chatId}`));

  const access = await resolveChatAccess(session.subject, chatId);
  if (!access) notFound();
  const [view, models, uploadsEnabled, voice, orgSettings] = await Promise.all([
    loadChatView(access, session.subject),
    listChatModelsFor(session.subject),
    tenantBlobStoreConfigured(),
    // invariant: null when the org has no voice service: the thread then
    // shows nothing about voice at all.
    loadVoiceAvailability(session.subject),
    getOrgSettings(),
  ]);
  return (
    <ChatThread
      key={view.chat.id}
      subject={session.subject}
      initialChat={view.chat}
      initialMessages={view.messages}
      models={models}
      uploadsEnabled={uploadsEnabled}
      massUploadThreshold={orgSettings.ok ? orgSettings.val.massUploadThreshold : 10}
      voice={voice}
      addressAgentId={typeof agent === 'string' && agent ? agent : null}
    />
  );
}
