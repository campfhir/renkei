import { notFound, redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveChatAccess } from '@/lib/chat/access';
import { loadChatView } from '@/lib/chat/chat-view';
import { loadChatAsks } from '@/lib/chat/agent-asks';
import { listChatModelsFor } from '@/lib/chat/models';
import { tenantBlobStoreConfigured } from '@renkei/blob-store';
import { getOrgSettings } from '@renkei/settings';
import { getCodeEditorPrefs } from '@renkei/user-prefs';
import { loadVoiceAvailability } from '@/lib/voice/availability';
import ChatThread from '../_components/chat-thread';
import { AgentAsksProvider } from '../_components/agent-asks-context';

/**
 * One chat. The owner gets the composer; a viewer (shared by name, or a
 * fellow member of the chat's space) reads it and watches it live.
 * Someone with neither gets a 404, never a 403.
 */
export default async function ChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ chatId: string }>;
  /** `?agent=`: address the first message to that agent (an agent's "Ask in a chat"). */
  searchParams: Promise<{ agent?: string }>;
}) {
  const { chatId } = await params;
  const { agent } = await searchParams;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/chat/${chatId}`));

  const access = await resolveChatAccess(session.subject, chatId);
  if (!access) notFound();
  const [view, models, uploadsEnabled, voice, orgSettings, codeEditor] = await Promise.all([
    loadChatView(access, session.subject),
    listChatModelsFor(session.subject),
    tenantBlobStoreConfigured(),
    // Null when the org has no voice service: the thread then shows
    // nothing about voice at all.
    loadVoiceAvailability(session.subject),
    getOrgSettings(),
    getCodeEditorPrefs(session.subject, { fresh: true }),
  ]);
  // The bots the thread asked, read now so an answered one is drawn
  // with its answer rather than fetched by its card after the page shows.
  const asks = await loadChatAsks(view.chat, view.messages, session.subject);
  return (
    <AgentAsksProvider value={asks}>
      <ChatThread
        key={view.chat.id}
        subject={session.subject}
        initialChat={view.chat}
        initialMessages={view.messages}
        models={models}
        uploadsEnabled={uploadsEnabled}
        massUploadThreshold={orgSettings.ok ? orgSettings.val.massUploadThreshold : 10}
        voice={voice}
        flashChanges={codeEditor.flashChanges}
        addressAgentId={typeof agent === 'string' && agent ? agent : null}
      />
    </AgentAsksProvider>
  );
}
