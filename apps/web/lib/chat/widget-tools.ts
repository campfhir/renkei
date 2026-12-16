/**
 * why: a decision on a card is the person's turn, so the note its
 * `ui/update-model-context` records opens a turn of its own rather than waiting
 * for them to type something.
 *
 * security: `confirmWidgetTool` is the boundary. The browser names a tool and
 * arguments, so only a tool `_meta.ui.visibility` marks app-only may be reached
 * this way, exactly as an external MCP Apps host (Claude Desktop) would
 * restrict it. The minted token is allow-listed to that one tool name, so even
 * a bug in the appOnly check could not reach anything else. It is minted as
 * application 'widget', the one token class the gateway registers app-only
 * tools for at all (lib/mcp-tools/capability-gate.ts's withAppOnlyGate): an
 * external MCP client's token, or an agent run's, never lists or reaches a
 * confirm tool whatever its description says.
 *
 * invariant: `recordWidgetDecision` keeps a card's decision in
 * `chat_widget_decisions` under the `state_key` the card uses for its own local
 * receipt (ui.ts's rememberDone/recallDone, localStorage), and
 * `confirmWidgetTool` checks that key before running a confirm tool. A device
 * that opens the chat after another already decided a non-idempotent action
 * (send an email, create an issue) must never re-run it, only show the receipt.
 */

import { getDataStore } from '@renkei/db';
import { recordOrNull } from '@renkei/guards';
import {
  HttpMcpClient,
  mintRunToken,
  revokeRunToken,
  type McpToolResult,
} from '@renkei/mcp-client';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { listAvailableTools } from '@/lib/mcp-tools/tool-catalog';
import { insertMessageWhenIdle, listMessages } from './messages';
import { chatCipherById } from './chat-keys';
import { startChatTurn, type StartedTurn } from './start-turn';
import { internalMcpEndpoint } from './internal-origin';
import { toChatBlocks, widgetStateKeyOf } from './views';
import { cardErrorNote, cardErrorStep, type CardErrorRow } from './card-errors';
import type { ChatMessageView, WidgetDecisionState } from './views';

const CALL_TTL_SECONDS = 5 * 60;
const MODEL_CONTEXT_MAX_CHARS = 4_000;
const MAX_STATE_KEY_CHARS = 255;

export type ConfirmWidgetToolResult =
  | { ok: true; result: McpToolResult }
  | { ok: false; reason: 'not-a-card-tool' | 'call-failed' }
  | { ok: false; reason: 'already-decided'; decision: WidgetDecisionState };

/**
 * security: a tool not flagged app-only for this tenant and subject right now
 * (one that lost its connector, or was never app-only) answers
 * `not-a-card-tool` rather than running.
 */
