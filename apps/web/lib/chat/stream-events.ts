/**
 * why: one reducer shared by the server (which emits the events) and the
 * client (which renders the result), so the two can never disagree about
 * what a delta means.
 *
 * invariant: incremental events are addressed by message id and block index
 * and mirror the LLM stream one-to-one, plus the turn runner's own message
 * boundaries (a new assistant message per tool round, the tool-results
 * message it fed back). `snapshot` is the whole turn's rows as the database
 * has them, sent by a replica that is not running the turn, or after a
 * reconnect the ring buffer can no longer replay; the reducer treats it as
 * "replace this turn's messages", coarser but never wrong.
 *
 * invariant: pure and dependency-free, so it is testable and safe to import
 * from a client component.
 */

import type { LlmUsage } from '@renkei/agent-llm';
import type {
  AttachmentView,
  ChatBlock,
  ChatMessageView,
  MessageKind,
  MessageRole,
  MessageStatus,
  MessageTiming,
  PendingToolPermission,
  ToolPermissionDecision,
  TurnStatus,
  TurnView,
  WidgetDecisionState,
} from './views';
import { widgetStateKeyOf } from './views';

export type ChatStreamEvent =
  | {
      type: 'message_start';
      messageId: string;
      turnId: string;
      seq: number;
      role: MessageRole;
      kind: MessageKind;
      llmModelId: string | null;
      provider: string | null;
      model: string | null;
      createdAt: string;
    }
  /** invariant: a whole row appended outside any turn, a code-pane note (lib/code/notes.ts); client-side only. */
  | { type: 'row'; message: ChatMessageView }
  | { type: 'block_start'; messageId: string; index: number; block: ChatBlock }
  | { type: 'text_delta'; messageId: string; index: number; text: string }
  | { type: 'thinking_delta'; messageId: string; index: number; thinking: string }
  | { type: 'input_json_delta'; messageId: string; index: number; partialJson: string }
  /** invariant: for tool_use it carries the parsed input. */
  | { type: 'block_stop'; messageId: string; index: number; block?: ChatBlock }
  | {
      type: 'message_end';
      messageId: string;
      status: MessageStatus;
      stopReason: string | null;
      usage: LlmUsage | null;
      /** invariant: only on an assistant row that finished normally. */
      timing?: MessageTiming | null;
      error: string | null;
    }
  /** invariant: sent between the call's block_stop and the results message. */
  | { type: 'tool_call_start'; messageId: string; toolUseId: string; name: string }
  /**
   * invariant: the runner will not run this call until the owner says so. The
   * turn is parked, the thread shows the ask inline, and a notification goes
   * out for a person who is not looking (turn-runner.ts, permission-notification.ts).
   */
  | { type: 'tool_permission_request'; turnId: string; permission: PendingToolPermission }
  /**
   * invariant: the ask was answered, by the owner or by the clock ('timeout'),
   * and the runner has moved on: it ran the call, or fed the model a refusal.
   */
  | {
      type: 'tool_permission_decided';
      turnId: string;
      toolUseId: string;
      decision: ToolPermissionDecision | 'timeout';
    }
  | { type: 'artifact'; messageId: string; attachment: AttachmentView }
  /**
   * why: raised from a compaction turn (turn.kind === 'compaction') and from
   * the chat_compact tool running inside an ordinary reply turn alike
   * (compaction.ts), so either way the thread can show it live.
   */
  | {
      type: 'compaction_progress';
      turnId: string;
      foldedSoFar: number;
      totalToFold: number;
      /**
       * why: the pass's own end, when it runs inside a reply turn (start-turn.ts).
       * Without it the card could only read the pass's fate off the turn's, and a
       * reply that fails AFTER a successful fold would say the fold failed.
       */
      status?: 'done' | 'failed';
    }
  /**
   * invariant: raised at a sub-agent's (code_delegate, chat_delegate) start,
   * after every model call, and at its end, keyed by the delegating call's
   * tool_use id, which is the card in the thread.
   */
  | { type: 'subagent_progress'; turnId: string; subagent: SubagentProgress }
  /**
   * why: a preview card settled by the model rather than by its own buttons
   * (chat_widget_resolve, widget-state-tools.ts) must show that receipt at
   * once, not live buttons for something already handled.
   *
   * invariant: `stateKey` is keyed the way chat-view.ts keys `resolved`.
   */
  | { type: 'widget_decided'; turnId: string; stateKey: string; state: WidgetDecisionState }
  /**
   * invariant: the documents that moved, by the names PATCH /api/preferences
   * uses ('theme', 'voice', …, and 'defaultTools'), after the model changed
   * the person's preferences on their word (renkei_set_preferences,
   * platform-tools/preferences.ts). Nothing of the thread changes; the page
   * hears it and re-renders what those preferences decide
   * (lib/preferences-events.ts).
   */
  | { type: 'preferences_changed'; turnId: string; documents: string[] }
  | {
      type: 'snapshot';
      turn: TurnView;
      messages: ChatMessageView[];
      artifacts?: AttachmentView[];
    }
  | { type: 'turn_end'; turnId: string; status: TurnStatus; error: string | null }
  /**
   * invariant: raised by the page, never by the server. A prompt was resent,
   * so this row and everything after it are gone, along with the files those
   * replies produced.
   */
  | { type: 'truncate'; fromSeq: number; removedArtifactIds: string[] };

