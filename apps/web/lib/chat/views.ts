/**
 * What the browser sees of a chat. Every shape here is JSON-safe and
 * free of anything the client must not carry: attachment blocks lose
 * their base64 (the bytes are reachable only through the download route),
 * and nothing carries a subject other than the owner's for attribution.
 */

import type { ChatBackgroundView } from './background-view';
import type { ContextBreakdown } from '@/lib/usage/token-breakdown.model';
import type { LlmContentBlock, LlmUsage } from '@renkei/agent-llm';

export type ChatRole = 'owner' | 'viewer';
export type MessageRole = 'user' | 'assistant';
/**
 * 'nudge': a user-role row the runner itself wrote in auto mode — the
 * word to carry on when a reply ended without the task marked complete
 * (auto-mode.ts). Shown as a note, never as the person's bubble.
 * 'note': a user-role row the code pane wrote for what the person did
 * to the checkout by hand — a save, a commit, a push (lib/code/notes.ts).
 * Shown as a small line too; the model reads it as part of the thread.
 * 'decision': a user-role row for what the person decided on a preview
 * card (widget-tools.ts, the card's `ui/update-model-context`). The card
 * itself shows the outcome as its receipt, so the thread draws no line for
 * it; the model reads it as the person's cue to reply, like a 'note'.
 */
export type MessageKind = 'prompt' | 'assistant' | 'tool_results' | 'nudge' | 'note' | 'decision';
export type MessageStatus = 'complete' | 'streaming' | 'canceled' | 'interrupted' | 'failed';
export type TurnStatus = 'running' | 'completed' | 'failed' | 'canceled' | 'interrupted';
/** 'compaction': a chat_compact pass riding the turn machinery, no messages of its own. */
export type TurnKind = 'reply' | 'compaction';

/** A content block as rendered: attachments carry size, not bytes. */
/** A widget card's terminal receipt (mcp-widgets/src/ui.ts's `DoneState`), as reported back
 *  to the server (widget-tools.ts's `recordWidgetDecision`) so a card already decided on one
 *  device renders that receipt on another instead of live Confirm/Cancel buttons. */
export interface WidgetDecisionState {
  icon: 'sent' | 'cancelled';
  headline: string;
  detail?: string;
  links?: { label: string; href: string }[];
}

export type ChatBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'redacted_thinking' }
  | { type: 'tool_use'; id: string; name: string; input: unknown; partialJson?: string }
  | {
      type: 'tool_result';
      toolUseId: string;
      content: string;
      isError?: boolean;
      /** MCP Apps widget binding — see LlmContentBlock's tool_result doc. */
      uiResourceUri?: string;
      structuredContent?: unknown;
      /** How long the call ran, for the thread's fold; absent on rows before it was kept. */
      durationMs?: number;
      /**
       * The card's decision, read back from `chat_widget_decisions` — present
       * only when this block carries a widget (`uiResourceUri` set) AND
       * someone, on some device, already confirmed or cancelled it. Never
       * stored on the row itself (chat-view.ts joins it in at read time), so
       * the model's own view of this call is unaffected.
       */
      resolved?: WidgetDecisionState;
    }
  | { type: 'document'; mediaType: string; title?: string; bytes: number }
  | { type: 'image'; mediaType: string; bytes: number };

/**
 * How long a reply's one model call took, kept on its assistant row by
 * the turn runner: the whole call, and the wait before anything streamed
 * — prefill and thinking, the part a person experiences as a pause.
 */
export interface MessageTiming {
  durationMs: number;
  /** Null when the call ended before a single block was opened. */
  firstTokenMs: number | null;
}

export interface ChatMessageView {
  id: string;
  turnId: string | null;
  seq: number;
  role: MessageRole;
  kind: MessageKind;
  status: MessageStatus;
  blocks: ChatBlock[];
  llmModelId: string | null;
  provider: string | null;
  model: string | null;
  stopReason: string | null;
  usage: LlmUsage | null;
  /** An assistant row's model-call timing; absent or null on every other row and on rows before it was kept. */
  timing?: MessageTiming | null;
  error: string | null;
  createdAt: string;
  /** Attachments the person sent with this prompt (Phase 5 fills these). */
  attachments: AttachmentView[];
}

