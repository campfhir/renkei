/**
 * The chat composer's state (composer.tsx): the text in the box, the files
 * staged for the message (uploading, uploaded, being OCR'd), the two
 * questions a choice of files can raise — where they go, in a space, and
 * whether a mass upload is wanted — the dictation microphone, and the
 * small dialogs it opens (the prompt picker, the attachment list, the
 * queue).
 *
 * The component makes the calls (uploads, OCR, deletes, transcription,
 * the browser's remembered drop choice) and dispatches what the person did
 * and what came back; what the composer decides from that — where a choice
 * of files goes, whether chips fold into a counter, what the button in the
 * send slot is and whether it is on, what Send does with files still being
 * placed, when the suggested prompts show and what a press on one does, what the box says while idle, running or dictating — is here,
 * and tested in composer.model.test.ts.
 */

import type { AttachmentView } from '@/lib/chat/views';
import type { PromptVariables } from '@/lib/chat/prompt-variables';

/** What the composer hands its caller on Send. */
export interface ComposerSubmit {
  text: string;
  attachments: AttachmentView[];
  /** Said, not typed: from a voice conversation, so the reply is written to be heard. */
  voice?: boolean;
  /** Addressed to one of the person's agents (agent-mention.model.ts). */
  agentId?: string;
}

/** One queued send, shown in order with what it will do and how to drop it. */
export interface QueuedComposerItem {
  id: number;
  label: string;
  isCompact: boolean;
}

/** From this many files on, the chips collapse into one counter chip that opens the full list. */
export const FOLD_AT = 3;
/** Files sent to the server at once in a mass upload. */
export const UPLOAD_CONCURRENCY = 4;
/** Files OCR'd per request; the server takes at most this many. */
export const OCR_BATCH = 12;

/** In a space, where a dropped file goes: kept as a space artifact, or this message only. */
export type DropDestination = 'space' | 'message';

/** The least a staged file needs for the composer to talk about it. */
export interface NamedFile {
  name: string;
}

/** How many suggested prompts show at most, wherever the composer stands. */
export const MAX_SUGGESTIONS = 3;

export interface ComposerState<F extends NamedFile = NamedFile> {
  text: string;
  /** The person is in the box, or on something else of the composer's. */
  focused: boolean;
  /** Uploaded and staged for the next Send. */
  attachments: AttachmentView[];
  /** Files sent to the server and not answered yet. */
  uploading: number;
  /** Files in the uploads under way, answered or not: the denominator of "Uploading 3/14". */
  uploadTotal: number;
  /** Files whose OCR has not come back yet. */
  ocrPending: number;
  uploadError: string | null;
  /** A mass upload waiting on the person's OK. */
  pendingBatch: F[] | null;
  /** Whether the held mass upload keeps its files as space artifacts. */
  keepChoice: boolean;
  /** In a space: files waiting for the person to say where they go. */
  pendingDrop: F[] | null;
  dropChoice: DropDestination;
  /** The destination this browser remembers for the space; the switch shows it, on until there is one. */
  remembered: DropDestination | null;
  /** Send was pressed while files were still being placed: send once they have uploaded. */
  sendWhenUploaded: boolean;
  listOpen: boolean;
  queueOpen: boolean;
  /**
   * Files being dragged over the chat window: how many of its elements the
   * drag has entered and not yet left. Moving from one message to the next
   * enters the new one before leaving the old, so the count stays above
   * zero until the drag leaves the window, is dropped or is called off.
   */
  dragDepth: number;
  prompts: boolean;
  /** A picked prompt with variables, waiting on the form that fills them. */
  variables: { title: string; body: string; variables: PromptVariables } | null;
  dictating: boolean;
  /** The microphone hears speech right now. */
  hearing: boolean;
  dictationError: string | null;
}