export interface SubagentProgress {
  toolUseId: string;
  status: 'running' | 'completed' | 'failed' | 'interrupted';
  steps: number;
  maxSteps: number;
  toolCalls: number;

  lastTool: string | null;
  /** invariant: ms since the epoch, on the server's clock; the elapsed time reads off it. */
  startedAt: number;
  /** invariant: null while running. */
  finishedAt: number | null;
}

export interface CompactionProgress {
  turnId: string;
  /** invariant: 'running' while folding; 'done'/'failed' once its turn_end arrives, and then left in state as a marker, not cleared. */
  status: 'running' | 'done' | 'failed';
  foldedSoFar: number;
  totalToFold: number;
}

export interface ThreadState {
  messages: ChatMessageView[];
  /** invariant: tool_use ids of the calls currently executing. */
  pendingToolCalls: string[];
  turn: TurnView | null;
  /** invariant: oldest first. */
  artifacts: AttachmentView[];

  compaction: CompactionProgress | null;

  pendingPermission: PendingToolPermission | null;
  /** invariant: keyed by the delegating call's id; kept after they end. */
  subagents: Record<string, SubagentProgress>;
}

function withArtifacts(current: AttachmentView[], added: AttachmentView[]): AttachmentView[] {
  const known = new Set(current.map((artifact) => artifact.id));
  return [...current, ...added.filter((artifact) => !known.has(artifact.id))];
}

function replaceMessage(
  messages: ChatMessageView[],
  id: string,
  update: (message: ChatMessageView) => ChatMessageView
): ChatMessageView[] {
  return messages.map((message) => (message.id === id ? update(message) : message));
}

function updateBlock(
  message: ChatMessageView,
  index: number,
  update: (block: ChatBlock) => ChatBlock
): ChatMessageView {
  if (index < 0 || index >= message.blocks.length) return message;
  const blocks = message.blocks.slice();
  blocks[index] = update(blocks[index]);
  return { ...message, blocks };
}

/** invariant: blocks are addressed by provider index; a gap is filled with empty text so later indices line up. */
function withBlockAt(message: ChatMessageView, index: number, block: ChatBlock): ChatMessageView {
  const blocks = message.blocks.slice();
  while (blocks.length < index) blocks.push({ type: 'text', text: '' });
  blocks[index] = block;
  return { ...message, blocks };
}

