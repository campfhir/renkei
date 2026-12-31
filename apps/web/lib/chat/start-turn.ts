/**
 * Send: the one write path that creates a turn, and the deferred work
 * that answers it.
 *
 * `startChatTurn` does only what must happen before the response — pick
 * the model, redact and store the person's message, open the turn row
 * (the database refuses a second running turn), open the empty assistant
 * row — and hands the rest to `defer`, which defaults to Next's after():
 * the response goes out at once with the ids the page needs to start
 * listening, and the model work runs to completion behind it.
 *
 * `executeChatTurn` is that rest: resolve the person's tool surface (a
 * token minted for the turn, the app's own MCP endpoint), build the
 * prompt and history, run the loop, and whatever happens, leave the rows
 * settled and the token revoked.
 */

import { PROJECT_TOOLS } from '@renkei/agents';
import { projectAsk } from '@/lib/projects/ask';
import { PROJECTS_CONNECTOR } from '@/lib/mcp-tools/projects';
import { after } from 'next/server';
import {
  getDataStore,
  type ChatMessageInsert,
  type ChatTurnInsert,
  type DataStore,
  type SentTurn,
} from '@renkei/db';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import {
  joinSections,
  phiCoveredModelRefusal,
  resolveAgentLlm,
  type LlmContentBlock,
  type LlmUsage,
  type ResolvedLlm,
} from '@renkei/agent-llm';
import type { LlmCallModel } from '@renkei/agents/runs';
import {
  checkTokenLimit,
  getOrgSettings,
  tokenLimitMessage,
  type OrgSettings,
} from '@renkei/settings';
import {
  sandboxChartsEnabled,
  sandboxConfig,
  sandboxScriptsServed,
  sandboxToolScriptsServed,
} from '@renkei/sandbox-client';
import { CODE_TURN_LIMITS, codeSpaceContext, codeToolsRefusal } from '@/lib/code/turn';
import { localCodeContext, localMachineReady, machineToolsRefusal } from '@/lib/code/local/turn';
import { CODE_DELEGATE_TOOL } from '@/lib/code/delegate';
import { CODE_ASK_BOT_TOOL, codeAskBotTool, codeBotsBrief, isHostTool } from '@/lib/code/bot-ask';
import { chatDelegateTool } from './chat-delegate';
import { TOOL_SCRIPT_MAX_TIMEOUT_MS } from '@renkei/connector-sandbox';
import { EXECUTE_TOOLS_TOOL, executeToolsTool } from './execute-tools';
import type { ScriptSurface } from './execute-tools.model';
import { ASK_FORM_TOOL } from './ask-form';
import { ABOUT_CHAT_TITLE, aboutInterviewTools } from './about-chat';
import { buildInterviewSections } from '@/lib/context/interview';
import { drawsMockup } from '@/lib/mockups/chart';
import { TASK_TOOL_NAMES } from './tasks/tools';
import { listChatModels } from './models';
import { tenantBlobStoreConfigured } from '@renkei/blob-store';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import type { ActorFields } from '@renkei/db';
import { getIdentityDisplay } from '@/lib/identity';
import { isUuid } from '@/lib/uuid';
import { resolveChatAccess, resolveResourceAccess } from './access';
import type { ContentCipher } from './content-crypto';
import { spaceCipherById } from './chat-keys';
import {
  attachmentPromptBlocks,
  getAttachmentText,
  listAttachments,
  listSpaceArtifacts,
} from './attachments';
import { resolveArtifactAccess } from './artifact-access';
import { openSpaceInstructions } from './spaces';
import {
  compactChat,
  getRequestOverhead,
  latestChatSummary,
  needsCompaction,
  overheadTokensOf,
  setRequestOverhead,
} from './compaction';
import { listMessages, sealedMessage, type NewMessage } from './messages';
import { finishTurn, heartbeatTurn, isUniqueViolation, suspendTurn, turnInsertOf } from './turns';
import { isShuttingDown, onShutdown } from '@/lib/shutdown';
import { touchChat, type ChatRow } from './store';
import { getSpaceRow } from './spaces';
import { deriveTitle } from './titles';
import { createOutboundRedactor } from './outbound-redaction';
import {
  ELIDED_PICTURE_NOTE,
  buildHistory,
  buildSystemSections,
  toolsNamedInPrompts,
  userTextOrigin,
} from './request-builder';
import { NO_OFFER, defersBuiltIn } from './tool-offer';
import { WIDGET_LIST_TOOL, WIDGET_RESOLVE_TOOL, widgetCardsOf } from './widget-state-tools';
import { currentToolOffer, recordBuiltInCall } from './tool-popularity';
import { sandboxScopeOf } from './sandbox-scope';
import {
  AUTO_DIRECT_CONNECTORS,
  CODE_SPACE_EAGER_TOOLS,
  effectiveToolConfig,
  spaceToolConfig,
} from './tool-config';
import { getDefaultChatTools } from './tool-prefs';
import { getChatToolPermissionPrefs } from './permission-prefs';
import { NO_CHAT_TOOL_ANSWERS } from './chat-permissions';
import { NO_SPACE_TOOL_SETTINGS } from './space-permissions';
import { sessionKindOf } from './session-kind';
import { decideTool, type ToolKind, type ToolLayers } from './tool-decision';
import {
  DEFAULT_HIGH_RISK_PREFS,
  getBriefingPrefs,
  getHighRiskPrefs,
  highRiskTest,
} from '@renkei/user-prefs';
import { emptyToolSurface, resolveChatToolSurface, type DiscoverableTool } from './tool-surface';
import { createLocalToolSet, type LocalTool, type LocalToolSet } from './local-tools';
import { FIND_TOOLS_NAME, findToolsTool, recallDiscoveredTools } from './tool-discovery';
import { PLATFORM_CONNECTOR, PLATFORM_LABEL } from './platform-tools';
import { LINK_TOOL } from './platform-tools/navigation';
import { OFFER_CONNECTORS_TOOL } from './connector-offer';
import { connectBriefFor } from './connect-brief';
import { openTurnChannel, type TurnChannel } from './turn-events';
import { createTurnStore } from './turn-store';
import {
  runChatTurn,
  SILENT_REPLY_NUDGE,
  DEFAULT_TURN_LIMITS,
  type TurnPermissions,
  type TurnResumeSeed,
} from './turn-runner';
import { chatLocalTools } from './chat-local-tools';
import { autoTitleChat } from './chat-title-tools';
import { SET_MY_CONTEXT_TOOL } from '@/lib/context/tool-names';
import { claimAboutSurvey } from '@/lib/context/person';
import { aboutPersonForPrompt, readPersonContext } from '@renkei/agents/person-context';
import { teamsForPrompt } from '@renkei/agents/team-context';
import { agentAsksBrief } from './agent-asks';
import { chatBotTools } from './agent-ask-tool';
import { CHAT_ASK_AGENT_TOOL } from './agent-ask-view';
import { recordImageUsage, type ImageUsageReport } from '@/lib/image/usage';
import { latestUserPrompt } from './prompt-text';
import {
  AUTO_MAX_CONTINUES,
  AUTO_NUDGE_TEXT,
  TASK_COMPLETE_TOOL,
  taskCompleteTool,
} from './auto-mode';
import { readSpaceMemory, renderSpaceMemory } from './memory';
import { readUserMemory, renderUserMemory } from './user-memory';
import { notifyChatReplyDesktop } from './reply-notification';
import { createSubagentRecorder } from './subagent-runs';
import type { WidgetDecisionState } from './views';
import { temporaryUnavailableTools, withoutMemoryConnectors } from './temporary';
import { taskTools } from './tasks/tools';
import { wakeSoon } from './tasks/wake';

/**
 * The hard ceiling on one Send: past this, even chunking is refused (an
 * abuse/DoS guard, not a working limit — see PASTE_CHUNK_CHARS below).
 */
export const USER_MESSAGE_MAX_CHARS = 1_000_000;

/**
 * A paste past this size is split across several `prompt` rows rather than
 * stored as one giant message — matches attachments.ts's INLINE_EXCERPT_CHARS,
 * so a huge paste and a huge file excerpt land at the same working size.
 * Chunk boundaries prefer the last newline so a chunk rarely cuts mid-line,
 * but the chunks always concatenate back to the original text exactly:
 * resend.ts's unedited-resend path depends on that to reconstruct it.
 */
const PASTE_CHUNK_CHARS = 40_000;

/** Splits `text` on newlines near `chunkChars`; chunks.join('') === text always. */
export function splitPaste(text: string, chunkChars: number): string[] {
  if (text.length <= chunkChars) return [text];
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + chunkChars, text.length);
    if (end < text.length) {
      const lastBreak = text.lastIndexOf('\n', end);
      if (lastBreak > start + chunkChars * 0.5) end = lastBreak + 1;
    }
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

/**
 * One block array per `prompt` row: a single row when the text fits (today's
 * shape, unchanged), otherwise one row per chunk with the extra blocks
 * (attachment excerpts) riding the last one — same place they always sat,
 * right after the person's own text.
 */
function chunkedUserBlocks(text: string, extraBlocks: LlmContentBlock[]): LlmContentBlock[][] {
  const chunks = text ? splitPaste(text, PASTE_CHUNK_CHARS) : [];
  if (chunks.length <= 1) {
    return [[...(chunks[0] ? [{ type: 'text' as const, text: chunks[0] }] : []), ...extraBlocks]];
  }
  return chunks.map((chunk, index) => [
    { type: 'text' as const, text: chunk },
    ...(index === chunks.length - 1 ? extraBlocks : []),
  ]);
}

/**
 * Thinking spends part of the output budget; keep room for the answer.
 * Only the older Anthropic models take a budget — the 4.6-and-later
 * generations decide their own depth, and the adapter turns the switch
 * into adaptive thinking with its summary returned instead.
 */
const THINKING_SHARE = 0.6;
const THINKING_MAX = 16_000;