export async function confirmWidgetTool(input: {
  subject: string;
  roles: string[];
  name: string;
  arguments: Record<string, unknown>;
  /**
   * security: the servers and orgs the card's chat is kept to
   * (chat-instances.ts). The call is refused if it names another.
   */
  connectorInstances?: readonly string[];
  /**
   * why: a card that confirms with a staged file's id (a Mirth import) finds it
   * only in the chat's sandbox scratch space (sandbox-scope.ts), where the
   * chat's tools staged it.
   */
  sandboxScope?: string;
  /**
   * invariant: the card's own persistence key (ui.ts's rememberDone key), when
   * the card sends one along with its `tools/call` (bridge.ts's `callTool`). A
   * decision already recorded under it refuses the call rather than running the
   * tool again: the one guard against a second device double-acting on a
   * confirm tool that is not idempotent.
   */
  stateKey?: string;
}): Promise<ConfirmWidgetToolResult> {
  // why: checked first, and on its own. Whether this exact card was already
  // decided is a plain fact about `chat_widget_decisions`, independent of
  // whatever the tool catalog says right now. A connector that dropped after
  // the fact must never turn "already decided" into "not a card tool", and a
  // stale catalog read must never let a second run through.
  if (input.stateKey) {
    const existing = await getWidgetDecision(input.stateKey);
    if (existing) return { ok: false, reason: 'already-decided', decision: existing };
  }

  const catalog = await listAvailableTools(input.subject, { roles: input.roles });
  const descriptor = catalog.find((entry) => entry.name === input.name);
  if (!descriptor?.appOnly) return { ok: false, reason: 'not-a-card-tool' };

  const token = await mintRunToken({
    subject: input.subject,
    agentId: null,
    ttlSeconds: CALL_TTL_SECONDS,
    roles: input.roles,
    tools: [input.name],
    application: 'widget',
    ...(input.connectorInstances ? { connectorInstances: input.connectorInstances } : {}),
    ...(input.sandboxScope ? { sandboxScope: input.sandboxScope } : {}),
  });
  const mcp = new HttpMcpClient(internalMcpEndpoint(), token, {
    clientName: 'renkei-chat-widget',
  });
  try {
    await mcp.initialize();
    const result = await mcp.callTool(input.name, input.arguments);
    return { ok: true, result };
  } catch (error) {
    logger.warn(
      '{actor} acted on a card that calls {tool}, but the call failed; the card shows an error: {error}',
      {
        component: 'chat/widget',
        ...(await whoIs(input.subject)),
        tool: input.name,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return { ok: false, reason: 'call-failed' };
  } finally {
    await revokeRunToken(token);
  }
}

/**
 * invariant: `turn` is null when the note was recorded but no reply could start
 * (no usable model; a code space's history chat), so the person's decision is
 * on the record either way.
 */
export type WidgetModelContextOutcome = { message: ChatMessageView; turn: StartedTurn | null };

/**
 * why: the text is the user row of a new turn, the same path as Send
 * (start-turn.ts), so the model answers the decision at once ("Sent." /
 * "Created OPS-99, anything else?"). Without this the card's receipt was the
 * end of the exchange and the person had to send another message to get the
 * model to carry on. The row is of kind 'decision' and the thread draws nothing
 * for it (segment.ts skips it): the card's own receipt already shows what was
 * done, and a line under it only repeated the receipt, link and all.
 *
 * invariant: refused while a turn is running, same as any note: the runner is
 * the only writer of a turn's own rows then. When a turn cannot start for a
 * reason that is not the chat's state (no model configured, the model unusable,
 * the chat a code space's history, or another card from the same reply still
 * awaiting its own decision, see `stateKey`), the note is still appended on its
 * own so the decision is not lost, and `turn` is null.
 */
export async function recordWidgetModelContext(input: {
  session: { subject: string; roles: string[] };
  chatId: string;
  text: string;
  /**
   * why: one reply can present several cards at once (a batch of assignments to
   * review, say). Without the card's persistence key (bridge.ts sends it along
   * with `ui/update-model-context`), deciding the first one opened a turn
   * immediately: the model answered having seen only that one, and the second
   * decision then either opened a turn of its own (the model commenting a
   * second time on what is, to the person, one batch of decisions) or, if the
   * first reply was still streaming, was dropped outright. With it, a decision
   * whose sibling in the same reply is still undecided is appended but never
   * opens a turn. Only the last sibling to be decided does, and by then the
   * model's context has every one of them as prior note rows.
   */
  stateKey?: string;
  defer?: (task: () => Promise<void>) => void;
}): Promise<
  ({ ok: true } & WidgetModelContextOutcome) | { ok: false; reason: 'turn-running' | 'failed' }
> {
  const text = input.text.trim().slice(0, MODEL_CONTEXT_MAX_CHARS);
  if (!text) return { ok: false, reason: 'failed' };

  if (input.stateKey && (await waitingOnSiblings(input.chatId, input.stateKey))) {
    const appended = await appendWidgetModelContext({
      chatId: input.chatId,
      text,
    });
    return appended.ok ? { ok: true, message: appended.message, turn: null } : appended;
  }

  const started = await startChatTurn({
    session: input.session,
    chatId: input.chatId,
    text,
    kind: 'decision',
    ...(input.defer ? { defer: input.defer } : {}),
  });
  if (started.ok) {
    return {
      ok: true,
      message: noteView({
        id: started.val.userMessageId,
        turnId: started.val.turnId,
        seq: started.val.userMessageSeq,
        createdAt: started.val.userMessageCreatedAt,
        text,
      }),
      turn: started.val,
    };
  }
  switch (started.err.type) {
    // why: a turn already running when this decision lands is not this
    // decision's fault, so the note is tried like the reasons below. This
    // branch used to return `{ok:false, reason:'turn-running'}` with nothing
    // written at all, and the person had to repeat themselves once the reply
    // finished.
    case 'ALREADY_RUNNING':
    case 'TOO_MANY_RUNNING':
    case 'NO_MODEL':
    case 'MODEL_ERROR':
    case 'TOKEN_LIMIT':
    case 'MACHINE_OFFLINE': {
      const appended = await appendWidgetModelContext({
        chatId: input.chatId,
        text,
      });
      return appended.ok ? { ok: true, message: appended.message, turn: null } : appended;
    }
    default:
      return { ok: false, reason: 'failed' };
  }
}

/**
 * security: the card names only its tool call, the error and, for a preview
 * card, the confirm tool that failed (card-errors.ts). Which tool showed it and
 * its title are read off the chat's own record of that call, so a card cannot
 * speak for another or for a call that is not in this chat.
 *
 * invariant: nothing is written when the same error is already noted. When a
 * card error already had the model's turn since the person last acted, the note
 * waits for the next one (`cardErrorStep`). A turn that cannot start leaves the
 * note on its own, as a decision does.
 */
export async function recordCardError(input: {
  session: { subject: string; roles: string[] };
  chatId: string;
  toolUseId: string;
  error: string;
  action: string | null;
}): Promise<
  | ({ ok: true } & WidgetModelContextOutcome)
  | { ok: true; message: null; turn: null }
  | { ok: false; reason: 'no-such-card' | 'turn-running' | 'failed' }
> {
  const rows = await listMessages(input.chatId, await chatCipherById(input.chatId));
  const call = rows
    .flatMap((row) => (row.role === 'assistant' ? row.blocks : []))
    .find((block) => block.type === 'tool_use' && block.id === input.toolUseId);
  if (!call || call.type !== 'tool_use') return { ok: false, reason: 'no-such-card' };
  const title = recordOrNull(call.input)?.title;

  const note = cardErrorNote({
    tool: call.name,
    toolUseId: call.id,
    title: typeof title === 'string' ? title : null,
    action: input.action,
    error: input.error,
  });
  const seen: CardErrorRow[] = rows.map((row) => ({
    role: row.role,
    kind: row.kind,
    text: row.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n'),
  }));
  switch (cardErrorStep(seen, note)) {
    case 'already-reported':
      return { ok: true, message: null, turn: null };
    case 'note': {
      const appended = await appendWidgetModelContext({ chatId: input.chatId, text: note });
      return appended.ok ? { ok: true, message: appended.message, turn: null } : appended;
    }
    case 'turn':
      return recordWidgetModelContext({
        session: input.session,
        chatId: input.chatId,
        text: note,
      });
  }
}

/**
 * why: the current card counts as decided whether or not its own
 * `recordWidgetDecision` write has landed. `reportDecision` and
 * `updateModelContext` fire one after the other from the same synchronous
 * handler (a card's `finishDone`), but nothing guarantees which request the
 * server sees first, and this call happening at all means the card is decided.
 */
async function waitingOnSiblings(chatId: string, stateKey: string): Promise<boolean> {
  const siblings = await turnWidgetStateKeys(chatId, stateKey);
  if (!siblings || siblings.length <= 1) return false;
  const decisions = await listWidgetDecisions(chatId);
  return siblings.some((key) => key !== stateKey && !decisions.has(key));
}

/**
 * invariant: a reply is every `tool_results` row carrying the same `turnId` as
 * the row this card's own result lives on: one reply can run more than one
 * round of tool calls before it answers, each landing in its own row. Null when
 * no row carries this exact key (an unknown or already-compacted card), which
 * callers read as "nothing to wait on".
 */
async function turnWidgetStateKeys(chatId: string, stateKey: string): Promise<string[] | null> {
  const rows = await listMessages(chatId, await chatCipherById(chatId));
  let turnId: string | null | undefined;
  for (const row of rows) {
    if (row.kind !== 'tool_results') continue;
    const keys = toChatBlocks(row.blocks).flatMap((block) => {
      const key = widgetStateKeyOf(block);
      return key ? [key] : [];
    });
    if (keys.includes(stateKey)) {
      turnId = row.turnId;
      break;
    }
  }
  if (turnId === undefined) return null;
  const keys: string[] = [];
  for (const row of rows) {
    if (row.kind !== 'tool_results' || row.turnId !== turnId) continue;
    for (const block of toChatBlocks(row.blocks)) {
      const key = widgetStateKeyOf(block);
      if (key) keys.push(key);
    }
  }
  return keys;
}

/**
 * invariant: refused while a turn is running: the runner is the only writer of
 * a turn's own rows then.
 */
export async function appendWidgetModelContext(input: {
  chatId: string;
  text: string;
}): Promise<
  { ok: true; message: ChatMessageView } | { ok: false; reason: 'turn-running' | 'failed' }
> {
  const text = input.text.trim().slice(0, MODEL_CONTEXT_MAX_CHARS);
  if (!text) return { ok: false, reason: 'failed' };
  const appended = await insertMessageWhenIdle({
    chatId: input.chatId,
    turnId: null,
    role: 'user',
    kind: 'decision',
    status: 'complete',
    blocks: [{ type: 'text', text }],
    cipher: await chatCipherById(input.chatId),
  });
  if (!appended.ok) return appended;
  const inserted = appended.inserted;
  return {
    ok: true,
    message: noteView({
      id: inserted.id,
      turnId: null,
      seq: inserted.seq,
      createdAt: inserted.createdAt.toISOString(),
      text,
    }),
  };
}

function noteView(row: {
  id: string;
  turnId: string | null;
  seq: number;
  createdAt: string;
  text: string;
}): ChatMessageView {
  return {
    id: row.id,
    turnId: row.turnId,
    seq: row.seq,
    role: 'user',
    kind: 'decision',
    status: 'complete',
    blocks: [{ type: 'text', text: row.text }],
    llmModelId: null,
    provider: null,
    model: null,
    stopReason: null,
    usage: null,
    error: null,
    createdAt: row.createdAt,
    attachments: [],
  };
}

/**
 * invariant: both Confirm and Cancel funnel through a card's `finishDone`
 * (bridge.ts's `reportDecision`), so this is the one write path for either
 * outcome.
 *
 * why: the first report for a `state_key` wins (`ON CONFLICT DO NOTHING`). A
 * second report, from a race between two devices or a retry, arrives after
 * whatever it reported (a tool call, or nothing, for Cancel) already happened
 * once. Overwriting the row would rewrite a receipt the model and the chat may
 * already have reacted to.
 */
export async function recordWidgetDecision(input: {
  chatId: string;
  subject: string;
  stateKey: string;
  decision: 'confirmed' | 'cancelled';
  state: WidgetDecisionState;
}): Promise<{ ok: true } | { ok: false; reason: 'invalid' }> {
  const stateKey = input.stateKey.trim().slice(0, MAX_STATE_KEY_CHARS);
  if (!stateKey) return { ok: false, reason: 'invalid' };
  await getDataStore().chatThreads.recordWidgetDecision({
    chatId: input.chatId,
    stateKey,
    decision: input.decision,
    state: input.state,
    decidedBy: input.subject,
  });
  return { ok: true };
}

export async function getWidgetDecision(stateKey: string): Promise<WidgetDecisionState | null> {
  const state = await getDataStore().chatThreads.getWidgetDecision(stateKey);
  return state === null ? null : widgetDecisionStateOf(state);
}

/**
 * why: one batch read for a chat's whole message list (chat-view.ts), so a chat
 * opened on a new device shows every card's real state at once rather than one
 * lookup per card.
 */
export async function listWidgetDecisions(
  chatId: string
): Promise<Map<string, WidgetDecisionState>> {
  const rows = await getDataStore().chatThreads.listWidgetDecisions(chatId);
  const out = new Map<string, WidgetDecisionState>();
  for (const row of rows) {
    const state = widgetDecisionStateOf(row.state);
    if (state) out.set(row.stateKey, state);
  }
  return out;
}

function widgetDecisionStateOf(value: unknown): WidgetDecisionState | null {
  let parsed: unknown = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record: { icon?: unknown; headline?: unknown; detail?: unknown; links?: unknown } = parsed;
  if (record.icon !== 'sent' && record.icon !== 'cancelled') return null;
  if (typeof record.headline !== 'string') return null;
  const links = Array.isArray(record.links)
    ? record.links.flatMap((entry) => {
        if (typeof entry !== 'object' || entry === null) return [];
        const link: { label?: unknown; href?: unknown } = entry;
        return typeof link.label === 'string' && typeof link.href === 'string'
          ? [{ label: link.label, href: link.href }]
          : [];
      })
    : [];
  return {
    icon: record.icon,
    headline: record.headline,
    ...(typeof record.detail === 'string' ? { detail: record.detail } : {}),
    ...(links.length > 0 ? { links } : {}),
  };
}
