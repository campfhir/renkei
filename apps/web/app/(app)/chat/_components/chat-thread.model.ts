/**
 * The thread's send path (chat-thread.tsx), without the stream: the sends
 * queued behind a running turn (added, removed one at a time, cleared,
 * drained oldest first and only once the model is free), what a turn or a
 * resend asks the server for, editing and resending an earlier prompt, and
 * the rename / delete / branch dialogs.
 *
 * The component makes the calls, holds the stream and the voice, draws the
 * queue ids (a counter the voice ticket needs at once), and dispatches
 * what the person did and what the server answered; tested in
 * chat-thread.model.test.ts.
 */

import { isRecord, isString, recordOrNull } from '@renkei/guards';
import type { ChatMessageView, ChatView, ModelOption, QueuedSend } from '@/lib/chat/views';
import { resumeCodeOf } from '@/lib/code/local/resume-code';
import type { ComposerSubmit, QueuedComposerItem } from './composer.model';
import type { BriefingStage } from './voice-mode.model';

export type ManageDialog = 'rename' | 'delete' | 'branch';

export interface ThreadSendState {
  /** Sends held for after the running turn, oldest first. */
  queue: QueuedSend[];
  /** An earlier prompt being rewritten in the composer. */
  editing: ChatMessageView | null;
  /** An earlier prompt waiting on "Resend?" being confirmed. */
  confirmResend: ChatMessageView | null;
  dialog: ManageDialog | null;
  renameDraft: string;
  manageBusy: boolean;
  manageError: string | null;
}

export function initialThreadSend(chat: Pick<ChatView, 'queue'>): ThreadSendState {
  return {
    queue: chat.queue,
    editing: null,
    confirmResend: null,
    dialog: null,
    renameDraft: '',
    manageBusy: false,
    manageError: null,
  };
}

/** The highest id among held sends, so the next one drawn is new. */
export function lastQueueId(queue: QueuedSend[]): number {
  return queue.reduce((max, item) => Math.max(max, item.id), 0);
}

export type ThreadSendAction =
  /** A message held behind the running turn; `id` is drawn by the component. */
  | { type: 'messageQueued'; id: number; sendId: string; input: ComposerSubmit }
  | { type: 'compactQueued'; id: number; sendId: string }
  /**
   * A Send the server refused because a turn was already running — one the
   * page had not heard of: the message waits first in line, under the id it
   * had if it came out of the queue.
   */
  | { type: 'sendHeld'; id: number; sendId: string; input: ComposerSubmit }
  | { type: 'queuedRemoved'; id: number }
  | { type: 'queueCleared' }
  /** The oldest held send went out. */
  | { type: 'queuedSent'; id: number }
  /** The words of a held voice message were heard again in another language. */
  | { type: 'queuedTextCorrected'; id: number; text: string }
  | { type: 'editStarted'; message: ChatMessageView }
  | { type: 'editCancelled' }
  | { type: 'resendAsked'; message: ChatMessageView }
  | { type: 'resendDismissed' }
  /** A resend (edited or as it was) started its turn. */
  | { type: 'resent' }
  | { type: 'renameOpened'; title: string | null }
  | { type: 'deleteOpened' }
  | { type: 'branchOpened' }
  | { type: 'dialogClosed' }
  | { type: 'renameTyped'; text: string }
  | { type: 'manageStarted' }
  | { type: 'manageFailed'; error: string }
  | { type: 'manageDone' };

