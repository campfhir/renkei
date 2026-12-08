/**
 * A local turn: one prompt in a local code project's chat, worked through
 * by the Renkei CLI on the person's own machine (migration 219).
 *
 * The loop is the CLI's — it decides when the model is asked and runs the
 * model's file and command calls on that machine — but the history is
 * kept here, in the chat's own rows under the chat's key, exactly as a
 * reply's are (lib/chat/start-turn.ts). So a local turn is a `chat_turns`
 * row of kind `local` and rides the same rules: one running turn per
 * chat, the per-person ceiling, the janitor that ends a turn nobody has
 * touched for a quarter of an hour. What it does not have is a process
 * here running it: nothing resumes it (the recovery sweep claims replies
 * only), and it lives for as long as the CLI says it does —
 *
 *  - `openLocalTurn` stores the prompt and opens the turn;
 *  - `heartbeatLocalTurn` keeps it alive while the machine works, and
 *    answers whether Stop was pressed in the browser meanwhile;
 *  - `finishLocalTurn` ends it: done, stopped, or failed.
 *
 * Only the chat's owner drives it, as only the owner continues any chat.
 */

import { getDataStore } from '@renkei/db';
import { getOrgSettings } from '@renkei/settings';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { resolveChatAccess, type ChatAccess } from '@/lib/chat/access';
import { sealedMessage } from '@/lib/chat/messages';
import { createOutboundRedactor } from '@/lib/chat/outbound-redaction';
import { getProjectRow } from '@/lib/chat/projects';
import {
  chunkedUserBlocks,
  MAX_RUNNING_TURNS_PER_SUBJECT,
  USER_MESSAGE_MAX_CHARS,
} from '@/lib/chat/start-turn';
import { touchChat } from '@/lib/chat/store';
import { deriveTitle } from '@/lib/chat/titles';
import {
  finishTurn,
  getTurn,
  heartbeatTurn,
  isUniqueViolation,
  turnInsertOf,
  type TurnRow,
} from '@/lib/chat/turns';

export type LocalTurnError =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  /** The chat is not in a local code project: its replies run here, from Send. */
  | 'NOT_LOCAL'
  | 'EMPTY'
  | 'TOO_LONG'
  | 'ALREADY_RUNNING'
  | 'TOO_MANY_RUNNING'
  /** The turn has ended already (finished, stopped, or swept as abandoned). */
  | 'NOT_RUNNING'
  | 'CONTENT_KEY';

export interface OpenedLocalTurn {
  turnId: string;
  userMessageId: string;
  userMessageSeq: number;
  userMessageCreatedAt: string;
}

/** How the CLI says a turn ended. */
export type LocalTurnOutcome = 'completed' | 'canceled' | 'failed';

export function isLocalTurnOutcome(value: unknown): value is LocalTurnOutcome {
  return value === 'completed' || value === 'canceled' || value === 'failed';
}

/** The owner's access to a chat that sits in a local code project. */
async function localChatAccess(
  subject: string,
  chatId: string
): Promise<Result<ChatAccess, 'NOT_FOUND' | 'FORBIDDEN' | 'NOT_LOCAL'>> {
  const access = await resolveChatAccess(subject, chatId);
  if (!access) return err('NOT_FOUND' as const);
  if (access.role !== 'owner') return err('FORBIDDEN' as const);
  const project = access.chat.projectId ? await getProjectRow(access.chat.projectId) : null;
  if (!project?.local) return err('NOT_LOCAL' as const);
  return ok(access);
}

/** The chat's local turn, while it is still running. */
async function runningLocalTurn(
  chatId: string,
  turnId: string
): Promise<Result<TurnRow, 'NOT_FOUND' | 'NOT_RUNNING'>> {
  const turn = await getTurn(chatId, turnId);
  if (!turn || turn.kind !== 'local') return err('NOT_FOUND' as const);
  if (turn.status !== 'running') return err('NOT_RUNNING' as const);
  return ok(turn);
}

/**
 * Store the prompt and open the turn. The text is redacted as a typed
 * message is, so the transcript equals what the model will be sent.
 */
