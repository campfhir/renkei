/**
 * security: every shape here is JSON-safe and free of anything the client
 * must not carry: attachment blocks lose their base64 (the bytes are
 * reachable only through the download route), and nothing carries a
 * subject other than the owner's for attribution.
 */

import type { ChatBackgroundView } from './background-view';
import type { LlmContentBlock, LlmUsage } from '@renkei/agent-llm';

export type ChatRole = 'owner' | 'viewer';
export type MessageRole = 'user' | 'assistant';
/**
 * invariant: 'nudge' is a user-role row the runner itself wrote in auto mode,
 * the word to carry on when a reply ended without the task marked complete
 * (auto-mode.ts). Shown as a note, never as the person's bubble.
 * 'note' is a user-role row the code pane wrote for what the person did
 * to the checkout by hand: a save, a commit, a push (lib/code/notes.ts).
 * Shown as a small line too; the model reads it as part of the thread.
 * 'decision' is a user-role row for what the person decided on a preview
 * card (widget-tools.ts, the card's `ui/update-model-context`). The card
 * itself shows the outcome as its receipt, so the thread draws no line for
 * it; the model reads it as the person's cue to reply, like a 'note'.
 */
export type MessageKind = 'prompt' | 'assistant' | 'tool_results' | 'nudge' | 'note' | 'decision';
export type MessageStatus = 'complete' | 'streaming' | 'canceled' | 'interrupted' | 'failed';
export type TurnStatus = 'running' | 'completed' | 'failed' | 'canceled' | 'interrupted';
/**
 * invariant: 'compaction' is a chat_compact pass riding the turn machinery, no messages of its own.
 */
export type TurnKind = 'reply' | 'compaction';

/**
 * why: a widget card's terminal receipt (mcp-widgets/src/ui.ts's `DoneState`)
 * is reported back to the server (widget-tools.ts's `recordWidgetDecision`)
 * so a card already decided on one device renders that receipt on another
 * instead of live Confirm/Cancel buttons.
 */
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
      /** invariant: the MCP Apps widget binding; see LlmContentBlock's tool_result doc. */
      uiResourceUri?: string;
      structuredContent?: unknown;
      /** invariant: how long the call ran; absent on rows before it was kept. */
      durationMs?: number;
      /**
       * invariant: present only when this block carries a widget (`uiResourceUri`
       * set) and someone, on some device, already confirmed or cancelled it.
       *
       * why: read back from `chat_widget_decisions` and never stored on the row
       * itself (chat-view.ts joins it in at read time), so the model's own
       * view of this call is unaffected.
       */
      resolved?: WidgetDecisionState;
    }
  | { type: 'document'; mediaType: string; title?: string; bytes: number }
  | { type: 'image'; mediaType: string; bytes: number };

/**
 * invariant: `durationMs` is the reply's whole model call; `firstTokenMs` is
 * the wait before anything streamed (prefill and thinking), the part a
 * person experiences as a pause.
 */
export interface MessageTiming {
  durationMs: number;
  /** invariant: null when the call ended before a single block was opened. */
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
  /**
   * invariant: an assistant row's model-call timing; absent or null on every other row and on rows before it was kept.
   */
  timing?: MessageTiming | null;
  error: string | null;
  createdAt: string;

  attachments: AttachmentView[];
}

export interface AttachmentView {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  extractStatus: string;
  /**
   * invariant: the message the file belongs to. For a file a tool produced that
   * is the tool_results row that carried it, which is how the thread puts an
   * image back inside the call that drew it. Absent on a draft.
   */
  messageId?: string | null;
}

export interface SpaceArtifactView extends AttachmentView {
  mode: 'always' | 'on_demand';
  /** invariant: `upload` or `model`. */
  origin: string;
  ownerSubject: string;
  ownerName: string | null;
  /** invariant: the chat it was produced in, when a model wrote it and that chat still exists. */
  chat: { id: string; title: string | null } | null;
  /** invariant: how many spaces hold it, this one included. */
  spacesUsing: number;
  /** invariant: tokens its text takes when kept in context (chars / 4); 0 when there is no text. */
  tokens: number;
  createdAt: string;
}

/** invariant: the API's shape; the page view adds names and usage. */
export interface SpaceArtifactListItem extends AttachmentView {
  origin: string;
  ownerSubject: string;
  mode: 'always' | 'on_demand';
  createdAt: string;
}

/**
 * invariant: 'once' allows this call, 'chat' every call to the tool in this
 * chat, 'always' everywhere from now on; 'deny' refuses this call,
 * 'deny-chat' the tool for the rest of this chat, 'deny-always' everywhere.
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

export function isRefusal(decision: ToolPermissionDecision): boolean {
  return decision === 'deny' || decision === 'deny-chat' || decision === 'deny-always';
}

/**
 * invariant: the tool call a running turn is parked behind: the runner asked,
 * the owner has not answered yet.
 *
 * why: carried on the turn (so a reload or a reconnect through the
 * snapshot path finds it) and on its own stream event (so an open thread
 * shows it the moment it is raised). The call's name and input are in the
 * assistant row's tool_use block by id; only what is needed to find that
 * block and to ask rides here.
 */