export function threadSendReducer(
  state: ThreadSendState,
  action: ThreadSendAction
): ThreadSendState {
  switch (action.type) {
    case 'messageQueued':
      return {
        ...state,
        queue: [
          ...state.queue,
          { id: action.id, kind: 'message', input: action.input, sendId: action.sendId },
        ],
      };
    case 'compactQueued':
      return {
        ...state,
        queue: [...state.queue, { id: action.id, kind: 'compact', sendId: action.sendId }],
      };
    case 'sendHeld':
      // The id it was sent with stays: if that send did start a turn, the
      // next try is answered with it rather than posting it again.
      return {
        ...state,
        queue: [
          { id: action.id, kind: 'message', input: action.input, sendId: action.sendId },
          ...state.queue.filter((item) => item.id !== action.id),
        ],
      };
    case 'queuedRemoved':
    case 'queuedSent':
      return { ...state, queue: state.queue.filter((item) => item.id !== action.id) };
    case 'queueCleared':
      return { ...state, queue: [] };
    case 'queuedTextCorrected':
      return {
        ...state,
        queue: state.queue.map((item) =>
          item.id === action.id && item.kind === 'message'
            ? { ...item, input: { ...item.input, text: action.text } }
            : item
        ),
      };
    case 'editStarted':
      return { ...state, editing: action.message };
    case 'editCancelled':
      return { ...state, editing: null };
    case 'resendAsked':
      return { ...state, confirmResend: action.message };
    case 'resendDismissed':
      return { ...state, confirmResend: null };
    case 'resent':
      return { ...state, editing: null };
    case 'renameOpened':
      return { ...state, dialog: 'rename', renameDraft: action.title ?? '', manageError: null };
    case 'deleteOpened':
      return { ...state, dialog: 'delete', manageError: null };
    case 'branchOpened':
      return { ...state, dialog: 'branch' };
    case 'dialogClosed':
      return { ...state, dialog: null };
    case 'renameTyped':
      return { ...state, renameDraft: action.text };
    case 'manageStarted':
      return { ...state, manageBusy: true, manageError: null };
    case 'manageFailed':
      // The dialog stays open with the reason.
      return { ...state, manageBusy: false, manageError: action.error };
    case 'manageDone':
      return { ...state, manageBusy: false, dialog: null };
  }
}

/**
 * Where a submit from the composer goes: a resend of the prompt being
 * edited; otherwise straight out, or held while a turn (a reply or a
 * compaction pass) runs — a Send then queues instead of being rejected.
 */
export function submitRoute(
  state: Pick<ThreadSendState, 'editing'>,
  running: boolean
): 'resend' | 'send' | 'queue' {
  if (state.editing) return 'resend';
  return running ? 'queue' : 'send';
}

/**
 * Whether a refused Send was refused for a running turn. The page sends
 * only when it knows of none, so this is a turn the server started (a
 * watched pull request or a finished task woke the chat) or another tab
 * did: the message is held behind it, not lost to an error.
 */
/** Refused because the chat is a local code space's and its machine is not connected. */
export function refusedForMachineOffline(answer: {
  status: number;
  data: { code?: string } | null;
}): boolean {
  return answer.status === 409 && answer.data?.code === 'machine-offline';
}

export function refusedForRunningTurn(answer: {
  status: number;
  data: { code?: string } | null;
}): boolean {
  return answer.status === 409 && answer.data?.code === 'turn-running';
}

/**
 * Whether the page looks, now and then, for a turn no Send of its own
 * started: the chat is suspended on its tasks, or watches a pull request —
 * either wakes it on the server. Not while a turn runs: its stream says
 * when it ends.
 */
export function looksForWake(chat: {
  running: boolean;
  taskWait: boolean;
  watching: boolean;
}): boolean {
  return !chat.running && (chat.taskWait || chat.watching);
}

/**
 * What a look found, and whether the chat is to be read again for it: a
 * turn is running, the wait the page knew of is over, or the chat was
 * touched since the page last read it (woken and already answered between
 * two looks).
 */
export function wakeFound(look: {
  /** The page believed the chat suspended on its tasks. */
  taskWait: boolean;
  /** The server still holds that wait. */
  waiting: boolean;
  turnRunning: boolean;
  /** The chat's `updatedAt` as the page last read it, and as it is now. */
  seenAt: string;
  updatedAt: string;
}): boolean {
  if (look.turnRunning) return true;
  if (look.taskWait && !look.waiting) return true;
  return look.updatedAt !== look.seenAt;
}

/** "/compact" is a command, not a message: it runs a compaction pass directly. */
export function isCompactCommand(text: string): boolean {
  return text.trim().toLowerCase() === '/compact';
}

/**
 * The held send to go out now, or null. Nothing goes while a turn runs,
 * nor while a reply is still being read aloud — a turn starting mid-
 * sentence would silence it, and words spoken over a reply asked to wait.
 */
export function nextToSend(
  queue: QueuedSend[],
  context: { running: boolean; readingReply: boolean; machine?: LocalMachine }
): QueuedSend | null {
  if (context.running || context.readingReply) return null;
  // A local code space's chat: nothing goes while the machine is away,
  // and the machine's own screen sends the queue while it is there.
  if (context.machine !== undefined && !pageSendsQueue(context.machine)) return null;
  return queue.find((item) => item.from === 'machine') ?? queue[0] ?? null;
}