export interface AttachmentView {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  extractStatus: string;
  /**
   * The message the file belongs to — for a file a tool produced, the
   * tool_results row that carried it, which is how the thread puts an
   * image back inside the call that drew it. Absent on a draft.
   */
  messageId?: string | null;
}

/** An artifact as a space page lists it: the file, how the space's chats use it, where else it lives. */
export interface SpaceArtifactView extends AttachmentView {
  mode: 'always' | 'on_demand';
  /** `upload` or `model`. */
  origin: string;
  ownerSubject: string;
  ownerName: string | null;
  /** The chat it was produced in, when a model wrote it and that chat still exists. */
  chat: { id: string; title: string | null } | null;
  /** How many spaces hold it, this one included. */
  spacesUsing: number;
  /** Tokens its text takes when kept in context (chars / 4); 0 when there is no text. */
  tokens: number;
  createdAt: string;
}

/** One row of a space's artifacts list (the API's shape; the page view adds names and usage). */
export interface SpaceArtifactListItem extends AttachmentView {
  origin: string;
  ownerSubject: string;
  mode: 'always' | 'on_demand';
  createdAt: string;
}

/**
 * What a person answers a permission ask with: allow this call ('once'),
 * every call to the tool in this chat ('chat'), or everywhere from now on
 * ('always'); refuse this call ('deny'), refuse the tool for the rest of
 * this chat ('deny-chat'), or block it everywhere ('deny-always').
 */
export type ToolPermissionDecision =
  'once' | 'chat' | 'always' | 'deny' | 'deny-chat' | 'deny-always';

export const TOOL_PERMISSION_DECISIONS: readonly ToolPermissionDecision[] = [
  'once',
  'chat',
  'always',
  'deny',
  'deny-chat',
  'deny-always',
];

/** The answers that refuse the call in front of the person. */
export function isRefusal(decision: ToolPermissionDecision): boolean {
  return decision === 'deny' || decision === 'deny-chat' || decision === 'deny-always';
}

/**
 * The tool call a running turn is parked behind: the runner asked, the
 * owner has not answered yet. Carried on the turn (so a reload or a
 * reconnect through the snapshot path finds it) and on its own stream
 * event (so an open thread shows it the moment it is raised). The call's
 * name and input are in the assistant row's tool_use block by id; only
 * what is needed to find that block and to ask rides here.
 */
export interface PendingToolPermission {
  toolUseId: string;
  messageId: string;
  name: string;
  requestedAt: string;
  /**
   * The organization locks this tool as high risk: the card offers no
   * answer that would stop it asking (in this chat, or always), and the
   * route refuses one. Absent on asks from before the lock existed.
   */
  locked?: boolean;
}

export interface TurnView {
  id: string;
  status: TurnStatus;
  kind: TurnKind;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  /** The ask in flight, if the turn is waiting on one; absent or null otherwise. */
  pendingPermission?: PendingToolPermission | null;
}

export interface ChatToolConfigView {
  connectors: string[];
}