export async function openLocalTurn(input: {
  session: { subject: string; roles: string[] };
  chatId: string;
  text: string;
}): Promise<Result<OpenedLocalTurn, LocalTurnError>> {
  const text = input.text.trim();
  if (!text) return err('EMPTY' as const);
  if (text.length > USER_MESSAGE_MAX_CHARS) return err('TOO_LONG' as const);
  const access = await localChatAccess(input.session.subject, input.chatId);
  if (!access.ok) return err(access.err.type);
  const { chat, cipher } = access.val;
  const store = getDataStore();
  if (
    (await store.chatThreads.countRunningForOwner(input.session.subject)) >=
    MAX_RUNNING_TURNS_PER_SUBJECT
  ) {
    return err('TOO_MANY_RUNNING' as const);
  }
  const settings = await getOrgSettings();
  const redactor = settings.ok ? createOutboundRedactor(settings.val) : null;
  const redacted = redactor ? redactor.apply(text).text : text;

  const prompts: Parameters<typeof store.chatThreads.openTurn>[0]['messages'] = [];
  for (const blocks of chunkedUserBlocks(redacted, [])) {
    const sealed = sealedMessage({
      chatId: chat.id,
      turnId: null,
      role: 'user',
      kind: 'prompt',
      status: 'complete',
      blocks,
      cipher,
    });
    if (!sealed) return err('CONTENT_KEY' as const);
    const { chatId: _chatId, turnId: _turnId, ...row } = sealed;
    prompts.push(row);
  }
  let opened: Awaited<ReturnType<typeof store.chatThreads.openTurn>>;
  try {
    opened = await store.chatThreads.openTurn({
      turn: turnInsertOf({
        chatId: chat.id,
        kind: 'local',
        // The chat's sticky model, as it stands; the step that asks the
        // model resolves it.
        llmModelId: chat.llmModelId,
        thinkingBudget: null,
        runner: { roles: input.session.roles, voice: false },
      }),
      messages: prompts,
    });
  } catch (error) {
    if (isUniqueViolation(error)) return err('ALREADY_RUNNING' as const);
    throw error;
  }
  const user = opened.messages[opened.messages.length - 1];
  if (!user) throw new Error('the local turn was opened without its prompt');
  await touchChat(chat.id, { titleIfMissing: deriveTitle(text) });
  return ok({
    turnId: opened.turnId,
    userMessageId: user.id,
    userMessageSeq: user.seq,
    userMessageCreatedAt: user.createdAt.toISOString(),
  });
}

/**
 * The CLI is still on it. `stage` says what the machine is doing, as a
 * reply's does ('model', 'tool:<name>'; null between the two). Answers
 * whether a Stop was asked for meanwhile — the browser's Stop marks the
 * turn, and this is how the machine hears of it.
 */
export async function heartbeatLocalTurn(input: {
  subject: string;
  chatId: string;
  turnId: string;
  stage: string | null;
}): Promise<Result<{ cancelRequested: boolean }, LocalTurnError>> {
  const access = await localChatAccess(input.subject, input.chatId);
  if (!access.ok) return err(access.err.type);
  const turn = await runningLocalTurn(input.chatId, input.turnId);
  if (!turn.ok) return err(turn.err.type);
  return ok({
    cancelRequested: await heartbeatTurn(turn.val.id, turn.val.iterations, input.stage),
  });
}

/**
 * End the turn as the CLI reports it. A message still marked as streaming
 * is settled with it, so nothing in the thread is left looking live.
 */
export async function finishLocalTurn(input: {
  subject: string;
  chatId: string;
  turnId: string;
  outcome: LocalTurnOutcome;
  /** What went wrong, for a failed turn; the thread shows it. */
  error: string | null;
}): Promise<Result<{ status: LocalTurnOutcome }, LocalTurnError>> {
  const access = await localChatAccess(input.subject, input.chatId);
  if (!access.ok) return err(access.err.type);
  const turn = await runningLocalTurn(input.chatId, input.turnId);
  if (!turn.ok) return err(turn.err.type);
  await getDataStore().chatThreads.settleStreamingMessages(
    turn.val.id,
    input.outcome === 'completed' ? 'interrupted' : input.outcome
  );
  await finishTurn(turn.val.id, {
    status: input.outcome,
    error: input.outcome === 'failed' ? input.error : null,
    iterations: turn.val.iterations,
    inputTokens: turn.val.inputTokens,
    outputTokens: turn.val.outputTokens,
  });
  return ok({ status: input.outcome });
}
