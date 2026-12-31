/**
 * The prompts the chat suggests over its box (lib/chat/suggested-prompts.ts):
 * the set that follows the chat's last reply, written now if none does.
 * Owner only — viewers have no box. Answers an empty list when the person
 * has turned suggestions off, and when the model could not be asked: a
 * chat without suggestions is still a chat.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { resolveAgentLlm } from '@renkei/agent-llm';
import { getSuggestionPrefs } from '@renkei/user-prefs';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { resolveChatAccess } from '@/lib/chat/access';
import { listMessages } from '@/lib/chat/messages';
import { chatSuggestions } from '@/lib/chat/suggested-prompts';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
): Promise<Response> {
  const { chatId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveChatAccess(session.subject, chatId);
  if (!access || access.role !== 'owner') return jsonError(404, 'not-found', 'No such chat');
  const prefs = await getSuggestionPrefs(session.subject);
  if (!prefs.enabled) return NextResponse.json({ prompts: [] });
  try {
    const prompts = await chatSuggestions({
      subject: session.subject,
      chatId: access.chat.id,
      messages: await listMessages(access.chat.id, access.cipher),
      cipher: access.cipher,
      llm: async () => {
        const resolved = await resolveAgentLlm(access.chat.llmModelId ?? null);
        return resolved.ok ? resolved.val : null;
      },
    });
    return NextResponse.json({ prompts });
  } catch (error) {
    logger.warn(
      '{actor} opened the chat "{chatTitle}", but the model did not suggest what to ask next; no suggestions were shown: {error}',
      {
        component: 'api/chat/chats/suggestions',
        ...who(session),
        chatId,
        chatTitle: access.chat.title ?? '(untitled)',
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return NextResponse.json({ prompts: [] });
  }
}