export interface ChatView {
  id: string;
  title: string | null;
  spaceId: string | null;
  spaceName: string | null;
  /** Which section the space lives under; null outside a space. */
  spaceKind: 'chat' | 'code' | null;
  /**
   * The chat sits in a local code space (lib/code/local/): its code_*
   * tools run on the person's own machine, so there is no checkout here
   * to show beside the thread.
   */
  local?: boolean;
  /**
   * A local chat only: the viewer's own machine as the chat was read,
   * null while it is not connected. The watch (`…/watch`, `machine`)
   * keeps it current; a turn starts only while it is there.
   */
  machine?: { label: string; root: string; sendsQueue: boolean } | null;
  /** The host of a code space's repository, which names its pipelines: Actions on GitHub, Pipelines on Bitbucket. */
  spaceHost?: 'github' | 'bitbucket' | null;
  /** The branch of a code chat's worktree as the worker last saw it; null when it has none yet. */
  spaceBranch: string | null;
  llmModelId: string | null;
  toolConfig: ChatToolConfigView | null;
  /** The space's own toolset, for the Tools popover's fallback chain; null outside a space or when the space has none. */
  spaceToolConfig: ChatToolConfigView | null;
  thinkingEnabled: boolean;
  /**
   * Auto mode (auto-mode.ts): the chat's tools run without asking and a
   * turn carries on until the model marks the task complete. Only a code
   * space's chat honours it; elsewhere it is stored and ignored.
   */
  autoMode: boolean;
  ownerSubject: string;
  ownerName: string | null;
  role: ChatRole;
  archived: boolean;
  /**
   * A temporary chat (temporary.ts): no memories read or kept, and deleted
   * after a day without activity. Settable only while the chat is empty.
   */
  temporary: boolean;
  /**
   * The content could not be opened, and why (docs/delegate-key-design.md):
   * the person's key is not delegated to this session, or they have not
   * enrolled. The page shows a notice instead of a thread of markers.
   */
  /** Why the chat's content cannot be read right now, if it cannot (content-crypto.ts). */
  keyUnavailable: 'delegation' | 'not-enrolled' | 'no-key' | 'delegate' | null;
  createdAt: string;
  updatedAt: string;
  /** The running turn, if one is in flight when the page loads. */
  activeTurn: TurnView | null;
  /**
   * The chat's model suspended on its tasks (tasks/wake.ts) and has not
   * been woken yet: the thread watches for the turn that wakes it.
   */
  taskWait?: boolean;
  /**
   * What is going on behind the chat as the page loads: its background
   * sub-agents and its sleep (background.ts). The indicator above the
   * message box starts from this, and asks again only when something may
   * have changed.
   */
  background?: ChatBackgroundView;
  /** Files tools produced in this chat, oldest first. */
  artifacts: AttachmentView[];
  /**
   * Tokens the chat's next request will carry (compaction.ts's estimate: the
   * last reply's measured usage, or the summary plus unfolded text after a
   * compaction). Null before any reply, and for a chat whose content is sealed.
   */
  contextTokens: number | null;
  /**
   * What the last measured request carried, by what it was (platform
   * context, files, messages, tool results, …), for the context ring's
   * list. Null before a reply has been broken down.
   */
  contextBreakdown: ContextBreakdown | null;
  /** The owner's messages waiting behind the running turn, in send order (queued-sends.ts). */
  queue: QueuedSend[];
  /** The owner's unsent composer text, '' when there is none (drafts.ts). */
  draft: string;
  /**
   * The prompts kept for the chat's last reply (suggested-prompts.ts), owner
   * only. Null when none are kept for it: the page then asks for them.
   */
  suggestions?: string[] | null;
}

/**
 * One send held for after the running turn: a message (with what the
 * composer submitted) or a compaction pass. `id` is the composer's own
 * handle for removing or correcting it.
 */
export type QueuedSend = (
  | {
      id: number;
      kind: 'message';
      input: { text: string; attachments: AttachmentView[]; voice?: boolean };
    }
  | { id: number; kind: 'compact' }
) & {
  /**
   * Queued in the Renkei CLI, on the machine. A local code space's chat
   * sends these before the page's when both are waiting: the person at
   * the machine wins a tie.
   */
  from?: 'machine';
  /**
   * The id it goes out with (chat_turns.send_id), drawn when it was
   * queued: whoever sends it — this page, another, the CLI — names the
   * same id, so it starts one turn however many try.
   */
  sendId?: string;
};

