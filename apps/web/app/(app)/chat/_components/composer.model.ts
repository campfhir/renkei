import type { AttachmentView } from '@/lib/chat/views';
import type { PromptVariables } from '@/lib/chat/prompt-variables';

export interface ComposerSubmit {
  text: string;
  attachments: AttachmentView[];
  /** invariant: set for a message said in a voice conversation, so the reply is written to be heard. */
  voice?: boolean;
  agentId?: string;
}

export interface QueuedComposerItem {
  id: number;
  label: string;
  isCompact: boolean;
}

/** invariant: from this many files on, the chips collapse into one counter chip that opens the full list. */
export const FOLD_AT = 3;
export const UPLOAD_CONCURRENCY = 4;
/** why: the server takes at most this many files in one OCR request. */
export const OCR_BATCH = 12;

/** invariant: 'space' keeps a dropped file as a space artifact; 'message' attaches it to this message only. */
export type DropDestination = 'space' | 'message';

export interface NamedFile {
  name: string;
}

export interface ComposerState<F extends NamedFile = NamedFile> {
  text: string;
  attachments: AttachmentView[];
  /** invariant: files sent to the server and not answered yet. */
  uploading: number;
  /** invariant: files in the uploads under way, answered or not: the denominator of "Uploading 3/14". */
  uploadTotal: number;
  ocrPending: number;
  uploadError: string | null;
  /** invariant: a mass upload waiting on the person's OK. */
  pendingBatch: F[] | null;
  /** invariant: whether the held mass upload keeps its files as space artifacts. */
  keepChoice: boolean;
  /** invariant: in a space, files waiting for the person to say where they go. */
  pendingDrop: F[] | null;
  dropChoice: DropDestination;
  /** invariant: the destination this browser remembers for the space; null until one was chosen. */
  remembered: DropDestination | null;
  /** invariant: Send was pressed while files were still being placed; it goes once they have uploaded. */
  sendWhenUploaded: boolean;
  listOpen: boolean;
  queueOpen: boolean;
  /**
   * invariant: how many elements of the chat window a drag of files has
   * entered and not yet left.
   *
   * vendor: moving from one element to the next enters the new one before
   * leaving the old, so the count stays above zero until the drag leaves
   * the window, is dropped or is called off.
   */
  dragDepth: number;
  prompts: boolean;
  /** invariant: a picked prompt with variables, waiting on the form that fills them. */
  variables: { title: string; body: string; variables: PromptVariables } | null;
  dictating: boolean;
  hearing: boolean;
  dictationError: string | null;
}

export function initialComposer<F extends NamedFile = NamedFile>(
  draft: string | undefined
): ComposerState<F> {
  return {
    text: draft ?? '',
    attachments: [],
    uploading: 0,
    uploadTotal: 0,
    ocrPending: 0,
    uploadError: null,
    pendingBatch: null,
    keepChoice: false,
    pendingDrop: null,
    dropChoice: 'space',
    remembered: null,
    sendWhenUploaded: false,
    listOpen: false,
    queueOpen: false,
    dragDepth: 0,
    prompts: false,
    variables: null,
    dictating: false,
    hearing: false,
    dictationError: null,
  };
}

export type ComposerAction<F extends NamedFile = NamedFile> =
  | { type: 'typed'; text: string }
  | { type: 'editStarted'; text: string }
  | { type: 'editCancelled' }
  | { type: 'submitted' }
  | { type: 'destinationAsked'; files: F[] }
  | { type: 'batchHeld'; files: F[]; keep: boolean }
  | { type: 'uploadStarted'; files: F[]; keep: boolean }
  | { type: 'rememberedLoaded'; choice: DropDestination | null }
  | { type: 'dropChoiceChanged'; choice: DropDestination }
  | { type: 'dropConfirmed'; inSpace: boolean }
  | { type: 'dropCancelled' }
  | { type: 'dropSwitched' }
  | { type: 'batchConfirmed' }
  | { type: 'batchCancelled' }
  | { type: 'fileUploaded'; attachment: AttachmentView }
  | { type: 'fileFailed'; filename: string; error: string | null }
  /** invariant: sent once every file of one upload has been answered. */
  | { type: 'uploadSettled'; count: number }
  | { type: 'ocrStarted'; count: number }
  | {
      type: 'ocrAnswered';
      /** invariant: how many files the request carried. */
      count: number;
      results: { id: string; extractStatus: string }[];
    }
  | { type: 'attachmentRemoved'; id: string }
  /** invariant: Send was pressed while the space question was open. */
  | { type: 'sendQueuedBehindUploads' }
  | { type: 'sendAfterUploadTaken' }
  | { type: 'listOpened' }
  | { type: 'listClosed' }
  | { type: 'queueOpened' }
  | { type: 'queueClosed' }
  | { type: 'queueLengthChanged'; length: number }
  | { type: 'dragEntered' }
  | { type: 'dragLeft' }
  | { type: 'dragEnded' }
  | { type: 'promptsOpened' }
  | { type: 'promptsClosed' }
  | { type: 'promptPicked'; body: string }
  | { type: 'questionOffered'; text: string }
  | { type: 'promptNeedsAnswers'; title: string; body: string; variables: PromptVariables }
  | { type: 'promptFilled'; text: string }
  | { type: 'promptFormClosed' }
  | { type: 'dictationStarted' }
  | { type: 'speechHeard' }
  | { type: 'utteranceEnded' }
  | { type: 'spoken'; text: string }
  | { type: 'transcriptionFailed'; error: string }
  | { type: 'dictationStopped' }
  | { type: 'dictationFailed'; error: string };