export function initialComposer<F extends NamedFile = NamedFile>(
  draft: string | undefined
): ComposerState<F> {
  return {
    text: draft ?? '',
    focused: false,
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
  /** An earlier prompt is being rewritten: its text fills the box. */
  | { type: 'editStarted'; text: string }
  | { type: 'editCancelled' }
  /** The keyboard came into the composer… */
  | { type: 'boxEntered' }
  /** …and left it for something outside. */
  | { type: 'boxLeft' }
  /** A suggested prompt pressed: it goes into the box, for the person to finish or send. */
  | { type: 'suggestionPicked'; text: string }
  /** The caller took what was sent: the box and its files are cleared. */
  | { type: 'submitted' }
  // Files chosen — by the picker, a drop or a paste. Which of these three
  // follows is `filesChosen`'s call.
  | { type: 'destinationAsked'; files: F[] }
  | { type: 'batchHeld'; files: F[]; keep: boolean }
  | { type: 'uploadStarted'; files: F[]; keep: boolean }
  // The space question.
  | { type: 'rememberedLoaded'; choice: DropDestination | null }
  | { type: 'dropChoiceChanged'; choice: DropDestination }
  /** The person answered (Add, or Send): in a space the answer is remembered. */
  | { type: 'dropConfirmed'; inSpace: boolean }
  | { type: 'dropCancelled' }
  /** The switch was pressed: uploads go to the other place from now on. */
  | { type: 'dropSwitched' }
  // The mass-upload question.
  | { type: 'batchConfirmed' }
  | { type: 'batchCancelled' }
  // What the uploads answered.
  | { type: 'fileUploaded'; attachment: AttachmentView }
  | { type: 'fileFailed'; filename: string; error: string | null }
  /** Every file of one upload has been answered. */
  | { type: 'uploadSettled'; count: number }
  | { type: 'ocrStarted'; count: number }
  | {
      type: 'ocrAnswered';
      /** How many files this request carried. */
      count: number;
      results: { id: string; extractStatus: string }[];
    }
  | { type: 'attachmentRemoved'; id: string }
  /** Send was pressed while the space question was open: answer it, then send. */
  | { type: 'sendQueuedBehindUploads' }
  /** The send that waited on the uploads has gone. */
  | { type: 'sendAfterUploadTaken' }
  // Dialogs and the drop zone.
  | { type: 'listOpened' }
  | { type: 'listClosed' }
  | { type: 'queueOpened' }
  | { type: 'queueClosed' }
  | { type: 'queueLengthChanged'; length: number }
  /** Files dragged onto an element of the chat window. */
  | { type: 'dragEntered' }
  /** …and off one. */
  | { type: 'dragLeft' }
  /** Dropped, or the drag was called off: nothing is over the window any more. */
  | { type: 'dragEnded' }
  | { type: 'promptsOpened' }
  | { type: 'promptsClosed' }
  | { type: 'promptPicked'; body: string }
  /** A chart or mockup in the thread offered a question: it joins the box, for the person to send. */
  | { type: 'questionOffered'; text: string }
  /** The picked prompt asks questions first: the picker closes and the form opens. */
  | { type: 'promptNeedsAnswers'; title: string; body: string; variables: PromptVariables }
  /** The form was filled in: its text goes in the box like a picked prompt. */
  | { type: 'promptFilled'; text: string }
  | { type: 'promptFormClosed' }
  // Dictation.
  | { type: 'dictationStarted' }
  | { type: 'speechHeard' }
  | { type: 'utteranceEnded' }
  | { type: 'spoken'; text: string }
  | { type: 'transcriptionFailed'; error: string }
  | { type: 'dictationStopped' }
  | { type: 'dictationFailed'; error: string }
  | { type: 'problemCleared' };

/** What the box holds after dictation hears `spoken`: appended with one space, or the words alone. */
export function appendSpoken(current: string, spoken: string): string {
  return current.trim() ? `${current.replace(/\s+$/, '')} ${spoken}` : spoken;
}

/** A prompt from the library lands on a line of its own below what is typed. */
export function insertPrompt(current: string, body: string): string {
  return current ? `${current}\n${body}` : body;
}

function withAttachments<F extends NamedFile>(
  state: ComposerState<F>,
  attachments: AttachmentView[]
): ComposerState<F> {
  // An emptied list has nothing left to show in its dialog.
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
    case 'boxEntered':
      return state.focused ? state : { ...state, focused: true };
    case 'boxLeft':
      return state.focused ? { ...state, focused: false } : state;
    case 'suggestionPicked':
      return { ...state, text: action.text };
    case 'submitted':
      return withAttachments({ ...state, text: '' }, []);
    case 'destinationAsked':
      // Each new question starts on "keep it in the space".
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
      // Down to one item (or none), that item belongs inline again, not behind a dialog.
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
      // As a library prompt does: below what is typed, never over it.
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
    case 'problemCleared':
      // The one on show goes; another behind it is said next.
      return state.dictationError
        ? { ...state, dictationError: null }
        : { ...state, uploadError: null };
  }
}

/**
 * Where a choice of files goes. In a space whose destination this
 * browser does not remember, files that were dropped or pasted ask first;
 * files picked through the paperclip do not, since its menu holds the
 * switch: they go where the switch points. Otherwise past the
 * threshold (files staged, uploading and chosen together) they are asked
 * whether a mass upload is wanted — slow, and its files reach the model as
 * a list, not inline text; otherwise the files upload at once.
 */
export function filesChosen<F extends NamedFile>(
  state: ComposerState<F>,
  files: F[],
  context: {
    inSpace: boolean;
    remembered: DropDestination | null;
    threshold: number;
    /** Chosen in the file picker (the paperclip), not dropped or pasted. */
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

/** The files the space question was answered for, and where they go: a mass upload still asks. */
export function proceedWith<F extends NamedFile>(
  state: ComposerState<F>,
  files: F[],
  keep: boolean,
  threshold: number
): ComposerAction<F> {
  // While a mass upload waits on the warning, more files join it: the
  // warning is about everything chosen, not only what came first.
  if (state.pendingBatch || state.attachments.length + state.uploading + files.length > threshold) {
    return { type: 'batchHeld', files, keep };
  }
  return { type: 'uploadStarted', files, keep };
}

/** Files are waiting for the person to say where they go. */
/** Files are held over the chat window: it shows where they will land. */
export function dropShown(state: ComposerState): boolean {
  return state.dragDepth > 0;
}

export function placing(state: ComposerState): boolean {
  return (state.pendingDrop?.length ?? 0) > 0;
}

/** Something to send — typed text, an attachment, or files being placed. */
export function hasDraft(state: ComposerState): boolean {
  return state.text.trim().length > 0 || state.attachments.length > 0 || placing(state);
}

/**
 * What Send does right now: nothing (disabled, an empty box, a file still
 * uploading); answer the open space question and send once the files
 * are up; or hand the trimmed text and the staged files to the caller —
 * who queues it while a reply runs.
 */
export type SendStep =
  { kind: 'nothing' } | { kind: 'placeThenSend' } | { kind: 'submit'; input: ComposerSubmit };

export function sendStep(state: ComposerState, disabled: boolean, blocked = false): SendStep {
  // `blocked`: nothing may be sent (the model in use is at a token limit),
  // though the box still takes typing — Enter does what the button does.
  if (disabled || blocked) return { kind: 'nothing' };
  if (placing(state)) return { kind: 'placeThenSend' };
  const text = state.text.trim();
  if ((!text && state.attachments.length === 0) || state.uploading > 0) return { kind: 'nothing' };
  return { kind: 'submit', input: { text, attachments: state.attachments } };
}

/**
 * The send that waited on the files may go: the space question answered,
 * the mass upload's own warning answered, every upload finished.
 */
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
 * The button in the send slot. Stop takes it ONLY while a reply runs and
 * there is nothing to send: the moment something is typed it is the blue
 * send button again, and pressing it queues — a thumb trained on "the
 * button on the right sends" must never stop the reply it meant to queue
 * behind. Stop does not go away then: it moves one place to the left
 * (`stopBesideSend`).
 */
export type SendButton =
  { kind: 'stop' } | { kind: 'queue'; disabled: boolean } | { kind: 'send'; disabled: boolean };

export function sendButton(
  state: ComposerState,
  context: { running: boolean; disabled: boolean; blocked?: boolean }
): SendButton {
  const draft = hasDraft(state);
  if (context.running && !draft) return { kind: 'stop' };
  // Blocked (the model in use is at a token limit): Send and Queue are off
  // whatever is typed, until another model is picked; Stop still stops.
  const busy = context.disabled || context.blocked === true || state.uploading > 0;
  if (context.running) return { kind: 'queue', disabled: busy };
  return { kind: 'send', disabled: busy || !draft };
}

/**
 * Stop, drawn to the left of the blue button: while a reply runs and
 * something is typed, so the reply can still be stopped without emptying
 * the box first. The rightmost button stays the one that sends.
 */
export function stopBesideSend(state: ComposerState, context: { running: boolean }): boolean {
  return context.running && hasDraft(state);
}

/**
 * The suggested prompts: up to three, or none. They are for an empty box
 * with nothing else going on: they go once something is typed or attached,
 * while a reply runs, while an earlier message is being rewritten, during
 * dictation and while the composer asks about files.
 *
 * In a chat they are the last thing in the thread, on the person's side
 * (`inThread`), and scroll with it, so they are there at any width. Over
 * the box (Home) they are always there on a wide window; on a phone they
 * would take room from the page for something only of use to a person
 * about to write, so there they wait until the person is in the box
 * (`focused`).
 */
export interface SuggestionRow {
  prompts: string[];
  /** 'always': on any window. 'wide': hidden on a phone until the person is in the box. */
  when: 'always' | 'wide';
}

export function suggestionRow(
  state: ComposerState,
  context: {
    suggestions: readonly string[];
    running: boolean;
    editing: boolean;
    disabled: boolean;
    /** Drawn at the foot of the thread, not over the box. */
    inThread?: boolean;
  }
): SuggestionRow | null {
  if (context.running || context.editing || context.disabled) return null;
  if (hasDraft(state) || state.uploading > 0 || state.pendingBatch || state.dictating) return null;
  const prompts: string[] = [];
  for (const entry of context.suggestions) {
    const prompt = entry.trim();
    if (prompt && !prompts.includes(prompt)) prompts.push(prompt);
    if (prompts.length === MAX_SUGGESTIONS) break;
  }
  if (prompts.length === 0) return null;
  return { prompts, when: context.inThread || state.focused ? 'always' : 'wide' };
}

/** How long a problem floats above the box: long enough to read a line or two. */
export const PROBLEM_SHOWN_MS = 6_000;

/** What went wrong last with dictation or an upload, while it is still said. */
export function problemShown(state: ComposerState): string | null {
  return state.dictationError ?? state.uploadError;
}

/** What the empty box says. */
export function placeholder(
  state: ComposerState,
  running: boolean,
  idle = 'Message Renkei'
): string {
  if (state.dictating) {
    return state.hearing
      ? 'Listening…'
      : 'Speak, then pause — your words land here to edit and send';
  }
  return running ? 'Replying… Enter queues the next message' : idle;
}

/** The staged files' row: chips or one counter chip, and what is still under way. */
export interface StagingRow {
  shown: boolean;
  /** A row of chips would crowd out the text box: one counter chip opens the full list. */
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

/** The mass-upload warning's words for the held files. */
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

/** The space question's heading: the file by name, or how many. */
export function dropQuestion(files: NamedFile[]): string {
  return `Where should ${files.length === 1 ? files[0].name : `these ${files.length} files`} go?`;
}

export function otherDestination(destination: DropDestination): DropDestination {
  return destination === 'space' ? 'message' : 'space';
}

/**
 * Where the switch points: the remembered destination, and until there is
 * one the space's artifacts, the answer the question starts on too.
 */
export function switchDestination(remembered: DropDestination | null): DropDestination {
  return remembered ?? 'space';
}

/**
 * The destination as a switch: on keeps uploads in the space's
 * artifacts, off attaches them to the message only.
 */
export function dropSwitch(remembered: DropDestination | null): { on: boolean; name: string } {
  return { on: switchDestination(remembered) === 'space', name: 'Keep uploads in artifacts' };
}

/** The uploaded files still waiting on OCR, by id. */
export function needsOcr(stored: AttachmentView[]): string[] {
  return stored.filter((entry) => entry.extractStatus === 'needs_ocr').map((entry) => entry.id);
}

/** OCR requests for `ids`, at most OCR_BATCH files each, in order. */
export function ocrBatches(ids: string[], size: number = OCR_BATCH): string[][] {
  const batches: string[][] = [];
  for (let start = 0; start < ids.length; start += size)
    batches.push(ids.slice(start, start + size));
  return batches;
}

/** How the queue shows across the top of the box: one item inline, more as a summary that opens the list. */
export function queueRow(length: number): 'none' | 'inline' | 'summary' {
  if (length === 0) return 'none';
  return length === 1 ? 'inline' : 'summary';
}

/** A file's size the way a chip shows it. */
export function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** What the attachment list says about a file's text, or null when it was read. */
export function extractStatusLabel(status: string): string | null {
  if (status === 'done') return null;
  if (status === 'needs_ocr') return 'Waiting for OCR';
  if (status === 'ocr_failed') return 'OCR failed';
  return 'No text';
}
