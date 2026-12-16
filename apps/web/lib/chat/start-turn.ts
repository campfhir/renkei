/**
 * why: `startChatTurn` does only what must happen before the response (pick
 * the model, redact and store the person's message, open the turn row and
 * the empty assistant row) and hands the rest to `defer`, which defaults
 * to Next's after(): the response goes out at once with the ids the page
 * needs to start listening, and the model work runs to completion behind it.
 *
 * invariant: this is the one write path that creates a turn, and the
 * database refuses a second running turn. Whatever happens in
 * `executeChatTurn`, the rows are left settled and the turn's token revoked.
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
import { sandboxChartsEnabled, sandboxConfig, sandboxScriptsServed } from '@renkei/sandbox-client';
import { CODE_TURN_LIMITS, codeSpaceContext, codeToolsRefusal } from '@/lib/code/turn';
import { localCodeContext, localMachineReady, machineToolsRefusal } from '@/lib/code/local/turn';
import { CODE_DELEGATE_TOOL } from '@/lib/code/delegate';
import { CODE_ASK_BOT_TOOL, codeAskBotTool, codeBotsBrief, isHostTool } from '@/lib/code/bot-ask';
import { chatDelegateTool } from './chat-delegate';
import { listChatModels } from './models';
import { tenantBlobStoreConfigured } from '@renkei/blob-store';
import { logger } from '@/lib/logger';
import { who, whoIs } from '@/lib/log-actor';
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
import { buildHistory, buildSystemPrompt } from './request-builder';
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
import { decideTool } from './tool-decision';
import {
  DEFAULT_HIGH_RISK_PREFS,
  getBriefingPrefs,
  getHighRiskPrefs,
  highRiskTest,
} from '@renkei/user-prefs';
import { resolveChatToolSurface, type DiscoverableTool } from './tool-surface';
import { createLocalToolSet, type LocalTool } from './local-tools';
import { findToolsTool, recallDiscoveredTools } from './tool-discovery';
import { PLATFORM_CONNECTOR, PLATFORM_LABEL } from './platform-tools';
import { LINK_TOOL } from './platform-tools/navigation';
import { openTurnChannel, type TurnChannel } from './turn-events';
import { createTurnStore } from './turn-store';
import { runChatTurn, DEFAULT_TURN_LIMITS, type TurnResumeSeed } from './turn-runner';
import { chatLocalTools } from './chat-local-tools';
import { autoTitleChat } from './chat-title-tools';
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
 * security: the hard ceiling on one Send. Past this, even chunking is
 * refused: an abuse/DoS guard, not a working limit (see PASTE_CHUNK_CHARS
 * below).
 */
export const USER_MESSAGE_MAX_CHARS = 1_000_000;

/**
 * why: a paste past this size is split across several `prompt` rows, not
 * stored as one giant message. The number matches attachments.ts's
 * INLINE_EXCERPT_CHARS, so a huge paste and a huge file excerpt land at the
 * same working size. Boundaries prefer the last newline so a chunk rarely
 * cuts mid-line.
 *
 * invariant: the chunks always concatenate back to the original text
 * exactly: resend.ts's unedited-resend path depends on that to reconstruct it.
 */
const PASTE_CHUNK_CHARS = 40_000;

/** invariant: chunks.join('') === text always. */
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
 * invariant: a single row when the text fits; otherwise one row per chunk,
 * with the extra blocks (attachment excerpts) riding the last one, where
 * they always sat: right after the person's own text.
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
 * why: thinking spends part of the output budget; keep room for the answer.
 *
 * vendor: only the older Anthropic models take a budget. The 4.6-and-later
 * generations decide their own depth, and the adapter turns the switch into
 * adaptive thinking with its summary returned instead.
 */
const THINKING_SHARE = 0.6;
const THINKING_MAX = 16_000;

/**
 * why: replies one person may have running at once, across their chats. One
 * per chat is already the rule, and each holds a model call and an SSE
 * stream, so a script opening chats in a loop cannot drain the model budget
 * or the server's connections. Several parallel chats stay well inside it.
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
  /** invariant: the person is at their token limit, or at this model's; the message says which. */
  | 'TOKEN_LIMIT'
  | 'CONTENT_KEY'
  /**
   * why: a local code space's chat whose machine is not connected has its
   * work in files only that machine has, so nothing is started; the message
   * waits in the queue until it is back.
   */
  | 'MACHINE_OFFLINE'
  | 'DB_ERROR';

export interface StartedTurn {
  turnId: string;
  userMessageId: string;
  /** why: the user row's place in the chat, for a page that shows it before the stream opens. */
  userMessageSeq: number;
  userMessageCreatedAt: string;
  assistantMessageId: string;
}