export function appendSpoken(current: string, spoken: string): string {
  return current.trim() ? `${current.replace(/\s+$/, '')} ${spoken}` : spoken;
}

export function insertPrompt(current: string, body: string): string {
  return current ? `${current}\n${body}` : body;
}

function withAttachments<F extends NamedFile>(
  state: ComposerState<F>,
  attachments: AttachmentView[]
): ComposerState<F> {
  // why: an emptied list has nothing left to show in its dialog.
  return { ...state, attachments, listOpen: attachments.length === 0 ? false : state.listOpen };
}

export function composerReducer<F extends NamedFile>(
  state: ComposerState<F>,
  action: ComposerAction<F>
): ComposerState<F> {
  switch (action.type) {
    case 'typed':
      return { ...state, text: action.text };
    case 'editStarted':
      return { ...state, text: action.text };
    case 'editCancelled':
      return { ...state, text: '' };
    case 'submitted':
      return withAttachments({ ...state, text: '' }, []);
    case 'destinationAsked':
      return {
        ...state,
        dropChoice: 'space',
        pendingDrop: [...(state.pendingDrop ?? []), ...action.files],
      };
    case 'batchHeld':
      return {
        ...state,
        keepChoice: action.keep,
        pendingBatch: [...(state.pendingBatch ?? []), ...action.files],
      };
    case 'uploadStarted':
      return {
        ...state,
        keepChoice: action.keep,
        uploadError: null,
        uploading: state.uploading + action.files.length,
        uploadTotal: state.uploadTotal + action.files.length,
      };
    case 'rememberedLoaded':
      return { ...state, remembered: action.choice };
    case 'dropChoiceChanged':
      return { ...state, dropChoice: action.choice };
    case 'dropConfirmed':
      if (!state.pendingDrop) return state;
      return {
        ...state,
        pendingDrop: null,
        remembered: action.inSpace ? state.dropChoice : state.remembered,
      };
    case 'dropCancelled':
      return { ...state, pendingDrop: null, sendWhenUploaded: false };
    case 'dropSwitched':
      return { ...state, remembered: otherDestination(switchDestination(state.remembered)) };
    case 'batchConfirmed': {
      const files = state.pendingBatch;
      if (!files) return state;
      return composerReducer(
        { ...state, pendingBatch: null },
        { type: 'uploadStarted', files, keep: state.keepChoice }
      );
    }
    case 'batchCancelled':
      return { ...state, pendingBatch: null, sendWhenUploaded: false };
    case 'fileUploaded':
      return withAttachments({ ...state, uploading: Math.max(0, state.uploading - 1) }, [
        ...state.attachments,
        action.attachment,
      ]);
    case 'fileFailed':
      return {
        ...state,
        uploading: Math.max(0, state.uploading - 1),
        uploadError: `${action.filename}: ${action.error ?? 'upload failed'}`,
      };
    case 'uploadSettled':
      return { ...state, uploadTotal: Math.max(0, state.uploadTotal - action.count) };
    case 'ocrStarted':
      return { ...state, ocrPending: state.ocrPending + action.count };
    case 'ocrAnswered': {
      const byId = new Map(action.results.map((result) => [result.id, result.extractStatus]));
      return {
        ...state,
        ocrPending: Math.max(0, state.ocrPending - action.count),
        attachments: state.attachments.map((entry) =>
          byId.has(entry.id) ? { ...entry, extractStatus: byId.get(entry.id) ?? '' } : entry
        ),
      };
    }
    case 'attachmentRemoved':
      return withAttachments(
        state,
        state.attachments.filter((entry) => entry.id !== action.id)
      );
    case 'sendQueuedBehindUploads':
      return { ...state, sendWhenUploaded: true };
    case 'sendAfterUploadTaken':
      return { ...state, sendWhenUploaded: false };
    case 'listOpened':
      return state.attachments.length > 0 ? { ...state, listOpen: true } : state;
    case 'listClosed':
      return { ...state, listOpen: false };
    case 'queueOpened':
      return { ...state, queueOpen: true };
    case 'queueClosed':
      return { ...state, queueOpen: false };
    case 'queueLengthChanged':
      // why: down to one item (or none), that item belongs inline again, not behind a dialog.
      return action.length <= 1 ? { ...state, queueOpen: false } : state;
    case 'dragEntered':
      return { ...state, dragDepth: state.dragDepth + 1 };
    case 'dragLeft':
      return { ...state, dragDepth: Math.max(0, state.dragDepth - 1) };
    case 'dragEnded':
      return { ...state, dragDepth: 0 };
    case 'promptsOpened':
      return { ...state, prompts: true };
    case 'promptsClosed':
      return { ...state, prompts: false };
    case 'questionOffered':
      // why: as a library prompt does, below what is typed, never over it.
      return { ...state, text: insertPrompt(state.text, action.text) };
    case 'promptPicked':
      return {
        ...state,
        prompts: false,
        variables: null,
        text: insertPrompt(state.text, action.body),
      };
    case 'promptNeedsAnswers':
      return {
        ...state,
        prompts: false,
        variables: { title: action.title, body: action.body, variables: action.variables },
      };
    case 'promptFilled':
      return { ...state, variables: null, text: insertPrompt(state.text, action.text) };
    case 'promptFormClosed':
      return { ...state, variables: null };
    case 'dictationStarted':
      return { ...state, dictating: true, hearing: false, dictationError: null };
    case 'speechHeard':
      return { ...state, hearing: true };
    case 'utteranceEnded':
      return { ...state, hearing: false };
    case 'spoken': {
      const spoken = action.text.trim();
      return spoken ? { ...state, text: appendSpoken(state.text, spoken) } : state;
    }
    case 'transcriptionFailed':
      return { ...state, dictationError: action.error };
    case 'dictationStopped':
      return { ...state, dictating: false, hearing: false };
    case 'dictationFailed':
      return { ...state, dictating: false, hearing: false, dictationError: action.error };
  }
}

