/**
 * why: the component draws the queue ids, not the reducer: they are a
 * counter the voice ticket needs at once.
 */

import { isRecord, isString, recordOrNull } from '@renkei/guards';
import type { ChatMessageView, ChatView, ModelOption, QueuedSend } from '@/lib/chat/views';
import { resumeCodeOf } from '@/lib/code/local/resume-code';
import type { ComposerSubmit, QueuedComposerItem } from './composer.model';

export type ManageDialog = 'rename' | 'delete' | 'branch';

export interface ThreadSendState {
  /** invariant: oldest first. */
  queue: QueuedSend[];

  editing: ChatMessageView | null;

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

export function lastQueueId(queue: QueuedSend[]): number {
  return queue.reduce((max, item) => Math.max(max, item.id), 0);
}

export type ThreadSendAction =
  | { type: 'messageQueued'; id: number; sendId: string; input: ComposerSubmit }
  | { type: 'compactQueued'; id: number; sendId: string }
  /**
   * invariant: a Send the server refused for a turn the page had not heard of
   * waits first in line, under the id it had if it came out of the queue.
   */
  | { type: 'sendHeld'; id: number; sendId: string; input: ComposerSubmit }
  | { type: 'queuedRemoved'; id: number }
  | { type: 'queueCleared' }
  | { type: 'queuedSent'; id: number }
  /** why: a held voice message's words were heard again in another language. */
  | { type: 'queuedTextCorrected'; id: number; text: string }
  | { type: 'editStarted'; message: ChatMessageView }
  | { type: 'editCancelled' }
  | { type: 'resendAsked'; message: ChatMessageView }
  | { type: 'resendDismissed' }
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
      // why: the id it was sent with stays. If that send did start a turn, the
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
      return { ...state, manageBusy: false, manageError: action.error };
    case 'manageDone':
      return { ...state, manageBusy: false, dialog: null };
  }
}

export function submitRoute(
  state: Pick<ThreadSendState, 'editing'>,
  running: boolean
): 'resend' | 'send' | 'queue' {
  if (state.editing) return 'resend';
  return running ? 'queue' : 'send';
}

export function refusedForMachineOffline(answer: {
  status: number;
  data: { code?: string } | null;
}): boolean {
  return answer.status === 409 && answer.data?.code === 'machine-offline';
}

/**
 * why: the page sends only when it knows of no running turn, so this is a
 * turn the server started (a watched pull request or a finished task woke
 * the chat) or another tab did. The message is held behind it, not lost to
 * an error.
 */
export function refusedForRunningTurn(answer: {
  status: number;
  data: { code?: string } | null;
}): boolean {
  return answer.status === 409 && answer.data?.code === 'turn-running';
}

/**
 * why: a chat suspended on its tasks, or watching a pull request, is woken
 * on the server by a turn no Send of this page started, so the page looks
 * for one now and then. Not while a turn runs: its stream says when it ends.
 */
export function looksForWake(chat: {
  running: boolean;
  taskWait: boolean;
  watching: boolean;
}): boolean {
  return !chat.running && (chat.taskWait || chat.watching);
}

/**
 * why: a chat touched since the page last read it was woken and already
 * answered between two looks, so it is read again too.
 */
export function wakeFound(look: {
  /** invariant: what the page believed, that the chat is suspended on its tasks. */
  taskWait: boolean;
  /** invariant: the server still holds that wait. */
  waiting: boolean;
  turnRunning: boolean;
  /** invariant: the chat's `updatedAt` as the page last read it. */
  seenAt: string;
  updatedAt: string;
}): boolean {
  if (look.turnRunning) return true;
  if (look.taskWait && !look.waiting) return true;
  return look.updatedAt !== look.seenAt;
}

export function isCompactCommand(text: string): boolean {
  return text.trim().toLowerCase() === '/compact';
}

/**
 * why: nothing goes while a reply is still being read aloud. A turn starting
 * mid-sentence would silence it, and words spoken over a reply asked to wait.
 */
export function nextToSend(
  queue: QueuedSend[],
  context: { running: boolean; readingReply: boolean; machine?: LocalMachine }
): QueuedSend | null {
  if (context.running || context.readingReply) return null;
  // why: in a local code space's chat nothing goes while the machine is away,
  // and the machine's own screen sends the queue while it is there.
  if (context.machine !== undefined && !pageSendsQueue(context.machine)) return null;
  return queue.find((item) => item.from === 'machine') ?? queue[0] ?? null;
}

/**
 * invariant: null while the machine of a local code space's chat is not
 * connected; undefined for any other chat.
 */
export type LocalMachine = { label: string; root: string; sendsQueue: boolean } | null;

export function machineOf(data: unknown): LocalMachine {
  const machine = isRecord(data) ? recordOrNull(data.machine) : null;
  if (!machine || !isString(machine.label) || !isString(machine.root)) return null;
  return { label: machine.label, root: machine.root, sendsQueue: machine.sendsQueue === true };
}