export function applyStreamEvent(state: ThreadState, event: ChatStreamEvent): ThreadState {
  switch (event.type) {
    case 'message_start': {
      if (state.messages.some((message) => message.id === event.messageId)) return state;
      const message: ChatMessageView = {
        id: event.messageId,
        turnId: event.turnId,
        seq: event.seq,
        role: event.role,
        kind: event.kind,
        status: 'streaming',
        blocks: [],
        llmModelId: event.llmModelId,
        provider: event.provider,
        model: event.model,
        stopReason: null,
        usage: null,
        timing: null,
        error: null,
        createdAt: event.createdAt,
        attachments: [],
      };
      return {
        ...state,
        messages: [...state.messages, message].sort((a, b) => a.seq - b.seq),
      };
    }
    case 'row': {
      if (state.messages.some((message) => message.id === event.message.id)) return state;
      return {
        ...state,
        messages: [...state.messages, event.message].sort((a, b) => a.seq - b.seq),
      };
    }
    case 'block_start':
      return {
        ...state,
        messages: replaceMessage(state.messages, event.messageId, (message) =>
          withBlockAt(message, event.index, event.block)
        ),
      };
    case 'text_delta':
      return {
        ...state,
        messages: replaceMessage(state.messages, event.messageId, (message) =>
          updateBlock(message, event.index, (block) =>
            block.type === 'text' ? { type: 'text', text: block.text + event.text } : block
          )
        ),
      };
    case 'thinking_delta':
      return {
        ...state,
        messages: replaceMessage(state.messages, event.messageId, (message) =>
          updateBlock(message, event.index, (block) =>
            block.type === 'thinking'
              ? { type: 'thinking', thinking: block.thinking + event.thinking }
              : block
          )
        ),
      };
    case 'input_json_delta':
      return {
        ...state,
        messages: replaceMessage(state.messages, event.messageId, (message) =>
          updateBlock(message, event.index, (block) =>
            block.type === 'tool_use'
              ? { ...block, partialJson: (block.partialJson ?? '') + event.partialJson }
              : block
          )
        ),
      };
    case 'block_stop': {
      const final = event.block;
      if (!final) return state;
      // vendor: a model whose dialect has no block positions of its own streams
      // a tool call at a slot the assembled reply does not use, so the call's
      // opening block, the `{}` placeholder, can sit elsewhere in the message
      // under the same id.
      //
      // why: every copy becomes the final one, or the placeholder would be the
      // one a card reads its arguments from while the call waits for a yes.
      return {
        ...state,
        messages: replaceMessage(state.messages, event.messageId, (message) => {
          const placed = withBlockAt(message, event.index, final);
          if (final.type !== 'tool_use') return placed;
          return {
            ...placed,
            blocks: placed.blocks.map((block) =>
              block.type === 'tool_use' && block.id === final.id ? final : block
            ),
          };
        }),
      };
    }
    case 'message_end':
      // invariant: a tool_use block's `input` only becomes real at its own
      // block_stop (the server sends the parsed args there, replacing the whole
      // block, see turn-runner.ts). A block that still carries `partialJson`
      // here never got one: the turn ended (error, timeout, cancel)
      // mid-argument-stream, and `input` is still the `{}` placeholder.
      //
      // why: leaving `partialJson` in place keeps the raw partial args on screen,
      // the true if incomplete record of what streamed, not a synthesized `input`
      // that looks like the model called the tool with nothing.
      return {
        ...state,
        messages: replaceMessage(state.messages, event.messageId, (message) => ({
          ...message,
          status: event.status,
          stopReason: event.stopReason,
          usage: event.usage,
          timing: event.timing ?? null,
          error: event.error,
        })),
      };
    case 'tool_call_start':
      return state.pendingToolCalls.includes(event.toolUseId)
        ? state
        : { ...state, pendingToolCalls: [...state.pendingToolCalls, event.toolUseId] };
    case 'artifact':
      return { ...state, artifacts: withArtifacts(state.artifacts, [event.attachment]) };
    case 'tool_permission_request':
      return { ...state, pendingPermission: event.permission };
    case 'tool_permission_decided':
      return state.pendingPermission?.toolUseId === event.toolUseId
        ? { ...state, pendingPermission: null }
        : state;
    case 'subagent_progress':
      return {
        ...state,
        subagents: { ...state.subagents, [event.subagent.toolUseId]: event.subagent },
      };
    case 'widget_decided':
      return {
        ...state,
        messages: state.messages.map((message) => {
          if (message.kind !== 'tool_results') return message;
          let changed = false;
          const blocks = message.blocks.map((block) => {
            if (block.type !== 'tool_result' || widgetStateKeyOf(block) !== event.stateKey) {
              return block;
            }
            changed = true;
            return { ...block, resolved: event.state };
          });
          return changed ? { ...message, blocks } : message;
        }),
      };
    // why: nothing of the thread changes; the page re-renders its preferences off it.
    case 'preferences_changed':
      return state;
    case 'compaction_progress':
      return {
        ...state,
        compaction: {
          turnId: event.turnId,
          status: event.status ?? 'running',
          foldedSoFar: event.foldedSoFar,
          totalToFold: event.totalToFold,
        },
      };
    case 'snapshot': {
      const turnId = event.turn.id;
      const others = state.messages.filter((message) => message.turnId !== turnId);
      const known = state.compaction?.turnId === turnId ? state.compaction : null;
      return {
        messages: [...others, ...event.messages].sort((a, b) => a.seq - b.seq),
        pendingToolCalls: [],
        turn: event.turn,
        artifacts: withArtifacts(state.artifacts, event.artifacts ?? []),
        // why: the snapshot is the database's word on whether an ask is still
        // open. A row with none means the answer landed (or the turn moved on),
        // whatever a stale live event said.
        pendingPermission:
          event.turn.status === 'running' ? (event.turn.pendingPermission ?? null) : null,
        subagents: state.subagents,
        compaction:
          event.turn.kind === 'compaction'
            ? {
                turnId,
                status:
                  event.turn.status === 'running'
                    ? 'running'
                    : event.turn.status === 'completed'
                      ? 'done'
                      : 'failed',
                foldedSoFar: known?.foldedSoFar ?? 0,
                totalToFold: known?.totalToFold ?? 0,
              }
            : known,
      };
    }
    case 'truncate': {
      const removed = new Set(event.removedArtifactIds);
      return {
        messages: state.messages.filter((message) => message.seq < event.fromSeq),
        pendingToolCalls: [],
        turn: null,
        artifacts: state.artifacts.filter((artifact) => !removed.has(artifact.id)),
        compaction: null,
        pendingPermission: null,
        subagents: {},
      };
    }
    case 'turn_end':
      return {
        ...state,
        pendingToolCalls: [],
        pendingPermission: null,
        // invariant: a pass that already said how it ended keeps its word; one
        // still running when the turn ends takes the turn's outcome.
        compaction:
          state.compaction &&
          state.compaction.turnId === event.turnId &&
          state.compaction.status === 'running'
            ? { ...state.compaction, status: event.status === 'completed' ? 'done' : 'failed' }
            : state.compaction,
        turn: state.turn
          ? { ...state.turn, status: event.status, error: event.error }
          : {
              id: event.turnId,
              status: event.status,
              kind: 'reply',
              error: event.error,
              startedAt: new Date(0).toISOString(),
              finishedAt: null,
            },
        // why: whatever was still marked streaming when the turn ended takes the
        // turn's own outcome; the server's flush will agree.
        messages: state.messages.map((message) =>
          message.turnId === event.turnId && message.status === 'streaming'
            ? {
                ...message,
                status:
                  event.status === 'completed'
                    ? 'complete'
                    : event.status === 'running'
                      ? 'streaming'
                      : event.status,
              }
            : message
        ),
      };
  }
}

export function initialThreadState(
  messages: ChatMessageView[],
  activeTurn: TurnView | null,
  artifacts: AttachmentView[] = []
): ThreadState {
  return {
    messages,
    pendingToolCalls: [],
    turn: activeTurn,
    artifacts,
    compaction: null,
    pendingPermission:
      activeTurn?.status === 'running' ? (activeTurn.pendingPermission ?? null) : null,
    subagents: {},
  };
}