/**
 * why: files picked through the paperclip do not ask where they go, since
 * its menu holds the switch; dropped or pasted files had no such chance. A
 * mass upload asks because it is slow, and its files reach the model as a
 * list, not inline text.
 *
 * invariant: the threshold counts files staged, uploading and chosen
 * together.
 */
export function filesChosen<F extends NamedFile>(
  state: ComposerState<F>,
  files: F[],
  context: {
    inSpace: boolean;
    remembered: DropDestination | null;
    threshold: number;
    /** invariant: chosen in the file picker (the paperclip), not dropped or pasted. */
    picked?: boolean;
  }
): ComposerAction<F> | null {
  if (files.length === 0) return null;
  if (context.inSpace && context.remembered === null && !context.picked) {
    return { type: 'destinationAsked', files };
  }
  return proceedWith(
    state,
    files,
    context.inSpace && switchDestination(context.remembered) === 'space',
    context.threshold
  );
}

export function proceedWith<F extends NamedFile>(
  state: ComposerState<F>,
  files: F[],
  keep: boolean,
  threshold: number
): ComposerAction<F> {
  // why: while a mass upload waits on the warning, more files join it: the
  // warning is about everything chosen, not only what came first.
  if (state.pendingBatch || state.attachments.length + state.uploading + files.length > threshold) {
    return { type: 'batchHeld', files, keep };
  }
  return { type: 'uploadStarted', files, keep };
}

export function dropShown(state: ComposerState): boolean {
  return state.dragDepth > 0;
}

export function placing(state: ComposerState): boolean {
  return (state.pendingDrop?.length ?? 0) > 0;
}

export function hasDraft(state: ComposerState): boolean {
  return state.text.trim().length > 0 || state.attachments.length > 0 || placing(state);
}

export type SendStep =
  { kind: 'nothing' } | { kind: 'placeThenSend' } | { kind: 'submit'; input: ComposerSubmit };

export function sendStep(state: ComposerState, disabled: boolean, blocked = false): SendStep {
  // invariant: `blocked` means the model in use is at a token limit. The
  // box still takes typing, so Enter must be refused as the button is.
  if (disabled || blocked) return { kind: 'nothing' };
  if (placing(state)) return { kind: 'placeThenSend' };
  const text = state.text.trim();
  if ((!text && state.attachments.length === 0) || state.uploading > 0) return { kind: 'nothing' };
  return { kind: 'submit', input: { text, attachments: state.attachments } };
}