/**
 * Replies one person may have running at once, across their chats: one per
 * chat is already the rule, and each holds a model call and an SSE stream,
 * so a script opening chats in a loop cannot drain the model budget or the
 * server's connections. Several parallel chats stay well inside it.
 */
export const MAX_RUNNING_TURNS_PER_SUBJECT = 8;

export type StartTurnError =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'EMPTY'
  | 'TOO_LONG'
  | 'ALREADY_RUNNING'
  | 'TOO_MANY_RUNNING'
  | 'NO_MODEL'
  | 'MODEL_ERROR'
  /** The person is at their token limit, or at this model's; the message says which. */
  | 'TOKEN_LIMIT'
  | 'CONTENT_KEY'
  /**
   * A local code space's chat, and the person's machine is not
   * connected: its work is in files only that machine has, so nothing is
   * started; the message waits in the queue until it is back.
   */
  | 'MACHINE_OFFLINE'
  | 'DB_ERROR';

export interface StartedTurn {
  turnId: string;
  userMessageId: string;
  /** The user row's place in the chat, for a page that shows it before the stream opens. */
  userMessageSeq: number;
  userMessageCreatedAt: string;
  assistantMessageId: string;
}

export interface StartTurnInput {
  session: { subject: string; roles: string[] };
  chatId: string;
  text: string;
  /**
   * Extra blocks a caller adds behind the text. The excerpts of the
   * prompt's own attachments are added here, under the chat's cipher, so
   * callers pass only `attachmentIds`.
   */
  extraBlocks?: LlmContentBlock[];
  /** Attachment ids to link to the prompt row, and to excerpt into it. */
  attachmentIds?: string[];
  llmModelId?: string | null;
  /** The message came from a voice conversation; the reply is written to be heard. */
  voice?: boolean;
  /** The person's IANA zone: their choice, else their browser's (time-zone.ts); null when neither says. */
  timeZone?: string | null;
  /** Where their browser is, whatever zone they keep. */
  seenTimeZone?: string | null;
  /**
   * Where the person reached the app, from the request that sent the
   * message (lib/get-origin.ts): the app stands behind a proxy, so a link
   * a tool hands back is built on this, never on this process's host.
   * Absent for a turn no request started (a woken chat); the deployment's
   * declared address stands in.
   */
  origin?: string | null;
  /**
   * How the user row is stored and shown: a 'prompt' is what the person
   * typed, their bubble; a 'note' is what they did outside the composer,
   * shown as a small line in the margin, never as a bubble; a 'decision'
   * is what they decided on a preview card (widget-tools.ts), which the
   * card's own receipt shows, so the thread draws nothing for it. Either
   * way the row is the model's cue to reply.
   */
  kind?: 'prompt' | 'note' | 'decision';
  /**
   * The id the client gave this send, the same on every retry of it: a
   * send whose id already opened a turn is answered with that turn, and
   * nothing is posted again (chat_turns.send_id).
   */
  sendId?: string | null;
  /**
   * The agent the person addressed this message to (@-mention in the
   * composer, agent-asks.ts): the chat hands it the task without asking
   * again. Ignored unless the person may ask that agent.
   */
  addressedAgentId?: string | null;
  defer?: (task: () => Promise<void>) => void;
}

/** A send's id as a client gives it: a UUID, else none. */
export function sendIdOf(value: unknown): string | null {
  return typeof value === 'string' && isUuid(value) ? value.toLowerCase() : null;
}

/** The turn as its send was first answered: the person's last prompt row and the reply's. */
function startedOf(sent: SentTurn): StartedTurn | null {
  const replyAt = sent.messages.findIndex((message) => message.role === 'assistant');
  const prompts = sent.messages.slice(0, replyAt < 0 ? sent.messages.length : replyAt);
  const user = prompts.findLast((message) => message.role === 'user');
  const reply = replyAt < 0 ? undefined : sent.messages[replyAt];
  if (!user || !reply) return null;
  return {
    turnId: sent.turnId,
    userMessageId: user.id,
    userMessageSeq: user.seq,
    userMessageCreatedAt: user.createdAt.toISOString(),
    assistantMessageId: reply.id,
  };
}

/**
 * What a send already started, when its id opened a turn of the chat: a
 * retry after its answer was lost (a dropped connection, a server
 * restarting) gets the same answer, and the client follows that reply.
 */
export async function startedForSend(
  chatId: string,
  sendId: string | null | undefined
): Promise<StartedTurn | null> {
  if (!sendId) return null;
  const sent = await getDataStore().chatThreads.turnForSend(chatId, sendId);
  return sent ? startedOf(sent) : null;
}

/**
 * Send's rows in one write (the store's transaction): the turn, the
 * person's prompt rows, the empty assistant row, and the prompt's own
 * uploads pointed at its last row. The database refuses a second running
 * turn; any other failure is thrown, for the caller's log.
 */
async function openSendTurn(input: {
  turn: ChatTurnInsert;
  prompts: NewMessage[];
  assistant: NewMessage;
  ownerSubject: string;
  attachmentIds: string[];
}): Promise<
  Result<
    | {
        turnId: string;
        userMessageId: string;
        userMessageSeq: number;
        userMessageCreatedAt: string;
        assistantMessageId: string;
        assistantSeq: number;
        assistantCreatedAt: Date;
        replay?: undefined;
      }
    /** Another try of the same send opened the turn first: its answer. */
    | { replay: StartedTurn },
    'ALREADY_RUNNING' | 'CONTENT_KEY'
  >