export interface StartTurnInput {
  session: { subject: string; roles: string[] };
  chatId: string;
  text: string;
  /**
   * invariant: the excerpts of the prompt's own attachments are added here,
   * under the chat's cipher, so callers pass only `attachmentIds`.
   */
  extraBlocks?: LlmContentBlock[];

  attachmentIds?: string[];
  llmModelId?: string | null;
  /** invariant: the message came from a voice conversation; the reply is written to be heard. */
  voice?: boolean;
  /** invariant: the person's IANA zone, from their browser (time-zone.ts); null when it did not say. */
  timeZone?: string | null;
  /**
   * why: where the person reached the app, from the request that sent the
   * message (lib/get-origin.ts). The app stands behind a proxy, so a link a
   * tool hands back is built on this, never on this process's host.
   *
   * invariant: absent for a turn no request started (a woken chat); the
   * deployment's declared address stands in.
   */
  origin?: string | null;
  /**
   * invariant: how the user row is stored and shown. A 'prompt' is what the
   * person typed, their bubble; a 'note' is what they did outside the
   * composer, shown as a small line in the margin, never as a bubble; a
   * 'decision' is what they decided on a preview card (widget-tools.ts),
   * which the card's own receipt shows, so the thread draws nothing for it.
   * Either way the row is the model's cue to reply.
   */
  kind?: 'prompt' | 'note' | 'decision';
  /**
   * invariant: the id the client gave this send, the same on every retry of
   * it. A send whose id already opened a turn is answered with that turn, and
   * nothing is posted again (chat_turns.send_id).
   */
  sendId?: string | null;
  /**
   * invariant: the agent the person addressed this message to (@-mention in
   * the composer, agent-asks.ts): the chat hands it the task without asking
   * again. Ignored unless the person may ask that agent.
   */
  addressedAgentId?: string | null;
  defer?: (task: () => Promise<void>) => void;
}

/** invariant: a send's id is a UUID; anything else reads as none. */
export function sendIdOf(value: unknown): string | null {
  return typeof value === 'string' && isUuid(value) ? value.toLowerCase() : null;
}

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
 * why: a retry after its answer was lost (a dropped connection, a server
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
 * invariant: Send's rows go in one write (the store's transaction): the
 * turn, the person's prompt rows, the empty assistant row, and the prompt's
 * own uploads pointed at its last row. The database refuses a second
 * running turn; any other failure is thrown, for the caller's log.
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
    /** invariant: another try of the same send opened the turn first; this is its answer. */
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
      // why: two tries of one send at once: the other opened it.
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
  // why: asked before anything that could refuse it, so the retry of a send
  // that did start gets its reply back, not "a reply is already in progress".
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
  const requestedModel =
    input.llmModelId !== undefined && input.llmModelId !== null && isUuid(input.llmModelId)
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

  // why: before anything is saved, so a person at their limit starts no new
  // turn. A turn already running is not looked at again, so it finishes.
  const block = await checkTokenLimit(input.session.subject, llm.modelConfigId);
  if (block) {
    // why: the name the person picked it by, from the roster; the vendor's name if that cannot be read.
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
        // why: for a process that resumes this turn after this one is gone
        // (turn-recovery.ts): the session's roles, the voice flag and the zone.
        runner: {
          roles: input.session.roles,
          voice: input.voice === true,
          timeZone: input.timeZone ?? null,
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
      titleIfMissing: deriveTitle(text || 'Attachment'),
      // invariant: the switch is sticky: the chat remembers the model it last used.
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
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return err('DB_ERROR' as const);
  }
  return ok(started);
}

export interface ExecuteTurnInput {
  addressedAgentId?: string | null;
  session: { subject: string; roles: string[] };
  chat: ChatRow;
  /** invariant: the chat's cipher (access.cipher; chat-keys.ts for a resumed turn). */
  cipher: ContentCipher;
  turnId: string;
  assistantMessage: { id: string; seq: number; createdAt: Date };
  llm: ResolvedLlm;
  thinkingBudget: number | null;
  settings: OrgSettings | null;
  localTools?: LocalTool[];

  voice?: boolean;

  timeZone?: string | null;

  origin?: string | null;
  /**
   * invariant: set for a turn another process left running
   * (turn-recovery.ts): the rows are already reconciled, `assistantMessage`
   * is the fresh row to stream into, and `seed` is what the loop's counters
   * had reached.
   */
  resume?: { seed: TurnResumeSeed };
}

/** invariant: how often the turn row is touched before the runner's own heartbeat takes over. */
const PREPARING_HEARTBEAT_MS = 2_000;

