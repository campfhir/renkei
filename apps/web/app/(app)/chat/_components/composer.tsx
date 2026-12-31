'use client';

/**
 * Where the person writes: an auto-growing textarea (Enter sends,
 * Shift+Enter breaks a line; on a touch screen the button sends), files
 * dropped or picked are uploaded at once and shown as chips until Send
 * attaches them to the message, and the model/thinking control sits in
 * the same row. A prompt-library picker opens from the sparkle button or
 * by typing "/" into an empty box.
 *
 * What it decides — where chosen files go, chips or one counter, what the
 * send slot holds, what Send does with files still being placed — is
 * composer.model.ts, tested in composer.model.test.ts; this component makes
 * the calls and draws.
 */

import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon, ICONS } from '@/components/icons';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import Modal from '@/components/modal';
import { chatClient } from '@/lib/chat/client';
import type { AttachmentView } from '@/lib/chat/views';
import { UtteranceRecorder } from '@/lib/voice/recorder';
import { LevelEmitter } from '@/lib/voice/levels';
import { voiceClient } from '@/lib/voice/client';
import AttachmentListModal from './attachment-list-modal';
import AttachmentChip from './attachment-chip';
import { ICON_BUTTON, QUIET_BUTTON } from './composer-row';
import ComposerAttachMenu from './composer-attach-menu';
import ComposerToolsButton, { type ComposerTools } from './composer-tools-button';
import ComposerToolsMenu from './composer-tools-menu';
import { foldsTools } from './composer-tools-menu.model';
import PromptPicker from './prompt-picker';
import PromptFormDialog from './prompt-form-dialog';
import { parsePromptVariables } from '@/lib/chat/prompt-variables';
import { usePathCompletions, type PathCompletionScope } from './path-autocomplete';
import { useAgentMention, type AddressRequest } from './agent-mention';
import type { AskableAgent } from '@/lib/chat/agent-ask-view';
import { addressedText } from './agent-mention.model';
import { VoiceWaveIcon, type WaveAccent } from './voice-wave';
import { useDraftSync } from './use-draft-sync';
import {
  UPLOAD_CONCURRENCY,
  batchWarning,
  composerReducer,
  dropQuestion,
  dropShown,
  filesChosen,
  initialComposer,
  needsOcr,
  ocrBatches,
  placeholder,
  proceedWith,
  queueRow,
  readyToSendAfterUpload,
  dropSwitch,
  otherDestination,
  switchDestination,
  sendButton,
  sendStep,
  stagingRow,
  suggestionRow,
  type ComposerAction,
  type ComposerSubmit,
  type DropDestination,
  type QueuedComposerItem,
  problemShown,
  PROBLEM_SHOWN_MS,
  stopBesideSend,
} from './composer.model';
import { badgeClass, buttonClass, chipClass, iconButtonClass } from '@renkei/ui';

/**
 * Dictation, when the org has a voice service: a microphone beside the
 * box that turns what the person says into text IN the box — to read
 * over, fix and send like anything typed. The lighter way to talk to the
 * chat; the immersive conversation is a click away for anyone who wants
 * the big buttons and the voice read back.
 */
export interface DictationSetup {
  /** The language to recognise — or, when detecting, the one to fall back to. */
  locale: string;
  /** Hear which language each utterance is in, rather than assume `locale`. */
  detectLanguage: boolean;
  /** The microphone is about to open: whatever is being read aloud here stops for it. */
  onStart?: () => void;
  /** The language an utterance was heard in, so a reply read aloud is spoken in it. */
  onHeard: (locale: string) => void;
  /** The person's own wave colour — the bars while they dictate. */
  accent: WaveAccent;
  /** This device's echo-cancellation choice (lib/voice/device-settings.ts). */
  echoCancellation: boolean;
  /** This device's chosen microphone, or null for the default. */
  microphone: string | null;
}

export type { ComposerSubmit, QueuedComposerItem };

const MAX_ROWS = 5;
/** No suggestions: one list, so a composer given none does not see a new one each render. */
const NO_SUGGESTIONS: readonly string[] = [];

/** What waits behind the running reply, as a strip across the top of the box. */
const QUEUE_STRIP =
  'flex items-center gap-2 rounded-t-[11px] border-b border-gray-200 bg-gray-50 px-3 py-1.5 text-xs text-gray-600 dark:border-gray-800 dark:bg-gray-950/40 dark:text-gray-400';

const DROP_CHOICE_KEY = (spaceId: string) => `renkei.artifact-drop.${spaceId}`;

/** The destination this browser remembers for the space, or null when it was never chosen. */
function rememberedDropChoice(spaceId: string): DropDestination | null {
  try {
    const stored = window.localStorage.getItem(DROP_CHOICE_KEY(spaceId));
    return stored === 'space' || stored === 'message' ? stored : null;
  } catch {
    return null;
  }
}

function rememberDropChoice(spaceId: string, choice: DropDestination): void {
  try {
    window.localStorage.setItem(DROP_CHOICE_KEY(spaceId), choice);
  } catch {
    // Private windows and blocked storage: the question is simply asked again.
  }
}