/**
 * The person's machine, for a chat in a local code space: connected
 * (what it is called, the folder, whether its CLI sends the queue) or
 * null while it is not. Undefined for any other chat.
 */
export type LocalMachine = { label: string; root: string; sendsQueue: boolean } | null;

/** The machine a watch's `machine` event names; null for none, or anything else. */
export function machineOf(data: unknown): LocalMachine {
  const machine = isRecord(data) ? recordOrNull(data.machine) : null;
  if (!machine || !isString(machine.label) || !isString(machine.root)) return null;
  return { label: machine.label, root: machine.root, sendsQueue: machine.sendsQueue === true };
}

/** The running turn a watch's `turn` event names; null for none. */
export function watchedTurnOf(data: unknown): string | null {
  const turnId = isRecord(data) ? data.turnId : null;
  return isString(turnId) && turnId !== '' ? turnId : null;
}

/** Whether this page sends the queue: any chat, but a local one only while its machine is there and does not. */
export function pageSendsQueue(machine: LocalMachine | undefined): boolean {
  return machine === undefined || (machine !== null && !machine.sendsQueue);
}

/**
 * Whether a Send waits in the queue instead of going out: a reply is
 * running, or the chat's machine is away (a turn could not start; the
 * message goes when the machine is back).
 */
export function sendWaits(context: { running: boolean; machine?: LocalMachine }): boolean {
  return context.running || context.machine === null;
}

/**
 * A local chat's code pane reads its folder again (the tree, the changed
 * files, the open files) when the machine says the folder changed — an
 * edit, a commit or a push there, by anyone — and when the machine comes
 * back or goes away. `connected` is the machine as last heard; undefined
 * before the first word, which reads nothing again: the pane has just read.
 */
export function filesWatchRereads(
  connected: boolean | undefined,
  event: { type: 'changed' } | { type: 'machine'; machine: { connected: boolean } | null }
): { reread: boolean; connected: boolean | undefined } {
  if (event.type === 'changed') return { reread: true, connected };
  const now = event.machine?.connected === true;
  return { reread: connected !== undefined && now !== connected, connected: now };
}

/** What a terminal in the space's folder runs to carry on a local chat there (resume-code.ts). */
export function resumeCommand(chatId: string): string {
  return `renkei resume ${resumeCodeOf(chatId)}`;
}

/** What the box says over the message box while a local chat's machine is away; null otherwise. */
export function machineAwayNotice(machine: LocalMachine | undefined): string | null {
  if (machine !== null) return null;
  return 'Your machine is not connected. Start the Renkei CLI in the space’s folder; what you send here waits in the queue until it is back.';
}

/** The queue as the composer lists it: what each item will do, in a line. */
export function queueView(queue: QueuedSend[]): QueuedComposerItem[] {
  return queue.map((item) => ({
    id: item.id,
    isCompact: item.kind === 'compact',
    label:
      item.kind === 'compact'
        ? 'Compact this conversation'
        : item.input.text.trim() ||
          (item.input.attachments.length > 0
            ? `${item.input.attachments.length} file${item.input.attachments.length === 1 ? '' : 's'}`
            : 'Message'),
  }));
}

/** What a Send asks the server for (the client adds the browser's time zone). */
/**
 * A send that may have reached the server without its answer coming
 * back — no answer at all, or a server down or restarting — rather than
 * one the server refused.
 */
export function answerLost(status: number): boolean {
  return status === 0 || status >= 500;
}

/** A send whose answer was lost: what it asked (`request`, serialized), and its id. */
export interface LostSend {
  request: string;
  sendId: string;
}

/**
 * The id a send goes out with: the same as a lost try of the same request
 * (the person pressing Send again on what is still in the box), so a try
 * that did reach the server is not posted twice; else `fresh`.
 */
export function sendIdFor(lost: LostSend | null, request: string, fresh: string): string {
  return lost?.request === request ? lost.sendId : fresh;
}