/**
 * why: a turn the org's policy stops before the model runs. The message is
 * for the person, verbatim, where an unexpected failure gets a generic line.
 */
export class TurnRefused extends Error {}

export async function executeChatTurn(input: ExecuteTurnInput): Promise<void> {
  // why: going down already, so nothing here should start. The row is marked
  // for the sweep the way a turn suspended mid-loop is.
  if (isShuttingDown()) {
    await suspendTurn(input.turnId, input.resume?.seed.iterations ?? 0);
    return;
  }
  const channel = openTurnChannel(input.turnId);
  // why: shutdown reaches the loop through this signal (turn-runner.ts), and
  // the shutdown waits for this turn to have written its suspension: that is
  // the `settled` promise the listener hands back.
  const suspend = new AbortController();
  let settle = () => {};
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const unsubscribeShutdown = onShutdown(() => {
    suspend.abort();
    return settled;
  });
  // why: the runner heartbeats the row only once its loop starts. Everything
  // before that (the tool surface, compaction, the checkout) can take a
  // while, and a row nobody touches for that long looks like a dead process
  // to the recovery sweep. So the row is touched here until the loop takes
  // over; a cancel clicked meanwhile reaches the channel.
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
            error: error instanceof Error ? error.message : String(error),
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
    // why: a wait that came due while this turn ran (a background sub-agent
    // finished, the person completed a task) was left for now: look again.
    if (!suspend.signal.aborted) wakeSoon(input.chat.id);
  }
}