export interface ChatListItem {
  id: string;
  title: string | null;
  spaceId: string | null;
  /** The space's name; null outside a space. */
  spaceName: string | null;
  /** Which kind of space that is — a chat in a code space is listed
   *  with a different mark than one in a chat space. Null outside one. */
  spaceKind: 'chat' | 'code' | null;
  /** That space is a local code space: its files are on the person's own machine. */
  spaceLocal?: boolean;
  /** A code space's checkout branch, named under the title beside the space. */
  spaceBranch: string | null;
  updatedAt: string;
  lastMessageAt: string | null;
  archived: boolean;
  /** See ChatView.temporary. */
  temporary: boolean;
  ownerSubject: string;
  ownerName: string | null;
  /** How the viewer sees it: theirs, shared by name, or via a space. */
  via: 'owner' | 'grant' | 'space';
}

export interface ModelOption {
  id: string;
  label: string;
  provider: string;
  model: string;
  isDefault: boolean;
  /** Anthropic models take a thinking budget; the OpenAI dialect does not. */
  supportsThinking: boolean;
  /** Context window in tokens, as the admin recorded it; null when none was. */
  contextWindow: number | null;
  /**
   * Why this person cannot start a turn on this model right now: their
   * token limit, or the model's own, is reached ("Weekly limit reached ·
   * resets Mon 16 Nov, 00:00 UTC"). Absent or null when they can. The
   * picker shows it and does not let the model be chosen; the server
   * refuses the turn either way.
   */
  limitReached?: string | null;
}

/**
 * The persistence key a widget card would use for this block, were it to
 * remember its own receipt (mcp-widgets/src/ui.ts's `rememberDone`/
 * `recallDone` — `renkei-preview:<previewId>` for most cards,
 * `renkei-email:<draftId>` for the email compose card). Reused server-side,
 * unchanged, as `chat_widget_decisions.state_key` (widget-tools.ts) — one
 * identity, one place that computes it, so the row a card writes and the
 * row chat-view.ts reads back can never drift apart over field-name
 * differences between the widget templates.
 *
 * Null for a block with no widget binding, or one whose structuredContent
 * carries neither id — a results-list (display-only, nothing to decide) or
 * an older row from before either id existed.
 */
export function widgetStateKeyOf(block: ChatBlock): string | null {
  if (block.type !== 'tool_result' || !block.uiResourceUri) return null;
  const content = block.structuredContent;
  if (typeof content !== 'object' || content === null) return null;
  const record: { previewId?: unknown; draftId?: unknown } = content;
  if (typeof record.previewId === 'string' && record.previewId) {
    return `renkei-preview:${record.previewId}`;
  }
  if (typeof record.draftId === 'string' && record.draftId) {
    return `renkei-email:${record.draftId}`;
  }
  return null;
}

/** Bytes of a base64 string, without decoding it. */
function base64Bytes(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((data.length * 3) / 4) - padding);
}

export function toChatBlock(block: LlmContentBlock): ChatBlock {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text };
    case 'thinking':
      return { type: 'thinking', thinking: block.thinking };
    case 'redacted_thinking':
      return { type: 'redacted_thinking' };
    case 'tool_use':
      return {
        type: 'tool_use',
        id: block.id,
        name: block.name,
        input: block.input,
        ...(block.partialJson !== undefined ? { partialJson: block.partialJson } : {}),
      };
    case 'tool_result':
      return {
        type: 'tool_result',
        toolUseId: block.toolUseId,
        content: block.content,
        ...(block.isError ? { isError: true } : {}),
        ...(block.uiResourceUri ? { uiResourceUri: block.uiResourceUri } : {}),
        ...('structuredContent' in block ? { structuredContent: block.structuredContent } : {}),
        ...(block.durationMs !== undefined ? { durationMs: block.durationMs } : {}),
      };
    case 'document':
      return {
        type: 'document',
        mediaType: block.mediaType,
        ...(block.title ? { title: block.title } : {}),
        bytes: base64Bytes(block.dataBase64),
      };
    case 'image':
      return { type: 'image', mediaType: block.mediaType, bytes: base64Bytes(block.dataBase64) };
  }
}

export function toChatBlocks(blocks: LlmContentBlock[]): ChatBlock[] {
  return blocks.map(toChatBlock);
}