> {
  const rows: Omit<ChatMessageInsert, 'chatId' | 'turnId'>[] = [];
  for (const message of [...input.prompts, input.assistant]) {
    const sealed = sealedMessage(message);
    if (!sealed) return err('CONTENT_KEY' as const);
    const { chatId: _chatId, turnId: _turnId, ...row } = sealed;
    rows.push(row);
  }
  if (input.prompts.length === 0) return err('CONTENT_KEY' as const);
  const userIndex = input.prompts.length - 1;
  let opened: Awaited<ReturnType<DataStore['chatThreads']['openTurn']>>;
  try {
    opened = await getDataStore().chatThreads.openTurn({
      turn: input.turn,
      messages: rows,
      ...(input.attachmentIds.length > 0
        ? {
            link: {
              messageIndex: userIndex,
              ownerSubject: input.ownerSubject,
              artifactIds: input.attachmentIds,
            },
          }
        : {}),
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      // Two tries of one send at once: the other opened it.
      const sendId = input.turn.sendId;
      const sent = sendId
        ? await getDataStore().chatThreads.turnForSend(input.turn.chatId, sendId)
        : null;
      const replay = sent ? startedOf(sent) : null;
      if (replay) return ok({ replay });
      return err('ALREADY_RUNNING' as const, { message: 'A reply is already in progress.' });
    }
    throw error;
  }
  const user = opened.messages[userIndex];
  const assistant = opened.messages[rows.length - 1];
  if (!user || !assistant) throw new Error('the turn was opened without its messages');
  return ok({
    turnId: opened.turnId,
    userMessageId: user.id,
    userMessageSeq: user.seq,
    userMessageCreatedAt: user.createdAt.toISOString(),
    assistantMessageId: assistant.id,
    assistantSeq: assistant.seq,
    assistantCreatedAt: assistant.createdAt,
  });
}

export async function startChatTurn(
  input: StartTurnInput
): Promise<Result<StartedTurn, StartTurnError>> {
  const defer = input.defer ?? ((task) => after(task));
  const text = input.text.trim();
  if (!text && (input.extraBlocks ?? []).length === 0 && (input.attachmentIds ?? []).length === 0) {
    return err('EMPTY' as const);
  }
  if (text.length > USER_MESSAGE_MAX_CHARS) return err('TOO_LONG' as const);
  const access = await resolveChatAccess(input.session.subject, input.chatId);
  if (!access) return err('NOT_FOUND' as const);
  if (access.role !== 'owner') return err('FORBIDDEN' as const);
  // Asked before anything that could refuse it: the retry of a send that
  // did start gets its reply back, not "a reply is already in progress".
  const replay = await startedForSend(access.chat.id, input.sendId);
  if (replay) {
    logger.info(
      '{actor} sent a message again that had already started a reply in the chat "{chat}"; they were answered with that reply and nothing was posted twice',
      {
        component: 'chat/start-turn',
        ...(await whoIs(input.session.subject)),
        chatId: access.chat.id,
        chat: access.chat.title || 'New chat',
        turnId: replay.turnId,
      }
    );
    return ok(replay);
  }
  if (
    (await getDataStore().chatThreads.countRunningForOwner(input.session.subject)) >=
    MAX_RUNNING_TURNS_PER_SUBJECT
  ) {
    return err('TOO_MANY_RUNNING' as const, {
      message: 'Several of your replies are still running; wait for one to finish.',
    });
  }
  const chat = access.chat;
  if (chat.spaceId && !(await localMachineReady(chat.spaceId, input.session.subject))) {
    return err('MACHINE_OFFLINE' as const, {
      message:
        'Your machine is not connected. Start the Renkei CLI in the space’s folder; queued messages go out when it is back.',
    });
  }
  // The prompt's files, excerpted under the chat's key.
  const extraBlocks = [
    ...(input.extraBlocks ?? []),
    ...(input.attachmentIds && input.attachmentIds.length > 0
      ? await attachmentPromptBlocks(
          input.session.subject,
          chat.id,
          input.attachmentIds,
          access.cipher
        )
      : []),
  ];
  if (!text && extraBlocks.length === 0) return err('EMPTY' as const);
  // The About you interview (about-chat.ts) runs on the organization's
  // default model, whatever the person prefers or the request names.
  const about = chat.kind === 'about';
  const requestedModel = about
    ? null
    : input.llmModelId !== undefined && input.llmModelId !== null && isUuid(input.llmModelId)
      ? input.llmModelId
      : (chat.llmModelId ?? null);
  const llmResult = await resolveAgentLlm(requestedModel);
  if (!llmResult.ok) {
    if (llmResult.err.type !== 'NO_MODEL') {
      logger.warn(
        '{actor} sent a message in the chat "{chat}", but its model could not be resolved ({kind}); the turn did not start: {error}',
        {
          component: 'chat/turn',
          ...(await whoIs(input.session.subject)),
          chatId: chat.id,
          chat: chat.title || 'New chat',
          llmModelId: requestedModel,
          kind: llmResult.err.type,
          error: llmResult.err.message ?? '',
        }
      );
    }
    return err(
      llmResult.err.type === 'NO_MODEL' ? ('NO_MODEL' as const) : ('MODEL_ERROR' as const),
      {
        message: llmResult.err.message,
      }
    );
  }
  const llm = llmResult.val;

  // Before anything is saved: a person at their limit starts no new turn.
  // A turn already running is not looked at again, so it finishes. The
  // interview's tokens count against no limit, so no limit stops it.
  const block = about ? null : await checkTokenLimit(input.session.subject, llm.modelConfigId);
  if (block) {
    // The name the person picked it by, from the roster; the vendor's name if that cannot be read.
    const modelLabel = block.llmModelId
      ? ((
          await getDataStore()
            .llmModels.get(block.llmModelId)
            .catch(() => null)
        )?.label ?? llm.model)
      : null;
    logger.info(
      '{actor} sent a message in the chat "{chat}", but they are at their {period} token limit{forModel} ({used} of {limit}); the turn did not start',
      {
        component: 'chat/turn',
        ...(await whoIs(input.session.subject)),
        chatId: chat.id,
        chat: chat.title || 'New chat',
        period: block.period === 'week' ? 'weekly' : 'monthly',
        forModel: modelLabel ? ` for the model ${modelLabel}` : '',
        llmModelId: block.llmModelId,
        used: block.used,
        limit: block.limit,
      }
    );
    return err('TOKEN_LIMIT' as const, {
      message: tokenLimitMessage(block, { modelLabel }),
    });
  }

  const settingsResult = await getOrgSettings();
  const settings = settingsResult.ok ? settingsResult.val : null;
  const redactor = settings ? createOutboundRedactor(settings) : null;
  const redacted = redactor ? redactor.apply(text) : { text, counts: {} };

  const thinkingBudget =
    chat.thinkingEnabled && llm.providerName === 'anthropic'
      ? Math.min(THINKING_MAX, Math.floor(llm.maxOutputTokens * THINKING_SHARE))
      : null;

  let started: StartedTurn;
  try {
    const opened = await openSendTurn({
      turn: turnInsertOf({
        chatId: chat.id,
        llmModelId: llm.modelConfigId,
        thinkingBudget,
        sendId: input.sendId ?? null,
        // For a process that resumes this turn after this one is gone
        // (turn-recovery.ts): the session's roles, the voice flag and the zone.
        runner: {
          roles: input.session.roles,
          voice: input.voice === true,
          timeZone: input.timeZone ?? null,
          seenTimeZone: input.seenTimeZone ?? null,
          origin: input.origin ?? null,
          addressedAgentId: input.addressedAgentId ?? null,
        },
      }),
      prompts: chunkedUserBlocks(redacted.text, extraBlocks).map((blocks) => ({
        chatId: chat.id,
        turnId: null,
        role: 'user' as const,
        kind: input.kind ?? 'prompt',
        status: 'complete' as const,
        blocks,
        cipher: access.cipher,
      })),
      assistant: {
        chatId: chat.id,
        turnId: null,
        role: 'assistant',
        kind: 'assistant',
        status: 'streaming',
        blocks: [],
        llmModelId: llm.modelConfigId,
        provider: llm.providerName,
        model: llm.model,
        cipher: access.cipher,
      },
      ownerSubject: input.session.subject,
      attachmentIds: (input.attachmentIds ?? []).filter(isUuid),
    });
    if (!opened.ok) return err(opened.err.type);
    if (opened.val.replay) return ok(opened.val.replay);
    await touchChat(chat.id, {
      titleIfMissing: about ? ABOUT_CHAT_TITLE : deriveTitle(text || 'Attachment'),
      // The switch is sticky: the chat remembers the model it last used.
      llmModelId: llm.modelConfigId,
    });
    started = {
      turnId: opened.val.turnId,
      userMessageId: opened.val.userMessageId,
      userMessageSeq: opened.val.userMessageSeq,
      userMessageCreatedAt: opened.val.userMessageCreatedAt,
      assistantMessageId: opened.val.assistantMessageId,
    };
    const assistantRow = {
      id: opened.val.assistantMessageId,
      seq: opened.val.assistantSeq,
      createdAt: opened.val.assistantCreatedAt,
    };
    defer(() =>
      executeChatTurn({
        session: input.session,
        chat: { ...chat, llmModelId: llm.modelConfigId },
        cipher: access.cipher,
        turnId: started.turnId,
        assistantMessage: assistantRow,
        llm,
        thinkingBudget,
        settings,
        voice: input.voice === true,
        timeZone: input.timeZone ?? null,
        seenTimeZone: input.seenTimeZone ?? null,
        origin: input.origin ?? null,
        addressedAgentId: input.addressedAgentId ?? null,
      })
    );
  } catch (error) {
    logger.error(
      '{actor} sent a message in the chat "{chat}", but the turn did not start; they saw an error: {error}',
      {
        component: 'chat/turn',
        ...(await whoIs(input.session.subject)),
        chatId: chat.id,
        chat: chat.title || 'New chat',
        error: errorMessage(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return err('DB_ERROR' as const);
  }
  return ok(started);
}

export interface ExecuteTurnInput {
  /** See StartTurnInput.addressedAgentId. */
  addressedAgentId?: string | null;
  session: { subject: string; roles: string[] };
  chat: ChatRow;
  /** The chat's cipher (access.cipher; chat-keys.ts for a resumed turn). */
  cipher: ContentCipher;
  turnId: string;
  assistantMessage: { id: string; seq: number; createdAt: Date };
  llm: ResolvedLlm;
  thinkingBudget: number | null;
  settings: OrgSettings | null;
  localTools?: LocalTool[];
  /** See StartTurnInput.voice. */
  voice?: boolean;
  /** See StartTurnInput.timeZone. */
  timeZone?: string | null;
  /** Where their browser is, whatever zone they keep. */
  seenTimeZone?: string | null;
  /** See StartTurnInput.origin. */
  origin?: string | null;
  /**
   * This is a turn another process left running (turn-recovery.ts): the
   * rows are already reconciled, `assistantMessage` is the fresh row to
   * stream into, and `seed` is what the loop's counters had reached.
   */
  resume?: { seed: TurnResumeSeed };
}

/** How often the turn row is touched before the runner's own heartbeat takes over. */
const PREPARING_HEARTBEAT_MS = 2_000;

/**
 * A turn the org's policy stops before the model runs — the message is for
 * the person, verbatim, where an unexpected failure gets a generic line.
 */
export class TurnRefused extends Error {}

export async function executeChatTurn(input: ExecuteTurnInput): Promise<void> {
  // Going down already: nothing here should start. The row is marked for
  // the sweep the way a turn suspended mid-loop is.
  if (isShuttingDown()) {
    await suspendTurn(input.turnId, input.resume?.seed.iterations ?? 0);
    return;
  }
  const channel = openTurnChannel(input.turnId);
  // Shutdown reaches the loop through this signal (turn-runner.ts), and
  // the shutdown waits for this turn to have written its suspension —
  // that is the `settled` promise the listener hands back.
  const suspend = new AbortController();
  let settle = () => {};
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const unsubscribeShutdown = onShutdown(() => {
    suspend.abort();
    return settled;
  });
  // The runner heartbeats the row only once its loop starts; everything
  // before that — the tool surface, compaction, the checkout — can take
  // a while, and a row nobody touches for that long looks like a dead
  // process to the recovery sweep. So the row is touched here until the
  // loop takes over; a cancel clicked meanwhile reaches the channel.
  const preparing = setInterval(() => {
    void heartbeatTurn(input.turnId, input.resume?.seed.iterations ?? 0, 'preparing')
      .then((canceled) => {
        if (canceled) channel.requestCancel();
      })
      .catch(async (error: unknown) => {
        logger.warn(
          'the turn in {actor}\'s chat "{chat}" could not heartbeat while preparing; left unanswered long enough, the recovery sweep will take it for dead: {error}',
          {
            component: 'chat/turn',
            ...(await whoIs(input.session.subject)),
            chatId: input.chat.id,
            chat: input.chat.title || 'New chat',
            turnId: input.turnId,
            error: errorMessage(error),
          }
        );
      });
  }, PREPARING_HEARTBEAT_MS);
  try {
    await executeTurnBody(input, channel, suspend.signal, () => clearInterval(preparing));
  } finally {
    clearInterval(preparing);
    unsubscribeShutdown();
    settle();
    // A wait that came due while this turn ran (a background sub-agent
    // finished, the person completed a task) was left for now: look again.
    if (!suspend.signal.aborted) wakeSoon(input.chat.id);
  }
}

type TurnSpace = NonNullable<Awaited<ReturnType<typeof getSpaceRow>>>;
type TurnSurface = Awaited<ReturnType<typeof resolveChatToolSurface>>;
type TurnLog = (
  message: string,
  fields: Record<string, unknown>,
  level?: 'debug' | 'info' | 'warn' | 'error'
) => void;

/** What a caught value says, for a log line. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Where the turn happens and what it is allowed, read before anything is
 * assembled: the chat's space and project, the person's lists for this
 * kind of chat, and the tools the chat has chosen. The flags that several
 * later steps read (read-only, Auto mode, a code space) are worked out
 * here, once.
 */
async function readTurnSetting(input: ExecuteTurnInput) {
  const space: TurnSpace | null = input.chat.spaceId ? await getSpaceRow(input.chat.spaceId) : null;
  // A chat about a project (lib/projects/ask.ts): its assistant is told
  // the project as the asker has it today. A stakeholder's chat has the
  // project's tools, held to what a stakeholder may do, and no other
  // tool; everyone else also has their own beside them.
  const project = input.chat.projectId
    ? await projectAsk(input.chat.projectId, input.session.subject)
    : null;
  // The About you interview (about-chat.ts): its own few tools and no
  // connector, read off the chat row so a resumed turn is held to the same.
  const about = input.chat.kind === 'about';
  const fixedTools =
    input.localTools ??
    (about ? aboutInterviewTools() : project?.readOnly ? project.tools : undefined);
  // The space's content — instructions, memory, files — under its own key.
  const spaceCipher = space ? await spaceCipherById(space.id) : null;
  const isCode = space?.kind === 'code';
  const readOnly = input.settings?.readOnly ?? false;
  // Auto mode (auto-mode.ts) is a code space's way of working: its tools
  // run unasked and the turn carries on until task_complete. Read off the
  // chat row the turn started from, so a switch flipped mid-turn takes
  // effect on the next Send, never halfway through.
  const auto = isCode && input.chat.autoMode && !readOnly;
  // Only consulted when neither the chat nor the space has its own
  // toolset, so a cache miss here never costs a chat that already has
  // one. A code space's chat reads the person's code-space default, never
  // their chat default (tool-prefs.ts keeps the two apart). Fresh: "always
  // allow" clicked in another chat a moment ago, or a tool just blocked on
  // the Preferences page, must hold for this turn too; so must Auto mode's
  // high-risk list just saved under Preferences › Code spaces.
  const [userDefault, permissionPrefs, codeHighRisk] = await Promise.all([
    input.chat.toolConfig || space?.toolConfig
      ? null
      : getDefaultChatTools(input.session.subject, { kind: isCode ? 'code' : 'chat' }),
    // The person's lists for this kind of chat: ordinary, chat space, code space.
    getChatToolPermissionPrefs(input.session.subject, { fresh: true, kind: sessionKindOf(space) }),
    // Auto mode's list, and what a tool script's calls are held to in any
    // chat (execute-tools.model.ts).
    getHighRiskPrefs(input.session.subject, 'code', { fresh: true }),
  ]);
  // A code space's chats always carry the Bitbucket connector on top of
  // whatever was chosen (tool-config.ts): the code_* tools push, the
  // connector's tools open the pull request.
  const chosenTools = spaceToolConfig(
    effectiveToolConfig(
      input.chat.toolConfig,
      space?.toolConfig ?? null,
      userDefault,
      isCode ? 'code' : 'chat'
    ),
    space?.kind
  );
  const chatAnswers = input.chat.toolAnswers ?? NO_CHAT_TOOL_ANSWERS;
  // A code space's turn is a working session with far higher limits than
  // an ordinary chat's (lib/code/turn.ts).
  const limits = isCode ? CODE_TURN_LIMITS : undefined;
  return {
    space,
    project,
    about,
    fixedTools,
    spaceCipher,
    isCode,
    readOnly,
    auto,
    limits,
    // Where this chat's sandbox tools stage: its code space's scratch
    // space, else its own — never another chat's (sandbox-scope.ts).
    sandboxScope: sandboxScopeOf(input.chat, space),
    // A stakeholder's chat on a project has the project's tools and nothing else.
    toolConfig: about
      ? { connectors: [] }
      : project?.readOnly
        ? { connectors: [PROJECTS_CONNECTOR] }
        : chosenTools,
    // The layers that decide every call (tool-decision.ts): the
    // organization's locks, the person's lists for this kind of chat, the
    // space's settings, this chat's own answers.
    lockedTools: new Set(input.settings?.lockedHighRiskTools ?? []),
    permissionPrefs,
    codeHighRisk,
    chatAnswers,
    spaceSettings: space ? (space.toolSettings ?? NO_SPACE_TOOL_SETTINGS) : null,
    denied: new Set([...permissionPrefs.alwaysDeny, ...chatAnswers.deny]),
  };
}
type TurnSetting = Awaited<ReturnType<typeof readTurnSetting>>;

/**
 * Starts resolving the person's tool surface: the slowest read of the lot
 * — a token minted, then the app's own MCP endpoint asked three times over
 * HTTP — so it runs while the rest of the turn's context is read.
 */
function startToolSurface(input: ExecuteTurnInput, setting: TurnSetting): Promise<TurnSurface> {
  const { toolConfig, limits, isCode, auto, project } = setting;
  // The interview reaches for nothing of the organization's systems.
  if (setting.about) return Promise.resolve(emptyToolSurface());
  const wallClockMs = limits?.wallClockMs ?? DEFAULT_TURN_LIMITS.wallClockMs;
  // The token must outlive the longest the turn can run: its wall clock
  // plus every minute it may spend parked behind a permission ask.
  const permissionWaitMs = limits?.permissionWaitMs ?? DEFAULT_TURN_LIMITS.permissionWaitMs;
  // The connector tools people call most go up front with the ones this
  // kind of chat is told to use by name (tool-offer.ts).
  return currentToolOffer().then((offer) =>
    resolveChatToolSurface({
      subject: input.session.subject,
      roles: input.session.roles,
      // A temporary chat is offered no memory connector (temporary.ts).
      config: input.chat.temporary ? withoutMemoryConnectors(toolConfig) : toolConfig,
      // A tool script sent to the background (execute-tools.ts) calls the
      // turn's connectors for as long as it runs, hours past the turn; the
      // token is revoked when the turn and what it started are done, so
      // the longer life is only ever used by a script still working.
      ttlSeconds:
        Math.ceil(
          Math.max(
            wallClockMs + permissionWaitMs,
            sandboxConfig() !== null ? TOOL_SCRIPT_MAX_TIMEOUT_MS : 0
          ) / 1000
        ) +
        15 * 60,
      excluded: setting.denied,
      sandboxScope: setting.sandboxScope,
      // Acts go through preview cards, except a code space's code-work
      // connectors when the chat is in auto mode (tool-surface.ts).
      ...(auto ? { directConnectors: new Set(AUTO_DIRECT_CONNECTORS) } : {}),
      // A code chat is told to open the pull request by name: those tools
      // are offered up front rather than behind find_tools.
      eager: {
        tools: [
          // A chat about a project is offered the project's tools by name.
          ...(project ? PROJECT_TOOLS : isCode ? CODE_SPACE_EAGER_TOOLS : []),
          ...offer.popularConnectorTools,
        ],
      },
    })
  );
}

/**
 * Everything else the turn needs read, side by side wherever one read does
 * not feed another, then the chat compacted if its history has outgrown
 * the model: the guarantee is that THIS turn's request stays bounded. A
 * failed or unavailable compaction leaves every message as it was for the
 * next turn's check to retry — never a reason to fail the turn.
 */
async function loadTurnContext(
  input: ExecuteTurnInput,
  setting: TurnSetting,
  surfacing: Promise<TurnSurface>,
  deps: { channel: TurnChannel; log: TurnLog }
) {
  const { space, spaceCipher, fixedTools, readOnly } = setting;
  const [initialRows, person, filesAllowed, code, context, models, surface] = await Promise.all([
    listMessages(input.chat.id, input.cipher),
    getIdentityDisplay(input.session.subject),
    tenantBlobStoreConfigured(),
    // A code space's checkout, when it is there to work in: the code_*
    // tools bound to it, and what the prompt says about it either way. A
    // local code space has no checkout: its tools run on the person's
    // connected machine (lib/code/local/turn.ts).
    space?.local
      ? localCodeContext(space, input.session.subject)
      : space?.kind === 'code'
        ? codeSpaceContext(space, {
            subject: input.session.subject,
            roles: input.session.roles,
            chat: { id: input.chat.id, workspaceId: input.chat.workspaceId },
            // Someone the space is no longer shared with reads as a viewer:
            // their chat keeps its history, not the tools that change things.
            spaceRole:
              (await resolveResourceAccess(input.session.subject, 'space', space.id))?.role ??
              'viewer',
            // Auto mode's sub-agents run long (delegate.ts).
            auto: input.chat.autoMode && !readOnly,
          })
        : null,
    chatPromptContext(input.chat, space, spaceCipher),
    // The roster a chat's sub-agent picks from; a code space's chat has no
    // such sub-agent (see assembleTurnTools), nor does a caller with its
    // own local tools.
    fixedTools || setting.isCode ? null : listChatModels(),
    surfacing,
  ]);
  let rows = initialRows;
  // A chat's first prompt is titled by the model beside the reply
  // (chat-title-tools.ts): started here, awaited just before the loop, so
  // the sidebar's refresh at turn end already shows the title.
  // The interview keeps the name it was given (about-chat.ts).
  const firstPrompt = input.chat.autoTitleAsked || setting.about ? '' : latestUserPrompt(rows);
  const titling = firstPrompt
    ? autoTitleChat({
        subject: input.session.subject,
        chatId: input.chat.id,
        llm: input.llm,
        firstPrompt,
      })
    : Promise.resolve();
  const [priorSummary, overheadTokens] = await Promise.all([
    latestChatSummary(input.chat.id, input.cipher),
    getRequestOverhead(input.chat.id),
  ]);
  let folded = false;
  if (
    needsCompaction(rows, {
      contextWindow: input.llm.contextWindow ?? null,
      maxOutputTokens: input.llm.maxOutputTokens,
      summary: priorSummary
        ? { createdAt: priorSummary.createdAt, chars: priorSummary.content.length }
        : null,
      overheadTokens,
    })
  ) {
    try {
      const compacted = await compactChat({
        chatId: input.chat.id,
        subject: input.session.subject,
        llm: input.llm,
        createdBy: 'auto',
        cipher: input.cipher,
        messages: rows,
        onProgress: (progress) =>
          deps.channel.emit({ type: 'compaction_progress', turnId: input.turnId, ...progress }),
      });
      if (compacted) {
        rows = await listMessages(input.chat.id, input.cipher);
        folded = true;
      }
      // The pass's own end, so the thread's card does not take a reply
      // that fails later for a fold that did not.
      deps.channel.emit({
        type: 'compaction_progress',
        turnId: input.turnId,
        foldedSoFar: compacted?.foldedCount ?? 0,
        totalToFold: compacted?.foldedCount ?? 0,
        status: 'done',
      });
    } catch (error) {
      deps.log(
        'older messages in {actor}\'s chat "{chat}" were not folded before the reply; the model gets the whole history: {error}',
        { error: errorMessage(error) }
      );
      deps.channel.emit({
        type: 'compaction_progress',
        turnId: input.turnId,
        foldedSoFar: 0,
        totalToFold: 0,
        status: 'failed',
      });
    }
  }
  // The summary the system prompt carries: a fold just wrote a new one.
  const chatSummary = folded ? await latestChatSummary(input.chat.id, input.cipher) : priorSummary;
  return { rows, person, filesAllowed, code, context, models, surface, chatSummary, titling };
}
type TurnContext = Awaited<ReturnType<typeof loadTurnContext>>;

/** What every local tool of the turn is handed (local-tools.ts's LocalToolContext). */
function turnLocalContext(
  input: ExecuteTurnInput,
  setting: TurnSetting,
  context: TurnContext,
  deps: {
    store: ReturnType<typeof createTurnStore>;
    channel: TurnChannel;
    holdTurn: () => () => void;
    log: TurnLog;
    // The person by name and email: what a tool's log lines say, and who
    // a bot asked in the chat is told is asking (bot-ask.ts).
    person: ActorFields;
  }
) {
  const { channel, store } = deps;
  return {
    subject: input.session.subject,
    actor: deps.person,
    roles: input.session.roles,
    holdTurn: deps.holdTurn,
    chatId: input.chat.id,
    cipher: input.cipher,
    ...(setting.spaceCipher ? { spaceCipher: setting.spaceCipher } : {}),
    spaceId: input.chat.spaceId,
    temporary: input.chat.temporary,
    sandboxScope: setting.sandboxScope,
    // Links a tool hands back start here (platform-tools/shared.ts).
    ...(input.origin ? { origin: input.origin } : {}),
    timeZone: input.timeZone ?? null,
    seenTimeZone: input.seenTimeZone ?? null,
    userEmail: context.person?.email ?? null,
    readOnly: setting.readOnly,
    llm: input.llm,
    // The person's own words for this turn: the image tool's prompt, verbatim.
    userPrompt: latestUserPrompt(context.rows),
    recordImageUsage: (report: ImageUsageReport) =>
      recordImageUsage({ ...report, subject: input.session.subject }),
    recordUsage: (usage: LlmUsage, model?: LlmCallModel | null) => store.recordUsage(usage, model),
    emitProgress: (progress: { foldedSoFar: number; totalToFold: number }) =>
      channel.emit({ type: 'compaction_progress', turnId: input.turnId, ...progress }),
    // A card the model marks decided (chat_widget_resolve) flips in the
    // open thread as the tool returns; the row it wrote is what every
    // later load reads (chat-view.ts).
    emitWidgetDecision: (decision: { stateKey: string; state: WidgetDecisionState }) =>
      channel.emit({ type: 'widget_decided', turnId: input.turnId, ...decision }),
    // Preferences the model changed (renkei_set_preferences): the open
    // page re-renders what they decide as the tool returns.
    emitPreferencesChanged: (change: { documents: string[] }) =>
      channel.emit({ type: 'preferences_changed', turnId: input.turnId, ...change }),
    // A chat's sub-agents — code_delegate in a code space, chat_delegate
    // anywhere else — keep their runs (subagent-runs.ts) and report
    // progress on the turn's stream; nothing of theirs enters this turn's
    // history but the report.
    subagents: createSubagentRecorder(
      { chatId: input.chat.id, turnId: input.turnId, cipher: input.cipher },
      (subagent) => channel.emit({ type: 'subagent_progress', turnId: input.turnId, subagent }),
      deps.log
    ),
  };
}
type TurnLocalContext = ReturnType<typeof turnLocalContext>;

/**
 * The layers every call of the turn is decided by (tool-decision.ts),
 * built once: the organization's locked tools, the person's lists for
 * this kind of chat, the space's settings and this chat's own answers.
 * `allowedHere` are tools the turn itself lets run unasked.
 */
function turnLayers(setting: TurnSetting, allowedHere: readonly string[]): ToolLayers {
  const { lockedTools, permissionPrefs, spaceSettings, chatAnswers, auto } = setting;
  return {
    locked: lockedTools,
    user: {
      allow: new Set(permissionPrefs.alwaysAllow),
      deny: new Set(permissionPrefs.alwaysDeny),
    },
    space: spaceSettings
      ? { allow: new Set(spaceSettings.allow), ask: new Set(spaceSettings.ask) }
      : null,
    session: {
      allow: new Set([...chatAnswers.allow, ...allowedHere]),
      deny: new Set(chatAnswers.deny),
      ask: new Set(chatAnswers.ask),
    },
    auto: auto ? { highRisk: autoHighRisk(setting) } : null,
  };
}

/** Whether the person holds a tool as high risk for work that runs unasked (Auto mode, a tool script). */
function autoHighRisk(setting: TurnSetting): (name: string) => boolean {
  return highRiskTest(setting.codeHighRisk ?? DEFAULT_HIGH_RISK_PREFS, 'code', setting.lockedTools);
}

/**
 * Tools the turn goes without, each with what the model is told: a
 * temporary chat's memory tools, and a code space's tools in a turn whose
 * checkout is not usable. Refused, never asked about.
 */
function turnUnavailable(
  input: ExecuteTurnInput,
  setting: TurnSetting,
  code: TurnContext['code']
): Pick<ReadonlyMap<string, string>, 'has' | 'get'> | undefined {
  if (input.chat.temporary) return temporaryUnavailableTools();
  if (code && !code.prompt.ready) {
    return setting.space?.local ? machineToolsRefusal() : codeToolsRefusal(code.prompt);
  }
  return undefined;
}

/** Tools a turn lets run without asking because of what the turn is. */
function allowedByTurn(botTools: readonly LocalTool[], scripts: boolean, about = false): string[] {
  return [
    // The interview exists to write the person's document: they opened it
    // for that, and read and edit what was saved on their Profile page.
    ...(about ? [SET_MY_CONTEXT_TOOL] : []),
    // Handing a bot in the chat a task needs no second yes: the person
    // put it there (agent-ask-tool.ts refuses a bot that is not in the
    // chat, and bringing one in is a tool of its own that asks).
    ...(botTools.length > 0 ? [CHAT_ASK_AGENT_TOOL, CODE_ASK_BOT_TOOL] : []),
    // A tool script is not asked for as a whole: each call inside it is
    // decided on its own (execute-tools.model.ts).
    ...(scripts ? [EXECUTE_TOOLS_TOOL] : []),
  ];
}

/**
 * The tools the turn offers beside the connectors': the chat's own local
 * tools, a project's, a sub-agent to delegate to, the bots the chat may
 * hand a task, a code space's code_* tools, Auto mode's task_complete,
 * the task list, and find_tools over everything not offered up front.
 */
async function assembleTurnTools(
  input: ExecuteTurnInput,
  setting: TurnSetting,
  context: TurnContext,
  localContext: TurnLocalContext,
  log: TurnLog
) {
  const { fixedTools, isCode, readOnly, auto, project, denied, lockedTools } = setting;
  const { surface, code, models } = context;
  // An ordinary chat's sub-agent (chat-delegate.ts): over the turn's
  // reading tools, connector and local alike, on a model picked from the
  // org's roster. A code space's chat has code_delegate instead, over its
  // checkout, and is not offered a second way to delegate.
  const chatTools =
    fixedTools ?? (await chatLocalTools(localContext, setting.toolConfig, context.filesAllowed));
  // Agents in chat (agent-asks.ts): an ordinary chat or chat space may
  // hand one of the person's agents a task. The agent acts on its own
  // owner's accounts, so org read-only mode offers no way to start one. A
  // code space's chat asks a bot differently (lib/code/bot-ask.ts): the
  // bot works on the space's files inside this turn, on the asking
  // person's access, with what the space lets it do. A brief that cannot
  // be read is not worth failing the turn over: the chat simply goes
  // without agents this once.
  const briefNotRead = (error: unknown) => {
    log(
      'the agents {actor} can hand work to were not read for chat "{chat}"; the reply goes on without them: {error}',
      { error: errorMessage(error) }
    );
    return null;
  };
  const agentsOffered = !fixedTools && !isCode && !readOnly;
  const codeSpaceId = !fixedTools && isCode && code && setting.space ? setting.space.id : null;
  const agents = agentsOffered
    ? await agentAsksBrief({
        subject: input.session.subject,
        chatId: input.chat.id,
        spaceId: input.chat.spaceId,
        addressedAgentId: input.addressedAgentId ?? null,
      }).catch(briefNotRead)
    : codeSpaceId
      ? await codeBotsBrief({
          subject: input.session.subject,
          chatId: input.chat.id,
          spaceId: codeSpaceId,
          addressedAgentId: input.addressedAgentId ?? null,
        }).catch(briefNotRead)
      : null;
  const agentsBrief = agents?.brief ?? null;
  // Addressed to an agent the person may not ask (or none at all): the
  // turn carries on as an ordinary message, with nothing allowed unasked.
  const addressedAgentId = agents?.addressedAgentId ?? null;
  const hostClient = surface.mcp;
  const hostTools = hostClient
    ? [...surface.tools, ...surface.discoverable.map((entry) => entry.def)].filter(
        (tool) => isHostTool(tool.name) && !denied.has(tool.name) && !lockedTools.has(tool.name)
      )
    : [];
  const botTools = !agentsBrief
    ? []
    : codeSpaceId && code
      ? [
          codeAskBotTool(code.tools, {
            chat: { id: input.chat.id, title: input.chat.title, spaceId: codeSpaceId },
            addressedAgentId,
            host: hostClient
              ? {
                  defs: hostTools,
                  call: (name, args, timeoutMs) => hostClient.callTool(name, args, timeoutMs),
                }
              : null,
            auto,
          }),
        ]
      : chatBotTools({
          chat: { id: input.chat.id, title: input.chat.title, spaceId: input.chat.spaceId },
          addressedAgentId,
        });
  const delegate =
    models === null
      ? null
      : chatDelegateTool({
          surface,
          localTools: chatTools,
          models: models.map(({ id, label, provider, model, isDefault }) => ({
            id,
            label,
            provider,
            model,
            isDefault,
          })),
        });
  // A blocked local tool is withheld the same way a blocked connector tool
  // is: the model is never offered a verb it may not use.
  const baseLocalTools = (
    fixedTools ?? [
      ...chatTools,
      ...(project?.tools ?? []),
      ...(delegate ? [delegate] : []),
      ...botTools,
      ...(code?.tools ?? []),
      ...(auto ? [taskCompleteTool()] : []),
    ]
  ).filter((tool) => !denied.has(tool.def.name));
  // The task list (tasks/tools.ts) is built in: every chat has it, and no
  // preference blocks it — it acts only on the chat's own plan.
  if (!fixedTools) baseLocalTools.push(...taskTools());
  // A tool script (execute-tools.ts): the turn's tools called from one
  // program in the sandbox. Offered where the sandbox runs them; what it
  // may call is settled below, once the turn's tools are all known.
  let localSet: LocalToolSet | null = null;
  let scriptSurface: ScriptSurface | null = null;
  const scripts =
    !fixedTools &&
    !denied.has(EXECUTE_TOOLS_TOOL) &&
    sandboxConfig() !== null &&
    (await sandboxToolScriptsServed().catch(() => false));
  if (scripts) {
    baseLocalTools.push(
      executeToolsTool({
        // Read at the call, not now: the surface is built after the list is.
        surface: {
          get kinds() {
            return scriptSurface?.kinds ?? new Map<string, ToolKind>();
          },
          get unscriptable() {
            return scriptSurface?.unscriptable ?? new Set<string>();
          },
          get layers() {
            return scriptSurface?.layers ?? turnLayers(setting, []);
          },
          get unavailable() {
            return scriptSurface?.unavailable;
          },
        },
        mcp: surface.mcp,
        // A script the reply waits on has half the turn's own clock, so
        // the reply still has time to say what came of it; longer ones
        // work a task in the background.
        inTurnMaxMs: Math.max(
          2 * 60_000,
          Math.floor((setting.limits?.wallClockMs ?? DEFAULT_TURN_LIMITS.wallClockMs) / 2)
        ),
        local: (name) => {
          const set = localSet;
          if (!set?.has(name)) return null;
          return {
            timeoutMs: set.timeoutMsFor(name),
            run: (args, toolContext) => set.run(name, args, toolContext),
          };
        },
      })
    );
  }
  // The chat's own tools nobody has been calling, and no prompt names,
  // wait behind find_tools (tool-offer.ts). Not the ones handed to this
  // turn in particular: a bot to ask, a project's tools, the helper bot.
  const offer = fixedTools ? NO_OFFER : await currentToolOffer();
  const deferrable = new Set(
    [...chatTools, ...(code?.tools ?? []), ...taskTools()].map((tool) => tool.def.name)
  );
  // A chat that holds a preview card keeps the card tools up front: "I
  // already sent that, clear the card" has to find chat_widget_resolve
  // without a search, or the model reaches for the feed's card_* instead.
  if (widgetCardsOf(context.rows, new Map()).length > 0) {
    deferrable.delete(WIDGET_LIST_TOOL);
    deferrable.delete(WIDGET_RESOLVE_TOOL);
  }
  const named = toolsNamedInPrompts();
  const offeredLocalTools = baseLocalTools.map((tool) =>
    tool.deferred !== true &&
    deferrable.has(tool.def.name) &&
    defersBuiltIn(tool.def.name, offer, named)
      ? { ...tool, deferred: true }
      : tool
  );
  const deferredBuiltIns = offeredLocalTools.some(
    (tool, index) => tool.deferred === true && baseLocalTools[index].deferred !== true
  );
  // Offered even with nothing to find: a new chat starts with core
  // connectors only, and its model should still find the tool when asked.
  // What find_tools searches: the enabled connectors' tools beyond the
  // core set, and the local tools not offered up front (platform-tools/).
  // Either way a find makes the tool callable, and a later turn offers it
  // again (recallDiscoveredTools).
  const discoverable: DiscoverableTool[] = [
    ...surface.discoverable,
    ...offeredLocalTools
      .filter((tool) => tool.deferred === true)
      .map((tool) => ({ connector: PLATFORM_CONNECTOR, label: PLATFORM_LABEL, def: tool.def })),
  ];
  // The interview has nothing to find.
  const discoveryTool = setting.about
    ? null
    : findToolsTool(discoverable, {
        alwaysOffer: true,
        unavailable: surface.unavailable === true,
      });
  const localTools = createLocalToolSet(
    discoveryTool ? [...offeredLocalTools, discoveryTool] : offeredLocalTools,
    // Which of the chat's own tools people call decides which are declared.
    fixedTools ? undefined : recordBuiltInCall
  );
  localSet = localTools;
  if (scripts) {
    const kinds = new Map<string, ToolKind>();
    for (const tool of [...surface.tools, ...surface.discoverable.map((entry) => entry.def)]) {
      kinds.set(tool.name, surface.readOnlyTools.has(tool.name) ? 'read' : 'act');
    }
    for (const tool of offeredLocalTools) {
      kinds.set(tool.def.name, tool.readOnly === true ? 'read' : 'act');
    }
    scriptSurface = {
      kinds,
      // No use from a program: the script tool itself, what hands work on,
      // what draws for or asks the person, what ends the turn.
      unscriptable: new Set([
        EXECUTE_TOOLS_TOOL,
        FIND_TOOLS_NAME,
        ASK_FORM_TOOL,
        OFFER_CONNECTORS_TOOL,
        TASK_COMPLETE_TOOL,
        TASK_TOOL_NAMES.wait,
        TASK_TOOL_NAMES.sleep,
        ...(delegate ? [delegate.def.name] : []),
        ...botTools.map((tool) => tool.def.name),
        ...(code?.tools ?? [])
          .map((tool) => tool.def.name)
          .filter((name) => name === CODE_DELEGATE_TOOL),
        ...offeredLocalTools
          .filter((tool) => tool.uiResourceUri !== undefined || drawsMockup(tool.def.name))
          .map((tool) => tool.def.name),
        ...surface.widgetResourceUris.keys(),
      ]),
      unavailable: turnUnavailable(input, setting, code),
      // Decided as Auto mode decides, whatever kind of chat this is.
      layers: {
        ...turnLayers(setting, allowedByTurn(botTools, false)),
        auto: { highRisk: autoHighRisk(setting) },
      },
    };
  }
  return { localTools, discoverable, delegate, botTools, agentsBrief, deferredBuiltIns, scripts };
}
type TurnTools = Awaited<ReturnType<typeof assembleTurnTools>>;

/**
 * The turn's permission policy (turn-runner.model.ts's TurnPermissions):
 * every call is decided by the layers (tool-decision.ts) — blocked ones
 * refused, the organization's locked ones asked, then this chat's own
 * answers, its space's settings and the person's lists for this kind of
 * chat; with nothing said, a read tool runs and an act tool asks — or, in
 * Auto mode, runs unless the person marks it high risk for code spaces.
 * The layers are built once, not on every call.
 */
function turnPermissions(
  input: ExecuteTurnInput,
  setting: TurnSetting,
  context: TurnContext,
  tools: TurnTools
): TurnPermissions {
  const { lockedTools, denied } = setting;
  const { surface, code } = context;
  const layers = turnLayers(setting, allowedByTurn(tools.botTools, tools.scripts, setting.about));
  const unavailable = turnUnavailable(input, setting, code);
  return {
    decide: (name, kind) => decideTool(layers, name, kind),
    locked: lockedTools,
    // A blocked tool's preview card is blocked with it.
    denied: new Set([...denied, ...surface.blockedPreviews]),
    previewOnly: surface.previewOnly,
    ...(unavailable ? { unavailable } : {}),
  };
}

/**
 * The two halves of the prompt that carry the chat: its history and the
 * system prompt. Both are functions too, for the runner's recovery from a
 * context overflow, which rebuilds them after folding the history.
 */
async function turnPrompt(
  input: ExecuteTurnInput,
  setting: TurnSetting,
  context: TurnContext,
  tools: TurnTools
) {
  const { surface, code, person, filesAllowed } = context;
  const { localTools, discoverable, delegate, agentsBrief, deferredBuiltIns } = tools;
  const { toolConfig, readOnly, fixedTools } = setting;
  const historyOf = (from: TurnContext['rows']) =>
    buildHistory(
      from,
      {
        turnId: input.turnId,
        llmModelId: input.llm.modelConfigId,
        providerName: input.llm.providerName,
      },
      input.assistantMessage.id,
      // A code chat's context is for coordinating: earlier turns' tool
      // results are trimmed to their head (request-builder.ts), and the
      // brief says to call again rather than recall.
      { elideEarlierToolResults: setting.isCode }
    );
  const history = historyOf(context.rows);
  // What earlier turns found through find_tools stays offered: the model
  // calls a tool it remembers whether or not its schema is in the request,
  // and only with the schema does it call it right.
  const recalled = recallDiscoveredTools(history, discoverable);
  const sandboxOn = toolConfig.connectors.includes('sandbox') && sandboxConfig() !== null;
  const chartsAllowed = filesAllowed && (await sandboxChartsEnabled());
  // The document road through sandbox_run_python: the same condition
  // chat-local-tools.ts offers chat_write_file's pointer under.
  const pythonAllowed =
    filesAllowed && sandboxOn && (await sandboxScriptsServed().catch(() => false));
  // The hours the person's day runs (Preferences › Briefing), for a time
  // the model proposes: the defaults when they cannot be read.
  const briefingPrefs = await getBriefingPrefs(input.session.subject);
  // What they could connect, for a request that needs something they have
  // not: only where the link tool is there to hand the way over.
  const connectBrief = localTools.has(LINK_TOOL)
    ? await connectBriefFor(input.session.subject)
    : null;
  // A regular chat's prompts are counted, and after a few of them the
  // person is offered the questions about themselves, once
  // (person-context.ts): the chat's page shows the offer above its message
  // box and the questions are asked in a conversation of their own
  // (about-chat.ts), so nothing of it is said to this turn's model.
  if (!setting.about && !context.context.space && !input.chat.temporary && !input.voice) {
    await claimAboutSurvey(input.session.subject);
  }
  // The interview is told the person's document whole, not its shorter version.
  const aboutMarkdown = setting.about
    ? await readPersonContext(input.session.subject)
        .then((about) => about.markdown)
        .catch(() => '')
    : '';
  const interviewNow = new Date();
  const sectionsWith = (summary: string | null) =>
    setting.about
      ? [
          ...buildInterviewSections({
            personName: person?.displayName ?? person?.email ?? null,
            memoryText: context.context.userMemoryText,
            aboutMarkdown,
            teamsText: context.context.teamsText,
            now: interviewNow,
          }),
          ...(summary
            ? [
                {
                  origin: 'summary' as const,
                  text: `Earlier in this conversation (summarized):\n${summary}`,
                  changes: true,
                },
              ]
            : []),
        ]
      : buildSystemSections({
          personName: person?.displayName ?? person?.email ?? null,
          orgName: null,
          space: context.context.space
            ? { ...context.context.space, code: code?.prompt ?? null }
            : null,
          userMemoryText: context.context.userMemoryText,
          aboutPersonText: context.context.aboutPersonText,
          teamsText: context.context.teamsText,
          chatSummary: summary,
          chatFiles: context.context.chatFiles,
          hasTools: surface.tools.length > 0 || localTools.defs().length > 0,
          // The connectors' brief; what the platform keeps behind find_tools
          // is named by its own (hasPlatformTools).
          hasDiscoverableTools: surface.discoverable.length > 0,
          hasDeferredBuiltIns: deferredBuiltIns,
          hasPlatformTools: localTools.has(LINK_TOOL),
          hasKnowledge: surface.tools.some((tool) => tool.name === 'search_knowledge'),
          voice: input.voice === true,
          hasDelegate: delegate !== null,
          hasScripts: localTools.has(EXECUTE_TOOLS_TOOL),
          // A caller with its own local tools offers only those.
          hasTasks: !fixedTools,
          projectBrief: setting.project?.brief ?? null,
          // outlook_search_users is a `microsoft` tool, not a core connector,
          // so it is almost always in `discoverable` rather than offered up
          // front — the brief has to work whichever bucket it is in.
          hasDirectory:
            surface.tools.some((tool) => tool.name === 'outlook_search_users') ||
            surface.discoverable.some((entry) => entry.def.name === 'outlook_search_users'),
          hasSandbox: sandboxOn,
          // The same condition chat-local-tools.ts offers the remember tools under.
          canRemember: !readOnly,
          filesAllowed,
          chartsAllowed,
          pythonAllowed,
          autoMode: setting.auto,
          agentsBrief,
          connectBrief,
          timeZone: input.timeZone ?? null,
          seenTimeZone: input.seenTimeZone ?? null,
          workday: { from: briefingPrefs.activeFrom, to: briefingPrefs.activeTo },
          now: new Date(),
        });
  const sections = sectionsWith(context.chatSummary?.content ?? null);
  return {
    history,
    historyOf,
    sectionsWith,
    sections,
    system: joinSections(sections),
    toolDefs: [...surface.tools, ...recalled, ...localTools.defs()],
  };
}

async function executeTurnBody(
  input: ExecuteTurnInput,
  channel: TurnChannel,
  suspendSignal: AbortSignal,
  prepared: () => void
): Promise<void> {
  // Work the turn started in the background (a background sub-agent,
  // subagent-tasks.ts) holds the tool surface open past the turn's end;
  // the last of them to finish releases it.
  let holds = 0;
  const store = createTurnStore({
    chatId: input.chat.id,
    turnId: input.turnId,
    subject: input.session.subject,
    chatTitle: input.chat.title,
    cipher: input.cipher,
    hasBackgroundWork: () => holds > 0,
    ...(input.chat.kind === 'about' ? { purpose: 'user_context' as const } : {}),
    model: {
      provider: input.llm.providerName,
      model: input.llm.model,
      llmModelId: input.llm.modelConfigId,
    },
  });
  // Every line of the turn names the person and the chat (docs/logging.md);
  // the runner's own lines rely on `actor` and `chat` being set here.
  const person = await whoIs(input.session.subject);
  const log: TurnLog = (message, fields, level = 'warn') =>
    logger[level](message, {
      component: 'chat/turn',
      ...person,
      chat: input.chat.title || 'New chat',
      chatId: input.chat.id,
      turnId: input.turnId,
      ...fields,
    });

  let release: () => Promise<void> = async () => {};
  // The turn is over (or never got going): a tool surface still resolving
  // then releases itself rather than handing a release to nobody.
  let released = false;
  let turnOver = false;
  const releaseUnlessHeld = async () => {
    if (!turnOver || holds > 0 || released) return;
    released = true;
    await release();
  };
  const holdTurn = () => {
    holds += 1;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      holds -= 1;
      void releaseUnlessHeld().catch((error: unknown) =>
        log(
          'the tools opened for {actor}\'s turn in chat "{chat}" were not closed after it: {error}',
          { error: errorMessage(error) }
        )
      );
    };
  };
  // Everything before the model's first token is time the person waits in
  // silence (a voice turn most of all), so the reads run side by side
  // wherever one does not feed another, and the whole is logged.
  const preparingSince = Date.now();
  try {
    const setting = await readTurnSetting(input);
    // The release is taken the moment it is known, so a failure among the
    // other reads still revokes the token.
    const surfacing = startToolSurface(input, setting).then((surface) => {
      if (released) void surface.release();
      else release = surface.release;
      return surface;
    });
    const context = await loadTurnContext(input, setting, surfacing, { channel, log });
    const { surface } = context;
    // Org policy on PHI connectors (phiConnectorsRequireCoveredModel): with
    // Mirth, OnBase or file-share tools in reach — offered up front or
    // behind find_tools — the model must be one the org records a BAA for.
    // Checked here, where the surface is first known; a refusal ends the
    // turn with the reason, never a generic failure.
    const phiRefusal = phiCoveredModelRefusal(
      input.settings?.phiConnectorsRequireCoveredModel ?? false,
      [...surface.tools.map((tool) => tool.name), ...surface.discoverable.map((t) => t.def.name)],
      input.llm
    );
    if (phiRefusal) throw new TurnRefused(phiRefusal);
    const localContext = turnLocalContext(input, setting, context, {
      store,
      channel,
      holdTurn,
      log,
      person,
    });
    const tools = await assembleTurnTools(input, setting, context, localContext, log);
    const { localTools, discoverable } = tools;
    const prompt = await turnPrompt(input, setting, context, tools);
    // What this chat's requests carry besides its messages, kept for the
    // context meter and the next turn's compaction check. Not worth
    // failing a turn over.
    void setRequestOverhead(input.chat.id, overheadTokensOf(prompt.system, prompt.toolDefs)).catch(
      (error: unknown) =>
        log(
          'the size of the prompt for {actor}\'s chat "{chat}" was not stored; the context meter and the next compaction check use the last size stored: {error}',
          { error: errorMessage(error) }
        )
    );
    // The provider turned the request down for size: fold the older history
    // now, rebuild both halves of the prompt that carry it, and let the
    // runner ask again. Null when there was nothing worth folding.
    const recoverFromContextOverflow = async () => {
      try {
        const compacted = await compactChat({
          chatId: input.chat.id,
          subject: input.session.subject,
          llm: input.llm,
          createdBy: 'auto',
          cipher: input.cipher,
          onProgress: (progress) =>
            channel.emit({ type: 'compaction_progress', turnId: input.turnId, ...progress }),
        });
        if (!compacted) return null;
        const fresh = await listMessages(input.chat.id, input.cipher);
        const summary = await latestChatSummary(input.chat.id, input.cipher);
        channel.emit({
          type: 'compaction_progress',
          turnId: input.turnId,
          foldedSoFar: compacted.foldedCount,
          totalToFold: compacted.foldedCount,
          status: 'done',
        });
        const systemSections = prompt.sectionsWith(summary?.content ?? null);
        return {
          history: prompt.historyOf(fresh),
          system: joinSections(systemSections),
          systemSections,
        };
      } catch (error) {
        log(
          '{actor}\'s chat "{chat}" outgrew the model\'s context window and its older messages could not be folded; the reply fails: {error}',
          { error: errorMessage(error) }
        );
        return null;
      }
    };
    log(
      '{actor}\'s turn in chat "{chat}" was ready for the model in {preparedMs} ms',
      {
        preparedMs: Date.now() - preparingSince,
        tools: surface.tools.length,
        voice: input.voice,
        resumed: input.resume !== undefined,
      },
      'debug'
    );
    // The loop's own heartbeat takes over from here.
    prepared();

    await context.titling;
    const outcome = await runChatTurn(
      {
        llm: input.llm,
        tools: [...prompt.toolDefs].sort((a, b) => a.name.localeCompare(b.name)),
        mcp: surface.mcp,
        localTools,
        localContext,
        readOnlyTools: new Set([...surface.readOnlyTools, ...localTools.readOnlyNames()]),
        concurrentTools: new Set(localTools.concurrentNames()),
        widgetResourceUris: new Map([
          ...surface.widgetResourceUris,
          ...localTools.widgetResourceUris(),
        ]),
        discoverableTools: discoverable.map((entry) => entry.def),
        permissions: turnPermissions(input, setting, context, tools),
        ...(setting.auto
          ? {
              autoContinue: {
                doneTool: TASK_COMPLETE_TOOL,
                nudge: AUTO_NUDGE_TEXT,
                maxContinues: AUTO_MAX_CONTINUES,
                subagentTool: CODE_DELEGATE_TOOL,
              },
            }
          : {}),
        suspendSignal,
        recoverFromContextOverflow,
        channel,
        store,
        log,
        ...(setting.limits ? { limits: setting.limits } : {}),
      },
      {
        turnId: input.turnId,
        assistantMessage: input.assistantMessage,
        system: prompt.system,
        systemSections: prompt.sections,
        userText: userTextOrigin(context.rows, [
          SILENT_REPLY_NUDGE,
          AUTO_NUDGE_TEXT,
          ELIDED_PICTURE_NOTE,
        ]),
        history: prompt.history,
        thinkingBudget: input.thinkingBudget,
        ...(context.code?.prelude ? { prelude: [context.code.prelude] } : {}),
        ...(input.resume ? { resume: input.resume.seed } : {}),
      }
    );
    // Only a reply that actually landed is news — a canceled or interrupted
    // turn is the person's own doing, and a failure has nothing to page
    // them about. Only the owner can ever start a turn, so they're the
    // only one waiting on it.
    if (outcome.status === 'completed' && !setting.about) {
      notifyChatReplyDesktop({
        ownerSubject: input.session.subject,
        chatId: input.chat.id,
        chatTitle: input.chat.title,
      });
    }
  } catch (error) {
    // A failure while the process is going down (a pool closing under a
    // read, say) is the shutdown's, not the turn's: leave it for a resume.
    if (suspendSignal.aborted) {
      log(
        '{actor}\'s turn in chat "{chat}" was left for another process to resume, as this one went down before the model ran: {error}',
        { error: errorMessage(error) },
        'info'
      );
      try {
        await suspendTurn(input.turnId, input.resume?.seed.iterations ?? 0);
      } catch (suspendError) {
        // The stale heartbeat says the same thing to the sweep.
        log(
          '{actor}\'s turn in chat "{chat}" could not be marked for a resume; the sweep finds it by its stale heartbeat: {error}',
          { error: errorMessage(suspendError) }
        );
      }
      channel.close();
      return;
    }
    log(
      '{actor}\'s turn in chat "{chat}" failed before the model ran; no reply was made: {error}',
      {
        error: errorMessage(error),
        ...(error instanceof TurnRefused
          ? {}
          : { stack: error instanceof Error ? error.stack : undefined }),
      },
      error instanceof TurnRefused ? 'warn' : 'error'
    );
    const failure =
      error instanceof TurnRefused ? error.message : 'The reply could not be started.';
    try {
      await store.flushAssistant(input.assistantMessage.id, [], {
        status: 'failed',
        error: failure,
      });
      await finishTurn(input.turnId, {
        status: 'failed',
        error: failure,
        iterations: 0,
        inputTokens: 0,
        outputTokens: 0,
      });
    } catch (recordError) {
      // The janitor marks it interrupted.
      log(
        '{actor}\'s turn in chat "{chat}" failed and could not be marked failed; the janitor ends it once its heartbeat goes stale: {error}',
        {
          error: errorMessage(recordError),
          stack: recordError instanceof Error ? recordError.stack : undefined,
        },
        'error'
      );
    }
    channel.emit({
      type: 'turn_end',
      turnId: input.turnId,
      status: 'failed',
      error: failure,
    });
    channel.close();
  } finally {
    turnOver = true;
    await releaseUnlessHeld();
  }
}

/**
 * Run one of a turn's own tools again after the turn is over, on the
 * tools, layers and connector token the turn would have: how a
 * background tool script is picked up after a restart
 * (script-recovery.ts). No model is called and nothing is written to the
 * thread. Whatever the call leaves working in the background holds the
 * tool surface open, as in a turn, and the last of it releases it.
 * Null when the turn does not offer the tool any more.
 */
export async function runTurnToolAgain(
  input: ExecuteTurnInput,
  call: { name: string; toolUseId: string; args: Record<string, unknown> },
  extra: { scriptPickedUp?: boolean } = {}
): Promise<Awaited<ReturnType<LocalToolSet['run']>> | null> {
  const channel = openTurnChannel(input.turnId);
  let holds = 0;
  const store = createTurnStore({
    chatId: input.chat.id,
    turnId: input.turnId,
    subject: input.session.subject,
    chatTitle: input.chat.title,
    cipher: input.cipher,
    hasBackgroundWork: () => holds > 0,
    ...(input.chat.kind === 'about' ? { purpose: 'user_context' as const } : {}),
    model: {
      provider: input.llm.providerName,
      model: input.llm.model,
      llmModelId: input.llm.modelConfigId,
    },
  });
  const person = await whoIs(input.session.subject);
  const log: TurnLog = (message, fields, level = 'warn') =>
    logger[level](message, {
      component: 'chat/turn',
      ...person,
      chat: input.chat.title || 'New chat',
      chatId: input.chat.id,
      turnId: input.turnId,
      ...fields,
    });
  let release: () => Promise<void> = async () => {};
  let over = false;
  let released = false;
  const releaseUnlessHeld = async () => {
    if (!over || holds > 0 || released) return;
    released = true;
    channel.close();
    await release().catch((error: unknown) =>
      log(
        'the tools opened to pick up a script in {actor}\'s chat "{chat}" were not closed after it: {error}',
        { error: errorMessage(error) }
      )
    );
  };
  const holdTurn = () => {
    holds += 1;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      holds -= 1;
      void releaseUnlessHeld();
    };
  };
  try {
    const setting = await readTurnSetting(input);
    const surfacing = startToolSurface(input, setting).then((surface) => {
      release = surface.release;
      return surface;
    });
    const context = await loadTurnContext(input, setting, surfacing, { channel, log });
    const localContext = turnLocalContext(input, setting, context, {
      store,
      channel,
      holdTurn,
      log,
      person,
    });
    const tools = await assembleTurnTools(input, setting, context, localContext, log);
    if (!tools.localTools.has(call.name)) return null;
    return await tools.localTools.run(call.name, call.args, {
      ...localContext,
      ...extra,
      toolUseId: call.toolUseId,
    });
  } finally {
    over = true;
    await releaseUnlessHeld();
  }
}

/** What the system prompt says about the space and the files at hand. */
export async function chatPromptContext(
  chat: ChatRow,
  space: Awaited<ReturnType<typeof getSpaceRow>>,
  /** The space's cipher (chat-keys.ts), when the chat is in one. */
  spaceCipher: ContentCipher | null
): Promise<{
  space: Parameters<typeof buildSystemSections>[0]['space'];
  userMemoryText: Parameters<typeof buildSystemSections>[0]['userMemoryText'];
  aboutPersonText: string | null;
  teamsText: string | null;
  chatFiles: Parameters<typeof buildSystemSections>[0]['chatFiles'];
}> {
  const [chatFiles, spaceFiles] = await Promise.all([
    listAttachments({ chatId: chat.id }),
    space ? listSpaceArtifacts(space.id) : Promise.resolve([]),
  ]);
  const shape = (row: {
    id: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
  }) => ({
    id: row.id,
    filename: row.filename,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
  });
  // An artifact the space keeps "always" travels in full with every
  // turn; its text opens under its own key, as the chat's owner reads it
  // through the space (artifact-access.ts).
  const alwaysFiles: { id: string; filename: string; text: string }[] = [];
  for (const row of spaceFiles) {
    if (row.mode !== 'always' || row.extractStatus !== 'done' || !space) continue;
    const access = await resolveArtifactAccess(chat.ownerSubject, row, space.id);
    const text = access ? await getAttachmentText(row.id, access.cipher) : null;
    if (text && !text.startsWith('[content unavailable')) {
      alwaysFiles.push({ id: row.id, filename: row.filename, text });
    }
  }
  return {
    space:
      space && spaceCipher
        ? {
            name: space.name,
            instructions: openSpaceInstructions(space, spaceCipher),
            memoryText: await spaceMemoryText(space.id, spaceCipher),
            files: spaceFiles.map((row) => ({ ...shape(row), mode: row.mode })),
            alwaysFiles,
            code: null,
          }
        : null,
    // A temporary chat is told nothing it was not told in it (temporary.ts).
    userMemoryText:
      space || chat.temporary ? null : renderUserMemory(await readUserMemory(chat.ownerSubject)),
    // What the person told Renkei about themselves goes with them into
    // every chat, a space's too; a temporary chat is told nothing.
    aboutPersonText: chat.temporary ? null : await aboutPersonForPrompt(chat.ownerSubject),
    teamsText: chat.temporary ? null : await teamsForPrompt(chat.ownerSubject),
    // A chat upload kept for the space is both the chat's and the
    // space's; it is listed once, where every chat in the space sees it.
    chatFiles: chatFiles.filter((row) => !spaceFiles.some((held) => held.id === row.id)).map(shape),
  };
}

async function spaceMemoryText(spaceId: string, cipher: ContentCipher): Promise<string | null> {
  return renderSpaceMemory(await readSpaceMemory(spaceId, cipher));
}
