import { recordLlmCall, type LlmCallModel } from '@renkei/agents/runs';
import { getOrgSettings } from '@renkei/settings';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { after } from 'next/server';
import { createAttachment, toAttachmentView } from './attachments';
import { deferDigest, storeDigest } from './artifact-digest';
import { insertMessage, updateMessageContent } from './messages';
import {
  clearToolPermission,
  finishTurn,
  heartbeatTurn,
  readToolPermission,
  requestToolPermission,
  suspendTurn,
} from './turns';
import { notifyChatToolPermission } from './permission-notification';
import { touchChat } from './store';
import { interruptSubagentRunsOfTurn } from './subagent-runs';
import type { TurnStore } from './turn-runner';
import type { AttachmentView } from './views';
import type { ContentCipher } from './content-crypto';

/**
 * invariant: a tool's file beyond the org's attachment limit is not kept; the
 * model saw what it saw.
 *
 * why: a tool that reads bytes back from somewhere else to hand over
 * (chat_attach_from_sandbox) checks against it first, so it can say why
 * rather than hand over nothing.
 */
export async function chatFileMaxBytes(): Promise<number> {
  const settings = await getOrgSettings();
  return settings.ok ? settings.val.maxAttachmentBytes : 20_971_520;
}

export function createTurnStore(scope: {
  chatId: string;
  turnId: string;
  subject: string;
  /** invariant: null before the first reply names the chat. */
  chatTitle: string | null;

  model: LlmCallModel | null;
  /** invariant: every row this turn writes is sealed under it. */
  cipher: ContentCipher;
  /**
   * invariant: true while sub-agents started in the background are still
   * working as the turn ends (start-turn.ts's holds).
   */
  hasBackgroundWork?: () => boolean;
}): TurnStore {
  return {
    async appendMessage(input) {
      const inserted = await insertMessage({
        chatId: scope.chatId,
        turnId: scope.turnId,
        role: input.role,
        kind: input.kind,
        status: input.status,
        blocks: input.blocks,
        cipher: scope.cipher,
      });
      if (!inserted) throw new Error('The content encryption key is not configured.');
      return inserted;
    },
    async flushAssistant(id, blocks, patch) {
      await updateMessageContent(id, blocks, scope.cipher, patch);
    },
    heartbeat(iterations, stage) {
      return heartbeatTurn(scope.turnId, iterations, stage);
    },
    async finishTurn(outcome) {
      await finishTurn(scope.turnId, outcome);
      // why: a sub-agent still marked running now has no turn to report to,
      // unless it was started in the background, to work on past this
      // turn's end and report to its task: its run closes itself.
      if (!scope.hasBackgroundWork?.()) await interruptSubagentRunsOfTurn(scope.turnId);
      await touchChat(scope.chatId, {});
    },
    async suspendTurn(iterations) {
      await suspendTurn(scope.turnId, iterations);
      // why: a sub-agent in flight dies with this process; the resumed turn
      // is told its delegation was interrupted and delegates again.
      await interruptSubagentRunsOfTurn(scope.turnId);
    },
    async recordUsage(usage, model, durationMs) {
      await recordLlmCall({
        subject: scope.subject,
        agentId: null,
        purpose: 'chat',
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(usage.cacheReadInputTokens !== undefined
          ? { cacheReadInputTokens: usage.cacheReadInputTokens }
          : {}),
        ...(usage.cacheWriteInputTokens !== undefined
          ? { cacheWriteInputTokens: usage.cacheWriteInputTokens }
          : {}),
        // invariant: a model given here is a sub-agent's own; null means the turn's.
        model: model ?? scope.model,
      });
    },
    async requestToolPermission(ask) {
      await requestToolPermission(scope.turnId, {
        toolUseId: ask.toolUseId,
        messageId: ask.messageId,
        name: ask.name,
        requestedAt: ask.requestedAt,
      });
      // why: fire-and-forget, because the row above is what the wait reads; this
      // is reach for a person who is not looking at the chat.
      notifyChatToolPermission({
        ownerSubject: scope.subject,
        chatId: scope.chatId,
        chatTitle: scope.chatTitle,
        toolUseId: ask.toolUseId,
        toolName: ask.name,
      });
    },
    async readToolPermission(toolUseId) {
      const record = await readToolPermission(scope.turnId, toolUseId);
      return record?.decision ?? null;
    },
    async clearToolPermission() {
      await clearToolPermission(scope.turnId);
    },
    async storeArtifacts(messageId, files) {
      const kept: AttachmentView[] = [];
      const maxBytes = await chatFileMaxBytes();
      for (const file of files) {
        const created = await createAttachment({
          ownerSubject: scope.subject,
          chatId: scope.chatId,
          filename: file.filename,
          contentType: file.mediaType,
          bytes: Buffer.from(file.dataBase64, 'base64'),
          maxBytes,
          // why: tool output was redacted at the MCP boundary already.
          redactor: null,
          cipher: scope.cipher,
          key: { kind: 'chat', ref: scope.chatId },
          origin: 'model',
          messageId,
        });
        if (created.ok) {
          kept.push(toAttachmentView(created.val));
          // why: the summary and keywords the model gave as it wrote the file are
          // stored as they are. Without them the organization's model is asked
          // only once the turn's response is out of the way (or, on a turn
          // served by no request, beside it).
          if (file.digest) await storeDigest(created.val.id, file.digest);
          else deferDigest(scope.subject, [created.val], after);
        } else if (created.err.type !== 'UNCONFIGURED') {
          logger.warn(
            'the model wrote "{filename}" in {actor}\'s chat, but the file was not stored ({reason}); the chat has no such file: {message}',
            {
              component: 'chat/turn',
              ...(await whoIs(scope.subject)),
              chatId: scope.chatId,
              turnId: scope.turnId,
              filename: file.filename,
              reason: created.err.type,
              message: created.err.message ?? '',
            }
          );
        }
      }
      return kept;
    },
  };
}