async function executeTurnBody(
  input: ExecuteTurnInput,
  channel: TurnChannel,
  suspendSignal: AbortSignal,
  prepared: () => void
): Promise<void> {
  // invariant: work the turn started in the background (a background
  // sub-agent, subagent-tasks.ts) holds the tool surface open past the turn's
  // end; the last of them to finish releases it.
  let holds = 0;
  const store = createTurnStore({
    chatId: input.chat.id,
    turnId: input.turnId,
    subject: input.session.subject,
    chatTitle: input.chat.title,
    cipher: input.cipher,
    hasBackgroundWork: () => holds > 0,
    model: {
      provider: input.llm.providerName,
      model: input.llm.model,
      llmModelId: input.llm.modelConfigId,
    },
  });
  const log = (
    message: string,
    fields: Record<string, unknown>,
    level: 'debug' | 'warn' | 'error' = 'warn'
  ) =>
    logger[level](message, {
      component: 'chat/turn',
      subject: input.session.subject,
      chatId: input.chat.id,
      turnId: input.turnId,
      ...fields,
    });

  let release: () => Promise<void> = async () => {};
  // why: the turn is over (or never got going), so a tool surface still
  // resolving then releases itself; a release handed back would reach nobody.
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
        log('chat tool surface release failed: {message}', {
          message: error instanceof Error ? error.message : String(error),
        })
      );
    };
  };
  // why: everything before the model's first token is time the person waits
  // in silence (a voice turn most of all), so the reads below run side by
  // side wherever one does not feed another, and the whole is logged.
  const preparingSince = Date.now();
  try {
    const space = input.chat.spaceId ? await getSpaceRow(input.chat.spaceId) : null;
    // security: a chat about a project (lib/projects/ask.ts) tells its
    // assistant the project as the asker has it today. A stakeholder's chat has
    // the project's tools, held to what a stakeholder may do, and no other
    // tool; everyone else also has their own beside them.
    const project = input.chat.projectId
      ? await projectAsk(input.chat.projectId, input.session.subject)
      : null;
    const fixedTools = input.localTools ?? (project?.readOnly ? project.tools : undefined);
    // invariant: the space's content (instructions, memory, files) is under its own key.
    const spaceCipher = space ? await spaceCipherById(space.id) : null;
    const defaultsKind = space?.kind === 'code' ? 'code' : 'chat';
    // security: this chat's sandbox tools stage in its code space's scratch
    // space, else its own, never another chat's (sandbox-scope.ts).
    const sandboxScope = sandboxScopeOf(input.chat, space);
    // why: the defaults are only consulted when neither the chat nor the space
    // has its own toolset, so a cache miss here never costs a chat that already
    // has one. A code space's chat reads the person's code-space default,
    // never their chat default (tool-prefs.ts keeps the two apart).
    //
    // why: fresh, because "always allow" clicked in another chat a moment ago,
    // or a tool just blocked on the Preferences page, must hold for this turn
    // too. Auto mode's high-risk list is fresh like the permissions: a list
    // just saved under Preferences › Code spaces holds from the next Send.
    const autoWanted =
      space?.kind === 'code' && input.chat.autoMode && !(input.settings?.readOnly ?? false);
    const [userDefault, permissionPrefs, codeHighRisk] = await Promise.all([
      input.chat.toolConfig || space?.toolConfig
        ? null
        : getDefaultChatTools(input.session.subject, { kind: defaultsKind }),
      // invariant: the person's lists are per kind of chat: ordinary, chat space, code space.
      getChatToolPermissionPrefs(input.session.subject, {
        fresh: true,
        kind: sessionKindOf(space),
      }),
      autoWanted ? getHighRiskPrefs(input.session.subject, 'code', { fresh: true }) : null,
    ]);
    // invariant: the layers that decide every call (tool-decision.ts): the
    // organization's locks, the person's lists for this kind of chat, the
    // space's settings, this chat's own answers.
    const lockedTools = new Set(input.settings?.lockedHighRiskTools ?? []);
    const chatAnswers = input.chat.toolAnswers ?? NO_CHAT_TOOL_ANSWERS;
    const spaceSettings = space ? (space.toolSettings ?? NO_SPACE_TOOL_SETTINGS) : null;
    // why: a code space's chats always carry the Bitbucket connector on top of
    // whatever was chosen (tool-config.ts): the code_* tools push, the
    // connector's tools open the pull request.
    const chosenTools = spaceToolConfig(
      effectiveToolConfig(
        input.chat.toolConfig,
        space?.toolConfig ?? null,
        userDefault,
        defaultsKind
      ),
      space?.kind
    );
    // security: a stakeholder's chat on a project has the project's tools and nothing else (lib/projects/ask.ts).
    const toolConfig = project?.readOnly ? { connectors: [PROJECTS_CONNECTOR] } : chosenTools;
    // why: a code space's turn is a working session with far higher limits
    // than an ordinary chat's (lib/code/turn.ts); the tool surface lives as
    // long as the turn may.
    const limits = space?.kind === 'code' ? CODE_TURN_LIMITS : undefined;
    const wallClockMs = limits?.wallClockMs ?? DEFAULT_TURN_LIMITS.wallClockMs;
    // invariant: the token must outlive the longest the turn can run: its wall
    // clock plus every minute it may spend parked behind a permission ask.
    const permissionWaitMs = limits?.permissionWaitMs ?? DEFAULT_TURN_LIMITS.permissionWaitMs;
    const denied = new Set([...permissionPrefs.alwaysDeny, ...chatAnswers.deny]);
    // why: the slowest read of the lot (a token minted, then the app's own MCP
    // endpoint asked three times over HTTP), so it runs while the rest of the
    // turn's context is read. The release is taken the moment it is known, so
    // a failure among the other reads still revokes the token.
    const surfacing = resolveChatToolSurface({
      subject: input.session.subject,
      roles: input.session.roles,
      // invariant: a temporary chat is offered no memory connector (temporary.ts).
      config: input.chat.temporary ? withoutMemoryConnectors(toolConfig) : toolConfig,
      ttlSeconds: Math.ceil((wallClockMs + permissionWaitMs) / 1000) + 15 * 60,
      excluded: denied,
      sandboxScope,
      // invariant: acts go through preview cards, except a code space's code-work
      // connectors when the chat is in auto mode (tool-surface.ts).
      ...(space?.kind === 'code' && input.chat.autoMode && !(input.settings?.readOnly ?? false)
        ? { directConnectors: new Set(AUTO_DIRECT_CONNECTORS) }
        : {}),
      // why: a code chat is told to open the pull request by name, so those
      // tools are offered up front, not behind find_tools.
      ...(defaultsKind === 'code' ? { eager: { tools: CODE_SPACE_EAGER_TOOLS } } : {}),
      // why: a chat about a project is offered the project's tools by name.
      ...(project ? { eager: { tools: PROJECT_TOOLS } } : {}),
    }).then((surface) => {
      if (released) void surface.release();
      else release = surface.release;
      return surface;
    });

    const readOnly = input.settings?.readOnly ?? false;
    const [initialRows, person, filesAllowed, code, context, models, surface] = await Promise.all([
      listMessages(input.chat.id, input.cipher),
      getIdentityDisplay(input.session.subject),
      tenantBlobStoreConfigured(),
      // invariant: a code space's checkout, when it is there to work in, gives
      // the code_* tools bound to it, and what the prompt says about it either
      // way. A local code space has no checkout: its tools run on the person's
      // connected machine (lib/code/local/turn.ts).
      space?.local
        ? localCodeContext(space, input.session.subject)
        : space?.kind === 'code'
          ? codeSpaceContext(space, {
              subject: input.session.subject,
              roles: input.session.roles,
              chat: { id: input.chat.id, workspaceId: input.chat.workspaceId },
              // security: someone the space is no longer shared with reads as a viewer:
              // their chat keeps its history, not the tools that change things.
              spaceRole:
                (await resolveResourceAccess(input.session.subject, 'space', space.id))?.role ??
                'viewer',
              // why: auto mode's sub-agents run long (delegate.ts).
              auto: input.chat.autoMode && !readOnly,
            })
          : null,
      chatPromptContext(input.chat, space, spaceCipher),
      // invariant: the roster a chat's sub-agent picks from. A code space's chat
      // has no such sub-agent (see `delegate` below), nor does a caller with its
      // own local tools.
      fixedTools || space?.kind === 'code' ? null : listChatModels(),
      surfacing,
    ]);
    // why: compaction runs before history is built, not as a background sweep:
    // the guarantee is that THIS turn's request stays bounded. A failed or
    // unavailable model leaves every message as it was for the next turn's
    // check to retry; it is never a reason to fail the turn that triggered it.
    let rows = initialRows;
    // why: a chat's first prompt is titled by the model beside the reply
    // (chat-title-tools.ts). It is started here and awaited just before the
    // loop, so the sidebar's refresh at turn end already shows the title.
    const firstPrompt = input.chat.autoTitleAsked ? '' : latestUserPrompt(rows);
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
          llm: input.llm,
          createdBy: 'auto',
          cipher: input.cipher,
          messages: rows,
          onProgress: (progress) =>
            channel.emit({ type: 'compaction_progress', turnId: input.turnId, ...progress }),
        });
        if (compacted) rows = await listMessages(input.chat.id, input.cipher);
        // why: the pass's own end, so the thread's card does not take a reply
        // that fails later for a fold that did not.
        channel.emit({
          type: 'compaction_progress',
          turnId: input.turnId,
          foldedSoFar: compacted?.foldedCount ?? 0,
          totalToFold: compacted?.foldedCount ?? 0,
          status: 'done',
        });
      } catch (error) {
        log('chat auto-compaction failed: {message}', {
          message: error instanceof Error ? error.message : String(error),
        });
        channel.emit({
          type: 'compaction_progress',
          turnId: input.turnId,
          foldedSoFar: 0,
          totalToFold: 0,
          status: 'failed',
        });
      }
    }
    // security: org policy on PHI connectors
    // (phiConnectorsRequireCoveredModel): with Mirth, OnBase or file-share
    // tools in reach, offered up front or behind find_tools, the model must be
    // one the org records a BAA for. Checked here, where the surface is first
    // known; a refusal ends the turn with the reason, never a generic failure.
    const phiRefusal = phiCoveredModelRefusal(
      input.settings?.phiConnectorsRequireCoveredModel ?? false,
      [...surface.tools.map((tool) => tool.name), ...surface.discoverable.map((t) => t.def.name)],
      input.llm
    );
    if (phiRefusal) throw new TurnRefused(phiRefusal);
    const chatSummary = await latestChatSummary(input.chat.id, input.cipher);
    const localContext = {
      subject: input.session.subject,
      actor: who(input.session),
      roles: input.session.roles,
      holdTurn,
      chatId: input.chat.id,
      cipher: input.cipher,
      ...(spaceCipher ? { spaceCipher } : {}),
      spaceId: input.chat.spaceId,
      temporary: input.chat.temporary,
      sandboxScope,
      // why: links a tool hands back start here (platform-tools/shared.ts).
      ...(input.origin ? { origin: input.origin } : {}),
      timeZone: input.timeZone ?? null,
      userEmail: person?.email ?? null,
      readOnly,
      llm: input.llm,
      // invariant: the person's own words for this turn: the image tool's prompt, verbatim.
      userPrompt: latestUserPrompt(rows),
      recordImageUsage: (report: ImageUsageReport) =>
        recordImageUsage({
          ...report,
          subject: input.session.subject,
        }),
      recordUsage: (usage: LlmUsage, model?: LlmCallModel | null) =>
        store.recordUsage(usage, model),
      emitProgress: (progress: { foldedSoFar: number; totalToFold: number }) =>
        channel.emit({ type: 'compaction_progress', turnId: input.turnId, ...progress }),
      // why: a card the model marks decided (chat_widget_resolve) flips in the
      // open thread as the tool returns; the row it wrote is what every later
      // load reads (chat-view.ts).
      emitWidgetDecision: (decision: { stateKey: string; state: WidgetDecisionState }) =>
        channel.emit({ type: 'widget_decided', turnId: input.turnId, ...decision }),
      // why: after the model changed preferences (renkei_set_preferences), the
      // open page re-renders what they decide as the tool returns.
      emitPreferencesChanged: (change: { documents: string[] }) =>
        channel.emit({ type: 'preferences_changed', turnId: input.turnId, ...change }),
      // invariant: a chat's sub-agents (code_delegate in a code space,
      // chat_delegate anywhere else) keep their runs (subagent-runs.ts) and
      // report progress on the turn's stream; nothing of theirs enters this
      // turn's history but the report.
      subagents: createSubagentRecorder(
        {
          chatId: input.chat.id,
          turnId: input.turnId,
          cipher: input.cipher,
        },
        (subagent) => channel.emit({ type: 'subagent_progress', turnId: input.turnId, subagent }),
        log
      ),
    };
    // invariant: auto mode (auto-mode.ts) is a code space's way of working: its
    // tools run unasked and the turn carries on until task_complete.
    //
    // why: read off the chat row the turn started from, so a switch flipped
    // mid-turn takes effect on the next Send, never halfway through.
    const auto = space?.kind === 'code' && input.chat.autoMode && !readOnly;
    // invariant: an ordinary chat's sub-agent (chat-delegate.ts) works over the
    // turn's reading tools, connector and local alike, on a model picked from
    // the org's roster. A code space's chat has code_delegate instead, over
    // its checkout, and is not offered a second way to delegate.
    const chatTools = fixedTools ?? (await chatLocalTools(localContext, toolConfig, filesAllowed));
    // invariant: agents in chat (agent-asks.ts): an ordinary chat or chat space
    // may hand one of the person's agents a task. A code space's chat asks a
    // bot differently (lib/code/bot-ask.ts): the bot works on the space's files
    // inside this turn, on the asking person's access, with what the space
    // lets it do.
    //
    // security: the agent acts on its own owner's accounts, so org read-only
    // mode offers no way to start one.
    //
    // why: a brief that cannot be read is not worth failing the turn over: the
    // chat simply goes without agents this once.
    const briefNotRead = (error: unknown) => {
      log('chat agents brief not read: {message}', {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    };
    const agentsOffered = !fixedTools && space?.kind !== 'code' && !readOnly;
    const codeSpaceId = !fixedTools && space?.kind === 'code' && code ? space.id : null;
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
    // security: addressed to an agent the person may not ask (or none at all),
    // the turn carries on as an ordinary message, with nothing allowed unasked.
    const addressedAgentId = agents?.addressedAgentId ?? null;
    const hostTools = surface.mcp
      ? [...surface.tools, ...surface.discoverable.map((entry) => entry.def)].filter(
          (tool) => isHostTool(tool.name) && !denied.has(tool.name) && !lockedTools.has(tool.name)
        )
      : [];
    const hostClient = surface.mcp;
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
    // security: a blocked local tool is withheld the same way a blocked
    // connector tool is: the model is never offered a verb it may not use.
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
    // why: the task list (tasks/tools.ts) is built in. Every chat has it, and
    // no preference blocks it, because it acts only on the chat's own plan.
    if (!fixedTools) baseLocalTools.push(...taskTools());
    // why: offered even with nothing to find: a new chat starts with core
    // connectors only, and its model should still find the tool when asked.
    //
    // invariant: find_tools searches the enabled connectors' tools beyond the
    // core set, and the local tools not offered up front (platform-tools/).
    // Either way a find makes the tool callable, and a later turn offers it
    // again (recallDiscoveredTools).
    const discoverable: DiscoverableTool[] = [
      ...surface.discoverable,
      ...baseLocalTools
        .filter((tool) => tool.deferred === true)
        .map((tool) => ({ connector: PLATFORM_CONNECTOR, label: PLATFORM_LABEL, def: tool.def })),
    ];
    const discoveryTool = findToolsTool(discoverable, {
      alwaysOffer: true,
      unavailable: surface.unavailable === true,
    });
    const localTools = createLocalToolSet(
      discoveryTool ? [...baseLocalTools, discoveryTool] : baseLocalTools
    );

    const historyOf = (from: typeof rows) =>
      buildHistory(
        from,
        {
          turnId: input.turnId,
          llmModelId: input.llm.modelConfigId,
          providerName: input.llm.providerName,
        },
        input.assistantMessage.id,
        // why: a code chat's context is for coordinating: earlier turns' tool
        // results are trimmed to their head (request-builder.ts), and the brief
        // says to call again and not recall.
        { elideEarlierToolResults: space?.kind === 'code' }
      );
    const history = historyOf(rows);
    // why: what earlier turns found through find_tools stays offered. The model
    // calls a tool it remembers whether or not its schema is in the request,
    // and only with the schema does it call it right.
    const recalled = recallDiscoveredTools(history, discoverable);
    const chartsAllowed = filesAllowed && (await sandboxChartsEnabled());
    // invariant: the document road through sandbox_run_python is open under the
    // same condition chat-local-tools.ts offers chat_write_file's pointer under.
    const pythonAllowed =
      filesAllowed &&
      toolConfig.connectors.includes('sandbox') &&
      sandboxConfig() !== null &&
      (await sandboxScriptsServed().catch(() => false));
    // why: the hours the person's day runs (Preferences › Briefing), for a
    // time the model proposes; the defaults when they cannot be read.
    const briefingPrefs = await getBriefingPrefs(input.session.subject);
    const systemWith = (summary: string | null) =>
      buildSystemPrompt({
        personName: person?.displayName ?? person?.email ?? null,
        orgName: null,
        space: context.space ? { ...context.space, code: code?.prompt ?? null } : null,
        userMemoryText: context.userMemoryText,
        chatSummary: summary,
        chatFiles: context.chatFiles,
        hasTools: surface.tools.length > 0 || localTools.defs().length > 0,
        // invariant: this is the connectors' brief; what the platform keeps behind
        // find_tools is named by its own (hasPlatformTools).
        hasDiscoverableTools: surface.discoverable.length > 0,
        hasPlatformTools: localTools.has(LINK_TOOL),
        hasKnowledge: surface.tools.some((tool) => tool.name === 'search_knowledge'),
        voice: input.voice === true,
        hasDelegate: delegate !== null,
        // invariant: a caller with its own local tools offers only those.
        hasTasks: !fixedTools,
        projectBrief: project?.brief ?? null,
        // why: outlook_search_users is a `microsoft` tool, not a core connector, so
        // it is almost always in `discoverable` and not offered up front. The
        // brief has to work whichever bucket it is in.
        hasDirectory:
          surface.tools.some((tool) => tool.name === 'outlook_search_users') ||
          surface.discoverable.some((entry) => entry.def.name === 'outlook_search_users'),
        hasSandbox: toolConfig.connectors.includes('sandbox') && sandboxConfig() !== null,
        // invariant: the same condition chat-local-tools.ts offers the remember tools under.
        canRemember: !readOnly,
        filesAllowed,
        chartsAllowed,
        pythonAllowed,
        autoMode: auto,
        agentsBrief,
        timeZone: input.timeZone ?? null,
        workday: { from: briefingPrefs.activeFrom, to: briefingPrefs.activeTo },
        now: new Date(),
      });
    const system = systemWith(chatSummary?.content ?? null);
    const toolDefs = [...surface.tools, ...recalled, ...localTools.defs()];
    // why: what this chat's requests carry besides its messages is kept for
    // the context meter and the next turn's compaction check. Not worth
    // failing a turn over.
    void setRequestOverhead(input.chat.id, overheadTokensOf(system, toolDefs)).catch(
      (error: unknown) =>
        log('chat request overhead not stored: {message}', {
          message: error instanceof Error ? error.message : String(error),
        })
    );
    // why: the provider turned the request down for size, so fold the older
    // history now, rebuild both halves of the prompt that carry it, and let the
    // runner ask again.
    //
    // invariant: null means there was nothing worth folding.
    const recoverFromContextOverflow = async () => {
      try {
        const compacted = await compactChat({
          chatId: input.chat.id,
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
        return { history: historyOf(fresh), system: systemWith(summary?.content ?? null) };
      } catch (error) {
        log('chat context-overflow compaction failed: {message}', {
          message: error instanceof Error ? error.message : String(error),
        });
        return null;
      }
    };
    log(
      'chat turn prepared in {preparedMs} ms',
      {
        preparedMs: Date.now() - preparingSince,
        tools: surface.tools.length,
        voice: input.voice,
        resumed: input.resume !== undefined,
      },
      'debug'
    );
    // why: the loop's own heartbeat takes over from here.
    prepared();

    await titling;
    const outcome = await runChatTurn(
      {
        llm: input.llm,
        tools: [...toolDefs].sort((a, b) => a.name.localeCompare(b.name)),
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
        // security: every call is decided by the layers (tool-decision.ts): blocked
        // ones refused, the organization's locked ones asked, then this chat's own
        // answers, its space's settings and the person's lists for this kind of
        // chat. With nothing said, a read tool runs and an act tool asks; in Auto
        // mode it runs unless the person marks it high risk for code spaces.
        permissions: {
          decide: (name, kind) =>
            decideTool(
              {
                locked: lockedTools,
                user: {
                  allow: new Set(permissionPrefs.alwaysAllow),
                  deny: new Set(permissionPrefs.alwaysDeny),
                },
                space: spaceSettings
                  ? { allow: new Set(spaceSettings.allow), ask: new Set(spaceSettings.ask) }
                  : null,
                session: {
                  // security: handing a bot in the chat a task needs no second yes: the
                  // person put it there (agent-ask-tool.ts refuses a bot that is not in the
                  // chat, and bringing one in is a tool of its own that asks).
                  allow: new Set([
                    ...chatAnswers.allow,
                    ...(botTools.length > 0 ? [CHAT_ASK_AGENT_TOOL, CODE_ASK_BOT_TOOL] : []),
                  ]),
                  deny: new Set(chatAnswers.deny),
                  ask: new Set(chatAnswers.ask),
                },
                auto: auto
                  ? {
                      highRisk: highRiskTest(
                        codeHighRisk ?? DEFAULT_HIGH_RISK_PREFS,
                        'code',
                        lockedTools
                      ),
                    }
                  : null,
              },
              name,
              kind
            ),
          locked: lockedTools,
          // security: a blocked tool's preview card is blocked with it.
          denied: new Set([...denied, ...surface.blockedPreviews]),
          previewOnly: surface.previewOnly,
          // security: a temporary chat's memory tools are refused, never asked about.
          // So are a code space's tools in a turn whose checkout is not usable.
          ...(input.chat.temporary
            ? { unavailable: temporaryUnavailableTools() }
            : code && !code.prompt.ready
              ? {
                  unavailable: space?.local ? machineToolsRefusal() : codeToolsRefusal(code.prompt),
                }
              : {}),
        },
        ...(auto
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
        ...(limits ? { limits } : {}),
      },
      {
        turnId: input.turnId,
        assistantMessage: input.assistantMessage,
        system,
        history,
        thinkingBudget: input.thinkingBudget,
        ...(code?.prelude ? { prelude: [code.prelude] } : {}),
        ...(input.resume ? { resume: input.resume.seed } : {}),
      }
    );
    // why: only a reply that actually landed is news. A canceled or interrupted
    // turn is the person's own doing, and a failure has nothing to page them
    // about. Only the owner can ever start a turn, so they are the only one
    // waiting on it.
    if (outcome.status === 'completed') {
      notifyChatReplyDesktop({
        ownerSubject: input.session.subject,
        chatId: input.chat.id,
        chatTitle: input.chat.title,
      });
    }
  } catch (error) {
    // why: a failure while the process is going down (a pool closing under a
    // read, say) is the shutdown's, not the turn's: leave it for a resume.
    if (suspendSignal.aborted) {
      log('chat turn suspended before the model ran: {message}', {
        message: error instanceof Error ? error.message : String(error),
      });
      try {
        await suspendTurn(input.turnId, input.resume?.seed.iterations ?? 0);
      } catch (suspendError) {
        // why: the stale heartbeat says the same thing to the sweep.
        log('chat turn could not be marked suspended: {error}', {
          error: suspendError instanceof Error ? suspendError.message : String(suspendError),
        });
      }
      channel.close();
      return;
    }
    log(
      'chat turn failed before the model ran: {message}',
      {
        message: error instanceof Error ? error.message : String(error),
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
      // why: the janitor marks it interrupted.
      log(
        'chat turn failure could not be recorded: {error}',
        {
          error: recordError instanceof Error ? recordError.message : String(recordError),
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

export async function chatPromptContext(
  chat: ChatRow,
  space: Awaited<ReturnType<typeof getSpaceRow>>,
  /** invariant: the space's cipher (chat-keys.ts); null when the chat is in no space. */
  spaceCipher: ContentCipher | null
): Promise<{
  space: Parameters<typeof buildSystemPrompt>[0]['space'];
  userMemoryText: Parameters<typeof buildSystemPrompt>[0]['userMemoryText'];
  chatFiles: Parameters<typeof buildSystemPrompt>[0]['chatFiles'];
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
  // invariant: an artifact the space keeps "always" travels in full with
  // every turn; its text opens under its own key, as the chat's owner reads
  // it through the space (artifact-access.ts).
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
    // security: a temporary chat is told nothing it was not told in it (temporary.ts).
    userMemoryText:
      space || chat.temporary ? null : renderUserMemory(await readUserMemory(chat.ownerSubject)),
    // why: a chat upload kept for the space is both the chat's and the
    // space's; it is listed once, where every chat in the space sees it.
    chatFiles: chatFiles.filter((row) => !spaceFiles.some((held) => held.id === row.id)).map(shape),
  };
}

async function spaceMemoryText(spaceId: string, cipher: ContentCipher): Promise<string | null> {
  return renderSpaceMemory(await readSpaceMemory(spaceId, cipher));
}