export interface PendingToolPermission {
  toolUseId: string;
  messageId: string;
  name: string;
  requestedAt: string;
  /**
   * security: the organization locks this tool as high risk: the card offers
   * no answer that would stop it asking (in this chat, or always), and the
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
  /** invariant: the ask in flight, if the turn is waiting on one; absent or null otherwise. */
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
  /** invariant: which section the space lives under; null outside a space. */
  spaceKind: 'chat' | 'code' | null;
  /**
   * invariant: the chat sits in a local code space (lib/code/local/): its code_*
   * tools run on the person's own machine, so there is no checkout here
   * to show beside the thread.
   */
  local?: boolean;
  /**
   * invariant: a local chat only: the viewer's own machine as the chat was read,
   * null while it is not connected. The watch (`…/watch`, `machine`)
   * keeps it current; a turn starts only while it is there.
   */
  machine?: { label: string; root: string; sendsQueue: boolean } | null;
  /**
   * why: the host of a code space's repository names its pipelines: Actions on GitHub, Pipelines on Bitbucket.
   */
  spaceHost?: 'github' | 'bitbucket' | null;
  /**
   * invariant: the branch of a code chat's worktree as the worker last saw it; null when it has none yet.
   */
  spaceBranch: string | null;
  llmModelId: string | null;
  toolConfig: ChatToolConfigView | null;
  /**
   * invariant: the space's own toolset, for the Tools popover's fallback chain; null outside a space or when the space has none.
   */
  spaceToolConfig: ChatToolConfigView | null;
  thinkingEnabled: boolean;
  /**
   * invariant: in auto mode (auto-mode.ts) the chat's tools run without asking
   * and a turn carries on until the model marks the task complete. Only a
   * code space's chat honours it; elsewhere it is stored and ignored.
   */
  autoMode: boolean;
  ownerSubject: string;
  ownerName: string | null;
  role: ChatRole;
  archived: boolean;
  /**
   * invariant: a temporary chat (temporary.ts) reads and keeps no memories and
   * is deleted after a day without activity. Settable only while the chat
   * is empty.
   */
  temporary: boolean;
  /**
   * invariant: why the chat's content cannot be opened right now, if it cannot
   * (content-crypto.ts, docs/delegate-key-design.md). The page shows a
   * notice instead of a thread of markers.
   */
  keyUnavailable: 'delegation' | 'not-enrolled' | 'no-key' | 'delegate' | null;
  createdAt: string;
  updatedAt: string;
  /** invariant: the running turn, if one is in flight when the page loads. */
  activeTurn: TurnView | null;
  /**
   * invariant: the chat's model suspended on its tasks (tasks/wake.ts) and has
   * not been woken yet: the thread watches for the turn that wakes it.
   */
  taskWait?: boolean;
  /**
   * invariant: what is going on behind the chat as the page loads: its
   * background sub-agents and its sleep (background.ts). The indicator above
   * the message box starts from this, and asks again only when something may
   * have changed.
   */
  background?: ChatBackgroundView;
  /** invariant: files tools produced in this chat, oldest first. */
  artifacts: AttachmentView[];
  /**
   * invariant: tokens the chat's next request will carry (compaction.ts's
   * estimate: the last reply's measured usage, or the summary plus unfolded
   * text after a compaction). Null before any reply, and for a chat whose
   * content is sealed.
   */
  contextTokens: number | null;
  /**
   * invariant: the owner's messages waiting behind the running turn, in send order (queued-sends.ts).
   */
  queue: QueuedSend[];
  /** invariant: the owner's unsent composer text, '' when there is none (drafts.ts). */
  draft: string;
}

/**
 * invariant: one send held for after the running turn. `id` is the composer's
 * own handle for removing or correcting it.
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
   * invariant: queued in the Renkei CLI, on the machine. A local code space's
   * chat sends these before the page's when both are waiting: the person at
   * the machine wins a tie.
   */
  from?: 'machine';
  /**
   * invariant: the id it goes out with (chat_turns.send_id), drawn when it was
   * queued. Whoever sends it (this page, another, the CLI) names the same
   * id, so it starts one turn however many try.
   */
  sendId?: string;
};

export interface ChatListItem {
  id: string;
  title: string | null;
  spaceId: string | null;
  /** invariant: null outside a space. */
  spaceName: string | null;
  /**
   * why: a chat in a code space is listed with a different mark than one in a
   * chat space. Null outside one.
   */
  spaceKind: 'chat' | 'code' | null;
  /** invariant: that space is a local code space: its files are on the person's own machine. */
  spaceLocal?: boolean;

  spaceBranch: string | null;
  updatedAt: string;
  lastMessageAt: string | null;
  archived: boolean;

  temporary: boolean;
  ownerSubject: string;
  ownerName: string | null;
  /** invariant: how the viewer sees it: theirs, shared by name, or via a space. */
  via: 'owner' | 'grant' | 'space';
}

export interface ModelOption {
  id: string;
  label: string;
  provider: string;
  model: string;
  isDefault: boolean;
  /** vendor: Anthropic models take a thinking budget; the OpenAI dialect does not. */
  supportsThinking: boolean;
  /** invariant: tokens, as the admin recorded it; null when none was. */
  contextWindow: number | null;
  /**
   * invariant: why this person cannot start a turn on this model right now:
   * their token limit, or the model's own, is reached ("Weekly limit reached ·
   * resets Mon 16 Nov, 00:00 UTC"). Absent or null when they can. The
   * picker shows it and does not let the model be chosen; the server
   * refuses the turn either way.
   */
  limitReached?: string | null;
}

/**
 * invariant: the persistence key a widget card would use for this block, were
 * it to remember its own receipt (mcp-widgets/src/ui.ts's `rememberDone`/
 * `recallDone`): `renkei-preview:<previewId>` for most cards,
 * `renkei-email:<draftId>` for the email compose card.
 *
 * why: reused server-side, unchanged, as `chat_widget_decisions.state_key`
 * (widget-tools.ts). One identity, one place that computes it, so the row
 * a card writes and the row chat-view.ts reads back can never drift apart
 * over field-name differences between the widget templates.
 *
 * invariant: null for a block with no widget binding, or one whose
 * structuredContent carries neither id: a results-list (display-only,
 * nothing to decide) or an older row from before either id existed.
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