export function readyToSendAfterUpload(state: ComposerState): boolean {
  return (
    state.sendWhenUploaded &&
    !placing(state) &&
    !state.pendingBatch &&
    state.uploading === 0 &&
    state.uploadTotal === 0
  );
}

/**
 * invariant: Stop takes the send slot only while a reply runs and there is
 * nothing to send. With something typed it moves one place to the left
 * (`stopBesideSend`).
 *
 * why: a thumb trained on "the button on the right sends" must never stop
 * the reply it meant to queue behind.
 */
export type SendButton =
  { kind: 'stop' } | { kind: 'queue'; disabled: boolean } | { kind: 'send'; disabled: boolean };

export function sendButton(
  state: ComposerState,
  context: { running: boolean; disabled: boolean; blocked?: boolean }
): SendButton {
  const draft = hasDraft(state);
  if (context.running && !draft) return { kind: 'stop' };
  // invariant: blocked (the model in use is at a token limit), Send and
  // Queue are off whatever is typed, until another model is picked. Stop
  // still stops.
  const busy = context.disabled || context.blocked === true || state.uploading > 0;
  if (context.running) return { kind: 'queue', disabled: busy };
  return { kind: 'send', disabled: busy || !draft };
}

/**
 * why: so the reply can still be stopped without emptying the box first.
 * The rightmost button stays the one that sends.
 */
export function stopBesideSend(state: ComposerState, context: { running: boolean }): boolean {
  return context.running && hasDraft(state);
}

export function placeholder(state: ComposerState, running: boolean): string {
  if (state.dictating) {
    return state.hearing
      ? 'Listening…'
      : 'Speak, then pause — your words land here to edit and send';
  }
  return running ? 'Replying… Enter queues the next message' : 'Message Renkei';
}

export interface StagingRow {
  shown: boolean;
  /** why: a row of chips would crowd out the text box, so one counter chip opens the full list. */
  folded: boolean;
  counter: string;
  uploading: string | null;
  ocr: string | null;
}

export function stagingRow(state: ComposerState): StagingRow {
  const count = state.attachments.length;
  return {
    shown: count > 0 || state.uploading > 0 || state.ocrPending > 0,
    folded: count >= FOLD_AT,
    counter: `${count} attachments`,
    uploading:
      state.uploading > 0
        ? `Uploading ${state.uploadTotal - state.uploading}/${state.uploadTotal}…`
        : null,
    ocr: state.ocrPending > 0 ? `Reading scans (${state.ocrPending} left)…` : null,
  };
}

export function batchWarning(
  files: NamedFile[],
  threshold: number
): { title: string; detail: string; confirm: string } {
  return {
    title: `Add ${files.length} ${files.length === 1 ? 'file' : 'files'}? Large uploads take a while.`,
    detail: `More than ${threshold} files is a mass upload. Scanned PDFs and images are read with OCR after they upload, and the assistant gets a list of the files and reads each one as it needs to, rather than seeing them all at once.`,
    confirm: `Upload ${files.length} files`,
  };
}

export function dropQuestion(files: NamedFile[]): string {
  return `Where should ${files.length === 1 ? files[0].name : `these ${files.length} files`} go?`;
}

export function otherDestination(destination: DropDestination): DropDestination {
  return destination === 'space' ? 'message' : 'space';
}

/**
 * invariant: until a destination is remembered the switch points at the
 * space's artifacts, the answer the question starts on too.
 */
export function switchDestination(remembered: DropDestination | null): DropDestination {
  return remembered ?? 'space';
}

export function dropSwitch(remembered: DropDestination | null): { on: boolean; name: string } {
  return { on: switchDestination(remembered) === 'space', name: 'Keep uploads in artifacts' };
}

export function needsOcr(stored: AttachmentView[]): string[] {
  return stored.filter((entry) => entry.extractStatus === 'needs_ocr').map((entry) => entry.id);
}

export function ocrBatches(ids: string[], size: number = OCR_BATCH): string[][] {
  const batches: string[][] = [];
  for (let start = 0; start < ids.length; start += size)
    batches.push(ids.slice(start, start + size));
  return batches;
}

export function queueRow(length: number): 'none' | 'inline' | 'summary' {
  if (length === 0) return 'none';
  return length === 1 ? 'inline' : 'summary';
}

export function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function extractStatusLabel(status: string): string | null {
  if (status === 'done') return null;
  if (status === 'needs_ocr') return 'Waiting for OCR';
  if (status === 'ocr_failed') return 'OCR failed';
  return 'No text';
}