export function watchedTurnOf(data: unknown): string | null {
  const turnId = isRecord(data) ? data.turnId : null;
  return isString(turnId) && turnId !== '' ? turnId : null;
}

export function pageSendsQueue(machine: LocalMachine | undefined): boolean {
  return machine === undefined || (machine !== null && !machine.sendsQueue);
}

/**
 * why: with the chat's machine away a turn could not start; the message
 * goes when the machine is back.
 */
export function sendWaits(context: { running: boolean; machine?: LocalMachine }): boolean {
  return context.running || context.machine === null;
}

/**
 * invariant: `connected` is the machine as last heard, undefined before the
 * first word. The first word reads nothing again: the pane has just read.
 */
export function filesWatchRereads(
  connected: boolean | undefined,
  event: { type: 'changed' } | { type: 'machine'; machine: { connected: boolean } | null }
): { reread: boolean; connected: boolean | undefined } {
  if (event.type === 'changed') return { reread: true, connected };
  const now = event.machine?.connected === true;
  return { reread: connected !== undefined && now !== connected, connected: now };
}

export function resumeCommand(chatId: string): string {
  return `renkei resume ${resumeCodeOf(chatId)}`;
}

export function machineAwayNotice(machine: LocalMachine | undefined): string | null {
  if (machine !== null) return null;
  return 'Your machine is not connected. Start the Renkei CLI in the space’s folder; what you send here waits in the queue until it is back.';
}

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

/**
 * invariant: lost means the send may have reached the server without its
 * answer coming back (no answer at all, or a server down or restarting),
 * as opposed to one the server refused.
 */
export function answerLost(status: number): boolean {
  return status === 0 || status >= 500;
}

/** invariant: `request` is what the send asked, serialized. */
export interface LostSend {
  request: string;
  sendId: string;
}

/**
 * why: Send pressed again on what is still in the box goes out with the
 * lost try's id, so a try that did reach the server is not posted twice.
 */
export function sendIdFor(lost: LostSend | null, request: string, fresh: string): string {
  return lost?.request === request ? lost.sendId : fresh;
}

export function turnRequest(
  input: ComposerSubmit,
  modelId: string | null
): {
  text: string;
  attachmentIds: string[];
  llmModelId: string | null;
  voice?: true;
  agentId?: string;
} {
  return {
    text: input.text,
    attachmentIds: input.attachments.map((attachment) => attachment.id),
    llmModelId: modelId,
    ...(input.voice ? { voice: true as const } : {}),

    ...(input.agentId ? { agentId: input.agentId } : {}),
  };
}

/** invariant: a null `input` resends the prompt as it was. */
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

/**
 * why: a prompt's stored text holds the attachment excerpts the model saw,
 * which the person did not type.
 */
export function promptTextOf(message: ChatMessageView): string {
  return message.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .replace(/<attachment [^>]*>[\s\S]*?<\/attachment>/g, '')
    .trim();
}

export function resentPrompt(
  message: ChatMessageView,
  input: ComposerSubmit | null
): ComposerSubmit {
  return {
    text: input ? input.text : promptTextOf(message),
    attachments: [...message.attachments, ...(input?.attachments ?? [])],
  };
}

export function promptActionsOffered(context: {
  isOwner: boolean;
  running: boolean;
  sending: boolean;
}): boolean {
  return context.isOwner && !context.running && !context.sending;
}

export function renameRequest(draft: string): { title: string } | { error: string } {
  const title = draft.trim();
  return title ? { title } : { error: 'The name can’t be empty.' };
}

/**
 * why: "+ New" makes its chat empty, and the menu lists a chat from its
 * first message (lib/chat/sidebar.ts) out of the layout's server data, which
 * only a refresh moves. The first turn's start brings the chat into the menu
 * while its reply is still coming. Later turns leave the list to the turn's
 * end, which carries the model's title and the day's ordering too, and a
 * chat opened mid-reply was listed by the same render that drew it.
 */
export function menuRefreshOnTurnStart(chat: {
  messagesBefore: number;

  loadedRunning: boolean;
}): boolean {
  return chat.messagesBefore === 0 && !chat.loadedRunning;
}

export function initialModelId(
  chat: Pick<ChatView, 'llmModelId'>,
  models: Pick<ModelOption, 'id' | 'isDefault'>[]
): string | null {
  return chat.llmModelId ?? models.find((model) => model.isDefault)?.id ?? models[0]?.id ?? null;
}

export function modelPickable(model: Pick<ModelOption, 'limitReached'>): boolean {
  return !model.limitReached;
}

/** invariant: null stands for "the defaults". */
export function connectorsPatch(next: string[] | null): {
  toolConfig: { connectors: string[] } | null;
} {
  return { toolConfig: next ? { connectors: next } : null };
}