export function turnRequest(
  input: ComposerSubmit,
  modelId: string | null,
  /** The chat was opened from the briefing and this is its first message: the briefing goes along. */
  briefing = false
): {
  text: string;
  attachmentIds: string[];
  llmModelId: string | null;
  voice?: true;
  agentId?: string;
  briefing?: true;
} {
  return {
    text: input.text,
    attachmentIds: input.attachments.map((attachment) => attachment.id),
    llmModelId: modelId,
    ...(input.voice ? { voice: true as const } : {}),
    // Addressed to an agent from the composer (agent-mention.model.ts).
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(briefing ? { briefing: true as const } : {}),
  };
}

/**
 * Where the reading of the briefing a conversation opens with has got to.
 * Null in a chat not opened from one, and once something has been asked.
 */
export function briefingStage(input: {
  opened: boolean;
  /** The words, once they are here; 'failed' when they could not be had. */
  words: string | 'failed' | null;
  /** The speaker is reading them. */
  sounding: boolean;
  messages: number;
}): BriefingStage | null {
  if (!input.opened || input.messages > 0) return null;
  if (input.words === 'failed') return 'failed';
  if (input.words === null) return 'getting';
  return input.sounding ? 'reading' : 'read';
}

/** What a resend asks for: the edited text and new files, or (null) the prompt as it was. */
export function resendRequest(
  input: ComposerSubmit | null,
  modelId: string | null
): { text: string | null; attachmentIds: string[]; llmModelId: string | null; voice?: true } {
  return {
    text: input ? input.text : null,
    attachmentIds: input ? input.attachments.map((attachment) => attachment.id) : [],
    llmModelId: modelId,
    ...(input?.voice ? { voice: true as const } : {}),
  };
}

/** The typed text of a prompt row, without the attachment excerpts the model saw. */
export function promptTextOf(message: ChatMessageView): string {
  return message.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .replace(/<attachment [^>]*>[\s\S]*?<\/attachment>/g, '')
    .trim();
}

/** The prompt row a resend shows: the new text (or the old), the old files and any new ones. */
export function resentPrompt(
  message: ChatMessageView,
  input: ComposerSubmit | null
): ComposerSubmit {
  return {
    text: input ? input.text : promptTextOf(message),
    attachments: [...message.attachments, ...(input?.attachments ?? [])],
  };
}

/** An earlier prompt can be edited or resent only by the owner, with nothing running or sending. */
export function promptActionsOffered(context: {
  isOwner: boolean;
  running: boolean;
  sending: boolean;
}): boolean {
  return context.isOwner && !context.running && !context.sending;
}

/** What Rename saves: the trimmed name, or why not. */
export function renameRequest(draft: string): { title: string } | { error: string } {
  const title = draft.trim();
  return title ? { title } : { error: 'The name can’t be empty.' };
}

/**
 * Whether a turn starting re-reads the app menu's chat list. "+ New" makes
 * its chat empty, and the menu lists a chat from its first message
 * (lib/chat/sidebar.ts) out of the layout's server data, which only a
 * refresh moves: the first turn's start brings the chat into the menu
 * while its reply is still coming, under the title the server derived
 * from the prompt. Every later turn leaves the list to the turn's end,
 * which carries the model's title and the day's ordering too — and a chat
 * opened mid-reply (a turn already running on load) was listed by the
 * same render that drew it.
 */
export function menuRefreshOnTurnStart(chat: {
  /** How many messages the thread held before this turn began. */
  messagesBefore: number;
  /** Whether a turn was already running when the page loaded. */
  loadedRunning: boolean;
}): boolean {
  return chat.messagesBefore === 0 && !chat.loadedRunning;
}

/** The model a chat opens on: its own, else the organization's default, else the first, else none. */
export function initialModelId(
  chat: Pick<ChatView, 'llmModelId'>,
  models: Pick<ModelOption, 'id' | 'isDefault'>[]
): string | null {
  return chat.llmModelId ?? models.find((model) => model.isDefault)?.id ?? models[0]?.id ?? null;
}

/** Whether the picker lets a model be chosen: not one the person is at a token limit for. */
export function modelPickable(model: Pick<ModelOption, 'limitReached'>): boolean {
  return !model.limitReached;
}

/** The chat's tool choice as saved: a list of connectors, or null for "the defaults". */
export function connectorsPatch(next: string[] | null): {
  toolConfig: { connectors: string[] } | null;
} {
  return { toolConfig: next ? { connectors: next } : null };
}