export default function Composer({
  chatId,
  startChat,
  disabled,
  sendBlocked = null,
  running,
  queue,
  onRemoveQueued,
  onClearQueue,
  uploads,
  massUploadThreshold,
  onSubmit,
  onCompact,
  onStop,
  tools = null,
  modelControl,
  modeControl,
  voiceControl,
  voicePanel,
  onVoiceOpen,
  dictation,
  editing,
  offered = null,
  filled = null,
  suggestions = NO_SUGGESTIONS,
  suggestionsIn,
  onSuggestion,
  onText,
  idlePlaceholder,
  onCancelEdit,
  space = null,
  frame = 'bar',
  draft,
  pathCompletions = null,
  dropZone,
  agents = null,
}: {
  /** The chat it writes in, or null where Send starts one (Home): `startChat` then makes it. */
  chatId: string | null;
  /**
   * With no chat yet, makes the one the message will go to, for the first
   * file to be kept in; asked again, it answers the same chat. Null when it
   * could not be made.
   */
  startChat?: () => Promise<string | null>;
  disabled: boolean;
  /**
   * Why nothing can be sent although the box still takes typing: the model
   * in use is at a token limit. Send and Queue are off and carry this as
   * their tooltip; picking another model clears it.
   */
  sendBlocked?: string | null;
  running: boolean;
  /** Sends waiting for the current turn to finish, oldest first — auto-sent one at a time, no click needed. */
  queue: QueuedComposerItem[];
  onRemoveQueued: (id: number) => void;
  onClearQueue: () => void;
  /** Files can be attached at all — false when the org has no storage. */
  uploads: boolean;
  /** More files than this in a chat is a mass upload: confirm first, OCR scans afterwards. */
  massUploadThreshold: number;
  /** While running, this queues instead of sending — the caller decides which. */
  onSubmit: (input: ComposerSubmit) => Promise<boolean>;
  /** Forces a compaction pass — /compact, or picked from the prompt picker. Null offers none. */
  onCompact: (() => Promise<boolean>) | null;
  onStop: () => Promise<void>;
  /** The chat's Tools dialog, for whoever may choose its tools; no button without it. */
  tools?: ComposerTools | null;
  modelControl: ReactNode;
  /**
   * The chat's mode switch as its own chip: Auto in a code space
   * (auto-mode-toggle.tsx), Temporary on a chat not yet begun. A narrow
   * composer hides it, so the model picker in `modelControl` is given the
   * same switch as its `mode`.
   */
  modeControl?: ReactNode;
  /** The speaker menu, when the org has a voice service; nothing otherwise. */
  voiceControl?: ReactNode;
  /**
   * The same speaker menu as the tools menu's second level (composer-tools-menu.tsx),
   * which stands in for the attach, prompt and speaker buttons in a narrow composer.
   */
  voicePanel?: (level: { onBack: () => void; onClose: () => void }) => ReactNode;
  onVoiceOpen?: () => void;
  /** The microphone beside the box, when the org has a voice service. */
  dictation?: DictationSetup | null;
  /** An earlier prompt being rewritten: its text fills the box, Send resends it. */
  editing: { text: string } | null;
  onCancelEdit: () => void;
  /**
   * A question a chart or mockup in the thread offered, to put in the box
   * for the person to send. A new object each time, so the same question
   * offered twice arrives twice.
   */
  offered?: { text: string } | null;
  /**
   * Words that take the place of what is in the box, for the person to
   * finish: the caret goes after them. A new object each time.
   */
  filled?: { text: string } | null;
  /**
   * Suggested prompts, up to three: what the person might ask next (in a
   * chat, from the conversation so far; on Home, from the briefing). A
   * press puts one in the box. When they show is the model's
   * (`suggestionRow`).
   */
  suggestions?: readonly string[];
  /**
   * Where the suggestions are drawn when not over the box: the foot of the
   * chat's thread (message-list.tsx's `footRef`), where they sit on the
   * person's side. Null while the thread is not drawn: then there are none.
   */
  suggestionsIn?: HTMLElement | null;
  /** Told which suggestion was pressed, after it went into the box. */
  onSuggestion?: (text: string) => void;
  /** Told what the box holds each time it changes. */
  onText?: (text: string) => void;
  /** What the empty box says while nothing is going on. */
  idlePlaceholder?: string;
  /**
   * The space the chat is in, when it is in one: a dropped file may then
   * be kept as a space artifact (every chat in the space reads it) or
   * attached to this message only. The choice is remembered per space.
   */
  space?: { id: string; name: string } | null;
  /**
   * What the box stands in: a bar across the foot of a chat; nothing
   * (`bare`), inside a dialog which has its own edges; or a raised card on
   * the page (`card`).
   */
  frame?: 'bar' | 'bare' | 'card';
  /**
   * The chat's saved unsent text (drafts.ts): given, the box starts with it
   * and keeps it saved as the person types; left out, the box is not
   * persisted at all (a throwaway composer in a dialog).
   */
  draft?: string;
  /**
   * In a code space's chat: `#` completes a path in the repository
   * (path-autocomplete.tsx). Nothing elsewhere.
   */
  pathCompletions?: PathCompletionScope | null;
  /**
   * The window files can be dropped anywhere on to attach them — the whole
   * chat column: the replies, the prompts, whatever sits above the box. It
   * is drawn over while files are held above it, so it should be
   * positioned (`relative`). Left out, only the box itself takes a drop.
   */
  dropZone?: RefObject<HTMLElement | null>;
  /**
   * Agents in chat (agent-mention.tsx): `@` or "Ask an agent" addresses
   * the next message to one of the person's agents. Null where agents are
   * not offered: a chat the viewer only reads.
   */
  agents?: {
    spaceId: string | null;
    /** The bot this chat is a conversation with, if it is one (chat-members.model.ts). */
    conversationWith?: AskableAgent | null;
    addressRequest: AddressRequest | null;
    /** Address the message to this agent once the list shows the person may ask it. */
    preferAgentId?: string | null;
  } | null;
}) {
  const bare = frame === 'bare';
  const [state, dispatch] = useReducer(composerReducer<File>, draft, initialComposer<File>);
  const {
    text,
    attachments,
    pendingBatch,
    pendingDrop,
    dropChoice,
    remembered,
    listOpen,
    queueOpen,
    prompts,
    variables,
    dictating,
    hearing,
  } = state;
  const setText = useCallback((next: string) => dispatch({ type: 'typed', text: next }), []);
  useEffect(() => {
    dispatch({
      type: 'rememberedLoaded',
      choice: space ? rememberedDropChoice(space.id) : null,
    });
  }, [space]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const completions = usePathCompletions({ scope: pathCompletions, textareaRef, text, setText });
  const mention = useAgentMention({
    enabled: agents !== null,
    spaceId: agents?.spaceId ?? null,
    chatId,
    conversationWith: agents?.conversationWith ?? null,
    textareaRef,
    text,
    setText,
    addressRequest: agents?.addressRequest ?? null,
    preferAgentId: agents?.preferAgentId ?? null,
  });
  const addressee = mention.state.addressee;
  // An earlier prompt being rewritten fills the box but is not a draft of the next one.
  useDraftSync(chatId ?? '', text, chatId !== null && draft !== undefined && !editing, draft ?? '');
  const composerAnchor = useCoachAnchor('chat-composer');
  const sendAnchor = useCoachAnchor('chat-send');
  const attachAnchor = useCoachAnchor('chat-attach');
  const promptAnchor = useCoachAnchor('chat-prompt');
  const voiceAnchor = useCoachAnchor('chat-voice');
  // The row runs out of room in a narrow column — a phone, or a chat beside
  // the code pane — so attaching, prompts and the speaker fold into one "+"
  // menu below 30rem of the composer's own width (a container query, not
  // the window's).
  const foldTools = foldsTools({
    canAttach: uploads,
    hasTools: Boolean(tools),
    hasVoice: Boolean(voicePanel),
  });

  // Dictation: one recorder while the microphone is on; each utterance
  // is transcribed and appended to whatever is in the box.
  const recorder = useRef<UtteranceRecorder | null>(null);
  // The microphone's loudness goes to the bars by subscription, never
  // through state: a render per reading would redraw the whole composer.
  const micLevels = useRef(new LevelEmitter());
  const stopDictation = useCallback(() => {
    recorder.current?.stop();
    recorder.current = null;
    dispatch({ type: 'dictationStopped' });
    micLevels.current.emit(0);
  }, []);
  const startDictation = useCallback(async () => {
    if (!dictation || recorder.current) return;
    const { locale, detectLanguage, onHeard, echoCancellation, microphone } = dictation;
    dictation.onStart?.();
    const instance = new UtteranceRecorder({
      echoCancellation,
      deviceId: microphone,
      onSpeechStart: () => dispatch({ type: 'speechHeard' }),
      onUtterance: (wav) => {
        void (async () => {
          dispatch({ type: 'utteranceEnded' });
          const result = await voiceClient.transcribe(wav, { locale, detectLanguage });
          if (result.error) {
            dispatch({ type: 'transcriptionFailed', error: result.error });
            return;
          }
          const spoken = result.data?.text.trim() ?? '';
          if (!spoken) return;
          if (result.data?.locale) onHeard(result.data.locale);
          dispatch({ type: 'spoken', text: spoken });
          textareaRef.current?.focus();
        })();
      },
      onLevel: (next) => micLevels.current.emit(next),
      onError: (message) => {
        recorder.current?.stop();
        recorder.current = null;
        dispatch({ type: 'dictationFailed', error: message });
        micLevels.current.emit(0);
      },
    });
    recorder.current = instance;
    dispatch({ type: 'dictationStarted' });
    const ok = await instance.start();
    if (!ok) stopDictation();
  }, [dictation, stopDictation]);
  useEffect(() => () => recorder.current?.stop(), []);

  // An offered question joins the box, which takes the keyboard so Enter sends it.
  useEffect(() => {
    if (!offered) return;
    dispatch({ type: 'questionOffered', text: offered.text });
    textareaRef.current?.focus();
  }, [offered]);

  // Words put in the box take the keyboard, with the caret after them once they are in.
  const placed = useRef<{ text: string } | null>(null);
  useEffect(() => {
    if (!filled) return;
    dispatch({ type: 'typed', text: filled.text });
    textareaRef.current?.focus();
  }, [filled]);
  // A suggestion pressed is put in the box the same way.
  const [picked, setPicked] = useState<{ text: string } | null>(null);
  const pickSuggestion = (prompt: string) => {
    dispatch({ type: 'suggestionPicked', text: prompt });
    setPicked({ text: prompt });
    textareaRef.current?.focus();
    onSuggestion?.(prompt);
  };
  useEffect(() => {
    for (const put of [filled, picked]) {
      if (!put || placed.current === put || text !== put.text) continue;
      placed.current = put;
      textareaRef.current?.setSelectionRange(text.length, text.length);
    }
  }, [filled, picked, text]);
  const suggested = suggestionRow(state, {
    suggestions,
    running,
    editing: editing !== null,
    disabled,
    inThread: suggestionsIn !== undefined,
  });
  useEffect(() => onText?.(text), [onText, text]);

  // Editing starts with the old text in the box and the cursor at its end.
  useEffect(() => {
    if (!editing) return;
    dispatch({ type: 'editStarted', text: editing.text });
    const element = textareaRef.current;
    if (element) {
      element.focus();
      element.setSelectionRange(editing.text.length, editing.text.length);
    }
  }, [editing]);
  useEffect(() => {
    dispatch({ type: 'queueLengthChanged', length: queue.length });
  }, [queue.length]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // One line when empty (a wrapping placeholder must not size the box), then
  // grows with the text up to MAX_ROWS lines and scrolls past that.
  const grow = useCallback(() => {
    const element = textareaRef.current;
    if (!element) return;
    const style = getComputedStyle(element);
    const line = Number.parseFloat(style.lineHeight) || 20;
    const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
    const oneLine = line + padding;
    const maxHeight = line * MAX_ROWS + padding;
    element.style.height = 'auto';
    const wanted = element.value ? element.scrollHeight : oneLine;
    element.style.height = `${Math.min(Math.max(wanted, oneLine), maxHeight)}px`;
    element.style.overflowY = wanted > maxHeight ? 'auto' : 'hidden';
  }, []);
  useEffect(grow, [text, grow]);

  /** Files are OCR'd in the background; the send button waits on `uploading` only. */
  const runOcr = useCallback(async (inChat: string, ids: string[]) => {
    dispatch({ type: 'ocrStarted', count: ids.length });
    for (const batch of ocrBatches(ids)) {
      const results = await chatClient.ocrAttachments(inChat, batch);
      dispatch({ type: 'ocrAnswered', count: batch.length, results });
    }
  }, []);

  /** Upload files the model has already counted in (`uploadStarted` or `batchConfirmed`). */
  const runUpload = useCallback(
    async (list: File[], keep: boolean) => {
      const inChat = chatId ?? (await startChat?.()) ?? null;
      if (inChat === null) {
        for (const file of list) {
          dispatch({
            type: 'fileFailed',
            filename: file.name,
            error: 'there was no chat to put it in. Try again.',
          });
        }
        dispatch({ type: 'uploadSettled', count: list.length });
        return;
      }
      const stored: AttachmentView[] = [];
      let next = 0;
      const lane = async () => {
        while (next < list.length) {
          const file = list[next++];
          // Kept: an artifact of the person's, attached to the space as well
          // as sent with this message (artifact-routes.ts).
          const result =
            keep && space
              ? await chatClient.uploadArtifact(
                  { chatId: inChat, keep: true, spaceId: space.id },
                  file
                )
              : await chatClient.uploadAttachment({ chatId: inChat }, file);
          const attachment = result.data;
          if (result.error || !attachment) {
            dispatch({ type: 'fileFailed', filename: file.name, error: result.error ?? null });
            continue;
          }
          stored.push(attachment);
          dispatch({ type: 'fileUploaded', attachment });
        }
      };
      await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, list.length) }, lane));
      dispatch({ type: 'uploadSettled', count: list.length });
      const ids = needsOcr(stored);
      if (ids.length > 0) void runOcr(inChat, ids);
    },
    [chatId, startChat, space, runOcr]
  );

  /** Dispatch where the files go, and start them uploading when that is at once. */
  const place = useCallback(
    (action: ComposerAction<File> | null) => {
      if (!action) return;
      dispatch(action);
      if (action.type === 'uploadStarted') void runUpload(action.files, action.keep);
    },
    [runUpload]
  );

  const upload = useCallback(
    (files: FileList | File[], via: 'picker' | 'drop' = 'drop') => {
      // In a space, where a file goes is the person's call, remembered
      // per space in this browser. The paperclip's menu holds the switch,
      // so a file picked there goes where it points and that is remembered;
      // a dropped or pasted file had no such chance, and asks the first time.
      const stored = space ? rememberedDropChoice(space.id) : null;
      const picked = via === 'picker';
      if (space && picked && files.length > 0 && stored === null) {
        const choice = switchDestination(stored);
        rememberDropChoice(space.id, choice);
        dispatch({ type: 'rememberedLoaded', choice });
      }
      place(
        filesChosen(state, [...files], {
          inSpace: Boolean(space),
          remembered: stored,
          threshold: massUploadThreshold,
          picked,
        })
      );
    },
    [state, space, massUploadThreshold, place]
  );

  const confirmDrop = useCallback(() => {
    const list = pendingDrop;
    if (!list) return;
    if (space) rememberDropChoice(space.id, dropChoice);
    dispatch({ type: 'dropConfirmed', inSpace: Boolean(space) });
    place(proceedWith(state, list, dropChoice === 'space', massUploadThreshold));
  }, [pendingDrop, space, dropChoice, state, massUploadThreshold, place]);

  const switchDrop = useCallback(() => {
    if (!space) return;
    rememberDropChoice(space.id, otherDestination(switchDestination(remembered)));
    dispatch({ type: 'dropSwitched' });
  }, [space, remembered]);
  const dropControl = space ? dropSwitch(remembered) : null;
  const dropMenu = dropControl
    ? { name: dropControl.name, on: dropControl.on, onSwitch: switchDrop }
    : null;

  const confirmBatch = useCallback(() => {
    const list = pendingBatch;
    if (!list) return;
    const keep = state.keepChoice;
    dispatch({ type: 'batchConfirmed' });
    void runUpload(list, keep);
  }, [pendingBatch, state.keepChoice, runUpload]);

  const staging = stagingRow(state);

  const remove = useCallback(async (attachment: AttachmentView) => {
    dispatch({ type: 'attachmentRemoved', id: attachment.id });
    await chatClient.deleteAttachment(attachment.id);
  }, []);

  const send = useCallback(async () => {
    const step = sendStep(state, disabled, sendBlocked !== null);
    // Files still waiting for the person to say where they go: Send is
    // the answer — the choice as it stands is taken, the files upload,
    // and the message goes out once they are up.
    if (step.kind === 'placeThenSend') {
      dispatch({ type: 'sendQueuedBehindUploads' });
      confirmDrop();
      return;
    }
    // Sending while running is not blocked here — the caller (onSubmit)
    // queues it and returns true.
    if (step.kind !== 'submit') return;
    // Addressed to an agent: its name leads the message, and the chat is
    // told whom it is for (agent-mention.model.ts).
    const ok = await onSubmit(
      addressee
        ? { ...step.input, text: addressedText(step.input.text, addressee), agentId: addressee.id }
        : step.input
    );
    if (ok) {
      dispatch({ type: 'submitted' });
      mention.sent();
    }
  }, [state, disabled, sendBlocked, onSubmit, confirmDrop, addressee, mention]);

  const sendAfterUpload = readyToSendAfterUpload(state);
  useEffect(() => {
    // The send waits for the files: the chooser's answer taken, a mass
    // upload's own warning answered, every upload finished. Cancelling the
    // warning drops the pending send and leaves the message in the box.
    if (!sendAfterUpload) return;
    dispatch({ type: 'sendAfterUploadTaken' });
    void send();
  }, [sendAfterUpload, send]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // The path list has first claim on arrows, Enter, Tab and Escape while it shows.
    if (completions.onKeyDown(event)) return;
    if (mention.onKeyDown(event)) return;
    if (event.key === '/' && text === '') {
      event.preventDefault();
      dispatch({ type: 'promptsOpened' });
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      // Touch keyboards have no Shift+Enter; there, Enter breaks a line
      // and the button sends.
      if (window.matchMedia('(pointer: coarse)').matches) return;
      event.preventDefault();
      void send();
    }
  };

  // Files dropped anywhere in the drop zone (or, without one, on the box)
  // are attached. The listeners sit on the document, so they run after
  // React's own: a drop target inside the zone that takes the files itself
  // (it prevents the default, or stops the event) keeps them.
  const boxRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = composerAnchor.ref;
  const boxAndAnchorRef = useCallback(
    (element: HTMLDivElement | null) => {
      boxRef.current = element;
      return anchorRef(element);
    },
    [anchorRef]
  );
  const uploadRef = useRef(upload);
  useEffect(() => {
    uploadRef.current = upload;
  }, [upload]);
  useEffect(() => {
    if (!uploads) return;
    const zone = () => dropZone?.current ?? boxRef.current;
    const over = (event: DragEvent) => {
      const element = zone();
      return (
        element !== null &&
        event.target instanceof Node &&
        element.contains(event.target) &&
        Boolean(event.dataTransfer?.types.includes('Files'))
      );
    };
    const onEnter = (event: DragEvent) => {
      if (over(event)) dispatch({ type: 'dragEntered' });
    };
    const onLeave = (event: DragEvent) => {
      if (over(event)) dispatch({ type: 'dragLeft' });
    };
    const onOver = (event: DragEvent) => {
      if (event.defaultPrevented || !over(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (event: DragEvent) => {
      dispatch({ type: 'dragEnded' });
      if (event.defaultPrevented || !over(event)) return;
      event.preventDefault();
      const dropped = event.dataTransfer?.files;
      if (dropped && dropped.length > 0) uploadRef.current(dropped);
    };
    const onEnd = () => dispatch({ type: 'dragEnded' });
    document.addEventListener('dragenter', onEnter);
    document.addEventListener('dragleave', onLeave);
    document.addEventListener('dragover', onOver);
    document.addEventListener('drop', onDrop);
    document.addEventListener('dragend', onEnd);
    return () => {
      document.removeEventListener('dragenter', onEnter);
      document.removeEventListener('dragleave', onLeave);
      document.removeEventListener('dragover', onOver);
      document.removeEventListener('drop', onDrop);
      document.removeEventListener('dragend', onEnd);
      dispatch({ type: 'dragEnded' });
    };
  }, [uploads, dropZone]);
  // A problem goes by itself after a few seconds, or as it is closed.
  const problem = problemShown(state);
  useEffect(() => {
    if (!problem) return;
    const timer = setTimeout(() => dispatch({ type: 'problemCleared' }), PROBLEM_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [problem]);
  const dragging = dropShown(state);
  const zoneElement = dragging ? (dropZone?.current ?? null) : null;

  const slot = sendButton(state, { running, disabled, blocked: sendBlocked !== null });

  return (
    <div
      className={`@container relative shrink-0 ${
        frame !== 'bar'
          ? ''
          : 'border-t border-gray-200 bg-gray-50 px-4 py-3 dark:border-gray-800 dark:bg-gray-900/60'
      }`}
      onFocus={() => dispatch({ type: 'boxEntered' })}
      onBlur={(event) => {
        // Moving between the box, a suggestion and Send is not leaving.
        if (!event.currentTarget.contains(event.relatedTarget)) dispatch({ type: 'boxLeft' });
      }}
    >
      {suggested && suggestionsIn === undefined ? (
        <div
          className={`mb-2 flex-wrap gap-2 ${suggested.when === 'always' ? 'flex' : 'hidden sm:flex'}`}
          aria-label="Suggestions"
        >
          {suggested.prompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              // The press keeps the box's focus, so a phone's keyboard stays up.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pickSuggestion(prompt)}
              className={`${chipClass()} max-w-full`}
            >
              <span className="block truncate">{prompt}</span>
            </button>
          ))}
        </div>
      ) : null}
      {suggested && suggestionsIn
        ? // In a chat they end the thread, on the side the person's own messages
          // are on, each whole: the thread scrolls, so there is room for the words.
          createPortal(
            <div className="flex flex-col items-end gap-1.5" aria-label="Suggestions">
              {suggested.prompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pickSuggestion(prompt)}
                  className={`${chipClass()} max-w-[85%] rounded-2xl! text-left`}
                >
                  {prompt}
                </button>
              ))}
            </div>,
            suggestionsIn
          )
        : null}
      {editing ? (
        <div className="mb-2 flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <Icon path={ICONS.pencil} className="h-3.5 w-3.5 shrink-0" />
          <span className="flex-1">
            Editing an earlier message. Sending it replaces every reply after it.
          </span>
          <button
            type="button"
            onClick={() => {
              dispatch({ type: 'editCancelled' });
              onCancelEdit();
            }}
            className="rounded-sm px-1.5 py-0.5 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/40"
          >
            Cancel
          </button>
        </div>
      ) : null}
      {queueOpen ? (
        <Modal title={`Queued (${queue.length})`} onClose={() => dispatch({ type: 'queueClosed' })}>
          <p className="mb-2 text-xs text-gray-500">
            Sent one at a time, automatically, once the current reply finishes — nothing here needs
            a click to go out.
          </p>
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {queue.map((item, index) => (
              <li
                key={item.id}
                className="flex items-start gap-2 rounded-md px-2 py-1.5 text-sm text-gray-700 dark:text-gray-300"
              >
                <span className="w-5 shrink-0 pt-0.5 text-right text-xs text-gray-400">
                  {index + 1}.
                </span>
                <Icon
                  path={item.isCompact ? ICONS.package : ICONS.chat}
                  className="mt-0.5 h-4 w-4 shrink-0 text-gray-400"
                />
                {/* Wraps rather than truncating — this is the one place meant
                    for reading a queued item in full — but each item's own
                    height is capped and scrolls on its own, so one very long
                    message can't push the rest of the list (or the modal)
                    out; the list below has its own cap for many items. */}
                <div className="max-h-24 min-w-0 flex-1 overflow-y-auto py-0.5 break-words whitespace-pre-wrap">
                  {item.label}
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveQueued(item.id)}
                  aria-label={`Remove "${item.label}" from the queue`}
                  className={`${iconButtonClass('sm')} shrink-0`}
                >
                  <Icon path={ICONS.close} className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={onClearQueue}
              className="rounded-md px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
            >
              Clear all
            </button>
          </div>
        </Modal>
      ) : null}
      {zoneElement
        ? createPortal(
            <div
              data-testid="chat-drop-overlay"
              aria-hidden
              className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center border-2 border-dashed border-blue-500 bg-blue-50/80 dark:bg-blue-950/60"
            >
              <span className="flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-medium text-blue-800 shadow dark:bg-gray-900 dark:text-blue-200">
                <Icon path={ICONS.paperclip} className="h-4 w-4" />
                Drop files to attach them
              </span>
            </div>,
            zoneElement
          )
        : null}
      {/* Floats over what is above the box, so a problem never moves the box or grows the bar. */}
      {problem ? (
        <div className="relative">
          <span
            role="alert"
            className={`absolute bottom-full left-0 z-20 mb-2 flex max-w-full items-center gap-1 rounded-md border border-red-200 bg-white py-0.5 pr-0.5 pl-2.5 text-xs text-red-600 shadow-lg dark:border-red-900 dark:bg-gray-950 dark:text-red-400 ${bare ? 'mx-3' : ''}`}
          >
            <span className="min-w-0 break-words">{problem}</span>
            <button
              type="button"
              onClick={() => dispatch({ type: 'problemCleared' })}
              aria-label="Dismiss"
              className="shrink-0 rounded-md p-1 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <Icon path={ICONS.close} className="h-3.5 w-3.5" />
            </button>
          </span>
        </div>
      ) : null}
      <div
        {...composerAnchor}
        ref={boxAndAnchorRef}
        data-composer-box=""
        className={`transition ${
          bare
            ? `border-t py-2 ${
                dragging
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30'
                  : 'border-gray-200 dark:border-gray-800'
              }`
            : `border bg-white ${
                frame === 'card'
                  ? 'rounded-2xl px-1 pt-1 shadow-lg focus-within:border-blue-500 dark:bg-gray-950'
                  : 'rounded-xl dark:bg-gray-900'
              } ${
                dragging
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30'
                  : 'border-gray-300 dark:border-gray-700'
              }`
        }`}
      >
        {queueRow(queue.length) === 'inline' ? (
          <div className={QUEUE_STRIP}>
            <Icon path={ICONS.clock} className="h-3.5 w-3.5 shrink-0" />
            <Icon
              path={queue[0].isCompact ? ICONS.package : ICONS.chat}
              className="h-3.5 w-3.5 shrink-0 text-gray-400"
            />
            <span className="flex-1 truncate">{queue[0].label}</span>
            <span className="shrink-0 text-gray-400">queued</span>
            <button
              type="button"
              onClick={() => onRemoveQueued(queue[0].id)}
              aria-label={`Remove "${queue[0].label}" from the queue`}
              className={iconButtonClass('sm')}
            >
              <Icon path={ICONS.close} className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : queueRow(queue.length) === 'summary' ? (
          <button
            type="button"
            onClick={() => dispatch({ type: 'queueOpened' })}
            className={`${QUEUE_STRIP} w-full text-left hover:bg-gray-100 dark:hover:bg-gray-800`}
          >
            <Icon path={ICONS.clock} className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1">
              {queue.length} queued
              <span className="@max-[30rem]:hidden">
                {' '}
                — sent one at a time, automatically, once this finishes.
              </span>
              <span className="@min-[30rem]:hidden"> — sent after this reply.</span>
            </span>
            <span className="shrink-0 font-medium text-blue-600 dark:text-blue-400">View</span>
          </button>
        ) : null}
        {pendingDrop && space ? (
          <div
            role="group"
            aria-label="Where should the files go?"
            className="m-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200"
          >
            <p className="mb-1.5 font-medium">{dropQuestion(pendingDrop)}</p>
            <label className="flex cursor-pointer items-start gap-2 py-0.5">
              <input
                type="radio"
                name="drop-destination"
                checked={dropChoice === 'space'}
                onChange={() => dispatch({ type: 'dropChoiceChanged', choice: 'space' })}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">Artifacts, attached to {space.name}</span>
                <span className="block text-blue-800/80 dark:text-blue-300/80">
                  Kept for every chat in this space and reusable elsewhere. Sent with this message
                  too.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2 py-0.5">
              <input
                type="radio"
                name="drop-destination"
                checked={dropChoice === 'message'}
                onChange={() => dispatch({ type: 'dropChoiceChanged', choice: 'message' })}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">This message only</span>
                <span className="block text-blue-800/80 dark:text-blue-300/80">
                  Readable in this chat; not part of the space.
                </span>
              </span>
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <button type="button" onClick={confirmDrop} className={buttonClass('primary', 'sm')}>
                Add
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: 'dropCancelled' })}
                className="rounded-sm px-2 py-1 font-medium hover:bg-blue-100 dark:hover:bg-blue-900/40"
              >
                Cancel
              </button>
              <span className="text-blue-800/80 dark:text-blue-300/80">
                Remembered for {space.name}. Sending the message adds them too.
              </span>
            </div>
          </div>
        ) : null}
        {pendingBatch ? (
          <div
            role="alertdialog"
            aria-label="Large upload"
            className="m-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <p className="font-medium">{batchWarning(pendingBatch, massUploadThreshold).title}</p>
            <p className="mt-1">{batchWarning(pendingBatch, massUploadThreshold).detail}</p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={confirmBatch}
                className="rounded-md bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700"
              >
                {batchWarning(pendingBatch, massUploadThreshold).confirm}
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: 'batchCancelled' })}
                className="rounded-md px-2.5 py-1 hover:bg-amber-100 dark:hover:bg-amber-900/40"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
        {staging.shown ? (
          <div className="flex flex-wrap gap-1.5 px-3 pt-2">
            {staging.folded ? (
              <button
                type="button"
                onClick={() => dispatch({ type: 'listOpened' })}
                aria-label={`Show all ${attachments.length} attached files`}
                className={`${chipClass()} inline-flex items-center gap-1`}
              >
                <Icon path={ICONS.paperclip} className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                {staging.counter}
              </button>
            ) : (
              attachments.map((attachment) => (
                <AttachmentChip
                  key={attachment.id}
                  attachment={attachment}
                  onRemove={() => void remove(attachment)}
                />
              ))
            )}
            {staging.uploading ? <span className={badgeClass()}>{staging.uploading}</span> : null}
            {staging.ocr ? <span className={badgeClass()}>{staging.ocr}</span> : null}
          </div>
        ) : null}
        {listOpen ? (
          <AttachmentListModal
            attachments={attachments}
            onRemove={(attachment) => void remove(attachment)}
            onClose={() => dispatch({ type: 'listClosed' })}
          />
        ) : null}
        {mention.chip}
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          onSelect={() => {
            completions.refresh();
            mention.refresh();
          }}
          aria-autocomplete={pathCompletions || agents ? 'list' : undefined}
          aria-controls={
            completions.open
              ? completions.listboxId
              : mention.activeId
                ? mention.listboxId
                : undefined
          }
          aria-activedescendant={completions.activeId ?? mention.activeId}
          onPaste={(event) => {
            const files = [...event.clipboardData.files];
            if (uploads && files.length > 0) {
              event.preventDefault();
              upload(files);
            }
          }}
          placeholder={
            (!running && !text ? mention.hint : null) ??
            placeholder(state, running, idlePlaceholder)
          }
          rows={1}
          disabled={disabled}
          aria-label="Message"
          className={`block w-full resize-none bg-transparent px-3 py-2.5 outline-none disabled:opacity-60 ${
            frame === 'card' ? 'text-base' : 'text-sm'
          }`}
        />
        {completions.overlay}
        {mention.overlay}
        <div className="flex items-center gap-1 px-2 pb-2">
          {foldTools ? (
            <ComposerToolsMenu
              disabled={disabled}
              canAttach={uploads}
              onAttach={() => fileInputRef.current?.click()}
              onPrompts={() => dispatch({ type: 'promptsOpened' })}
              tools={tools}
              drop={dropMenu}
              voicePanel={voicePanel}
              onVoiceOpen={onVoiceOpen}
            />
          ) : null}
          {uploads ? (
            <ComposerAttachMenu
              disabled={disabled}
              onAttach={() => fileInputRef.current?.click()}
              drop={dropMenu}
              className={foldTools ? '@max-[30rem]:hidden' : ''}
              anchor={attachAnchor}
            />
          ) : null}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => {
              if (event.target.files) upload(event.target.files, 'picker');
              event.target.value = '';
            }}
          />
          {tools ? <ComposerToolsButton tools={tools} className="@max-[30rem]:hidden" /> : null}
          <button
            type="button"
            onClick={() => dispatch({ type: 'promptsOpened' })}
            aria-label="Insert a prompt"
            title="Prompt libraries"
            {...promptAnchor}
            disabled={disabled}
            className={`${QUIET_BUTTON} ${foldTools ? '@max-[30rem]:hidden' : ''}`}
          >
            <Icon path={ICONS.sparkle} className="h-5 w-5" />
          </button>
          {mention.button}
          {foldTools ? (
            <div className="contents @max-[30rem]:hidden">{voiceControl}</div>
          ) : (
            voiceControl
          )}
          {dictation ? (
            <button
              type="button"
              onClick={() => (dictating ? stopDictation() : void startDictation())}
              aria-pressed={dictating}
              aria-label={dictating ? 'Stop dictating' : 'Dictate'}
              {...voiceAnchor}
              title={dictating ? 'Stop dictating' : 'Dictate: speak into the box'}
              disabled={disabled}
              className={`${ICON_BUTTON} disabled:opacity-40 ${
                dictating
                  ? 'bg-rose-50 text-rose-600 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-900/40'
                  : 'text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              {dictating ? (
                <VoiceWaveIcon
                  levels={hearing ? micLevels.current : null}
                  accent={dictation.accent}
                />
              ) : (
                <Icon path={ICONS.microphone} className="h-5 w-5" />
              )}
            </button>
          ) : null}
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1">
            {/* A narrow composer has no room for the mode's own chip: the model picker names the mode and holds its switch. */}
            {modeControl ? <div className="contents @max-[30rem]:hidden">{modeControl}</div> : null}
            {modelControl}
          </div>
          {slot.kind === 'stop' || stopBesideSend(state, { running }) ? (
            // Stop is the send slot ONLY while there is nothing to send.
            // The moment something is typed, that slot is the blue button
            // again, pressing it queues, and Stop sits to its left. An
            // earlier layout kept Stop in the slot and put a grey queue
            // button beside it: thumbs trained on "the button on the right
            // sends" stopped the reply they meant to queue behind.
            <button
              type="button"
              onClick={() => void onStop()}
              aria-label="Stop"
              className={`${ICON_BUTTON} border border-gray-300 bg-white text-gray-900 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800`}
            >
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-[2px] bg-current" />
            </button>
          ) : null}
          {slot.kind === 'queue' ? (
            <button
              type="button"
              onClick={() => void send()}
              aria-label="Queue this message"
              title={sendBlocked ?? 'Sends once the current reply finishes'}
              disabled={slot.disabled}
              className={`${ICON_BUTTON} bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40`}
            >
              <Icon path={ICONS.send} className="h-5 w-5" />
            </button>
          ) : slot.kind === 'send' ? (
            <button
              type="button"
              onClick={() => void send()}
              aria-label="Send"
              title={sendBlocked ?? undefined}
              disabled={slot.disabled}
              className={`${ICON_BUTTON} bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40`}
              {...sendAnchor}
            >
              <Icon path={ICONS.send} className="h-5 w-5" />
            </button>
          ) : null}
        </div>
      </div>
      <p className={`mt-1 hidden text-[11px] text-gray-400 sm:block ${bare ? 'px-3 pb-2' : ''}`}>
        Enter to send, Shift+Enter for a new line, / for a prompt.
      </p>
      {prompts ? (
        <PromptPicker
          inCodeSpace={pathCompletions !== null}
          onClose={() => {
            dispatch({ type: 'promptsClosed' });
            textareaRef.current?.focus();
          }}
          onPick={(prompt) => {
            const variables = parsePromptVariables(prompt.body);
            if (variables.fields.length > 0) {
              dispatch({
                type: 'promptNeedsAnswers',
                variables,
                title: prompt.title,
                body: prompt.body,
              });
              return;
            }
            // No questions: the prompt goes in as written, minus any unused variables block.
            dispatch({ type: 'promptPicked', body: variables.template });
            textareaRef.current?.focus();
          }}
          onCompact={
            onCompact
              ? () => {
                  dispatch({ type: 'promptsClosed' });
                  void onCompact();
                }
              : null
          }
        />
      ) : null}
      {variables ? (
        <PromptFormDialog
          title={variables.title}
          variables={variables.variables}
          onAskInChat={() => {
            // The template goes in as written, block and all: the assistant asks for the values.
            dispatch({ type: 'promptPicked', body: variables.body });
            textareaRef.current?.focus();
          }}
          onInsert={(text) => {
            dispatch({ type: 'promptFilled', text });
            textareaRef.current?.focus();
          }}
          onClose={() => {
            dispatch({ type: 'promptFormClosed' });
            textareaRef.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}
