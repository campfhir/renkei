'use client';

import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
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
  type ComposerAction,
  type ComposerSubmit,
  type DropDestination,
  type QueuedComposerItem,
  stopBesideSend,
} from './composer.model';
import { badgeClass, buttonClass, chipClass, iconButtonClass } from '@renkei/ui';

/**
 * why: dictation puts what the person says into the box as text, to read
 * over, fix and send like anything typed. It is the lighter way to talk to
 * the chat; the immersive conversation is for anyone who wants the voice
 * read back.
 */
export interface DictationSetup {
  /** invariant: the language to recognise or, when detecting, the one to fall back to. */
  locale: string;
  detectLanguage: boolean;
  /** why: told the language an utterance was heard in, so a reply read aloud is spoken in it. */
  onHeard: (locale: string) => void;
  accent: WaveAccent;
  echoCancellation: boolean;
  /** invariant: null is the device's default microphone. */
  microphone: string | null;
}

export type { ComposerSubmit, QueuedComposerItem };

const MAX_ROWS = 5;

const QUEUE_STRIP =
  'flex items-center gap-2 rounded-t-[11px] border-b border-gray-200 bg-gray-50 px-3 py-1.5 text-xs text-gray-600 dark:border-gray-800 dark:bg-gray-950/40 dark:text-gray-400';

const DROP_CHOICE_KEY = (spaceId: string) => `renkei.artifact-drop.${spaceId}`;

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
    // why: private windows and blocked storage throw here; the question is simply asked again.
  }
}

export default function Composer({
  chatId,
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
  modelControl,
  modeControl,
  voiceControl,
  voicePanel,
  onVoiceOpen,
  dictation,
  editing,
  offered = null,
  onCancelEdit,
  space = null,
  bare = false,
  draft,
  pathCompletions = null,
  dropZone,
  agents = null,
}: {
  chatId: string;
  disabled: boolean;
  /**
   * invariant: set while the model in use is at a token limit. Send and
   * Queue are off and carry this as their tooltip, the box still takes
   * typing, and picking another model clears it.
   */
  sendBlocked?: string | null;
  running: boolean;
  /** invariant: sends waiting for the current turn to finish, oldest first. */
  queue: QueuedComposerItem[];
  onRemoveQueued: (id: number) => void;
  onClearQueue: () => void;
  /** invariant: false when the org has no storage. */
  uploads: boolean;
  /** invariant: more files than this in a chat is a mass upload, confirmed first. */
  massUploadThreshold: number;
  /** invariant: while a reply runs the caller queues instead of sending; true means the input was taken. */
  onSubmit: (input: ComposerSubmit) => Promise<boolean>;
  onCompact: () => Promise<boolean>;
  onStop: () => Promise<void>;
  modelControl: ReactNode;
  /**
   * invariant: a narrow composer hides this chip, so the model picker in
   * `modelControl` must be given the same switch as its `mode`.
   */
  modeControl?: ReactNode;
  voiceControl?: ReactNode;
  /**
   * why: the same speaker menu as a second level of the tools menu
   * (composer-tools-menu.tsx), which stands in for the attach, prompt and
   * speaker buttons in a narrow composer.
   */
  voicePanel?: (level: { onBack: () => void; onClose: () => void }) => ReactNode;
  onVoiceOpen?: () => void;
  dictation?: DictationSetup | null;
  editing: { text: string } | null;
  onCancelEdit: () => void;
  /**
   * invariant: a new object each time, so the same question offered twice
   * arrives twice.
   */
  offered?: { text: string } | null;
  /**
   * invariant: in a space a dropped file is kept as a space artifact (every
   * chat in the space reads it) or attached to this message only, and the
   * choice is remembered per space.
   */
  space?: { id: string; name: string } | null;
  /** why: for a composer inside a dialog, which has its own edges. */
  bare?: boolean;
  /**
   * invariant: given, the box starts with the chat's saved unsent text and
   * keeps it saved as the person types. Left out, the box is not persisted
   * at all (a throwaway composer in a dialog).
   */
  draft?: string;
  pathCompletions?: PathCompletionScope | null;
  /**
   * invariant: the zone is drawn over while files are held above it, so it
   * must be positioned (`relative`). Left out, only the box itself takes a
   * drop.
   */
  dropZone?: RefObject<HTMLElement | null>;
  /** invariant: null where agents are not offered, as in a chat the viewer only reads. */
  agents?: {
    spaceId: string | null;
    conversationWith?: AskableAgent | null;
    addressRequest: AddressRequest | null;
    /** invariant: addressed only once the list shows the person may ask this agent. */
    preferAgentId?: string | null;
  } | null;
}) {
  const [state, dispatch] = useReducer(composerReducer<File>, draft, initialComposer<File>);
  const {
    text,
    attachments,
    uploadError,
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
    dictationError,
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
  // why: an earlier prompt being rewritten fills the box but is not a draft of the next one.
  useDraftSync(chatId, text, draft !== undefined && !editing, draft ?? '');
  const composerAnchor = useCoachAnchor('chat-composer');
  const sendAnchor = useCoachAnchor('chat-send');
  const attachAnchor = useCoachAnchor('chat-attach');
  const promptAnchor = useCoachAnchor('chat-prompt');
  const voiceAnchor = useCoachAnchor('chat-voice');
  // why: the row runs out of room in a narrow column (a phone, or a chat
  // beside the code pane), so attaching, prompts and the speaker fold into
  // one "+" menu below 30rem of the composer's own width, not the window's.
  const foldTools = foldsTools({ canAttach: uploads, hasVoice: Boolean(voicePanel) });

  const recorder = useRef<UtteranceRecorder | null>(null);
  // why: the microphone's loudness goes to the bars by subscription, never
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

  // why: the box takes the keyboard so Enter sends the offered question.
  useEffect(() => {
    if (!offered) return;
    dispatch({ type: 'questionOffered', text: offered.text });
    textareaRef.current?.focus();
  }, [offered]);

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

  // why: one line when empty, because a wrapping placeholder must not size
  // the box.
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

  /** invariant: OCR runs in the background; the send button waits on `uploading` only. */
  const runOcr = useCallback(
    async (ids: string[]) => {
      dispatch({ type: 'ocrStarted', count: ids.length });
      for (const batch of ocrBatches(ids)) {
        const results = await chatClient.ocrAttachments(chatId, batch);
        dispatch({ type: 'ocrAnswered', count: batch.length, results });
      }
    },
    [chatId]
  );

  /** invariant: the model has already counted these files in (`uploadStarted` or `batchConfirmed`). */
  const runUpload = useCallback(
    async (list: File[], keep: boolean) => {
      const stored: AttachmentView[] = [];
      let next = 0;
      const lane = async () => {
        while (next < list.length) {
          const file = list[next++];
          // invariant: a kept file is an artifact of the person's, attached
          // to the space as well as sent with this message.
          const result =
            keep && space
              ? await chatClient.uploadArtifact({ chatId, keep: true, spaceId: space.id }, file)
              : await chatClient.uploadAttachment({ chatId }, file);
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
      if (ids.length > 0) void runOcr(ids);
    },
    [chatId, space, runOcr]
  );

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
      // why: the paperclip's menu holds the switch, so a file picked there
      // goes where it points and that is remembered per space in this
      // browser. A dropped or pasted file had no such chance, and asks the
      // first time.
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
    // why: with files still waiting on where they go, Send is the answer.
    // The choice as it stands is taken and the message goes out once the
    // files are up.
    if (step.kind === 'placeThenSend') {
      dispatch({ type: 'sendQueuedBehindUploads' });
      confirmDrop();
      return;
    }
    // why: sending while a reply runs is not blocked here: the caller
    // (onSubmit) queues it and returns true.
    if (step.kind !== 'submit') return;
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
    if (!sendAfterUpload) return;
    dispatch({ type: 'sendAfterUploadTaken' });
    void send();
  }, [sendAfterUpload, send]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // invariant: the path list has first claim on arrows, Enter, Tab and Escape while it shows.
    if (completions.onKeyDown(event)) return;
    if (mention.onKeyDown(event)) return;
    if (event.key === '/' && text === '') {
      event.preventDefault();
      dispatch({ type: 'promptsOpened' });
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      // vendor: touch keyboards have no Shift+Enter, so there Enter breaks
      // a line and the button sends.
      if (window.matchMedia('(pointer: coarse)').matches) return;
      event.preventDefault();
      void send();
    }
  };

  // why: the drop listeners sit on the document, so they run after React's
  // own: a drop target inside the zone that takes the files itself (it
  // prevents the default, or stops the event) keeps them.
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
  const dragging = dropShown(state);
  const zoneElement = dragging ? (dropZone?.current ?? null) : null;

  const slot = sendButton(state, { running, disabled, blocked: sendBlocked !== null });

  return (
    <div
      className={`@container shrink-0 ${
        bare
          ? ''
          : 'border-t border-gray-200 bg-gray-50 px-4 py-3 dark:border-gray-800 dark:bg-gray-900/60'
      }`}
    >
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
            className="rounded px-1.5 py-0.5 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/40"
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
                {/* why: wraps rather than truncating, since this is the one
                    place for reading a queued item in full. Each item's
                    height is capped and scrolls on its own, so one very long
                    message cannot push the rest of the list or the modal
                    out. */}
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
            : `rounded-xl border bg-white dark:bg-gray-900 ${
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
                className="rounded px-2 py-1 font-medium hover:bg-blue-100 dark:hover:bg-blue-900/40"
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
          placeholder={(!running && !text ? mention.hint : null) ?? placeholder(state, running)}
          rows={1}
          disabled={disabled}
          aria-label="Message"
          className="block w-full resize-none bg-transparent px-3 py-2.5 text-sm outline-none disabled:opacity-60"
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
            {/* why: a narrow composer has no room for the mode's own chip: the model picker names the mode and holds its switch. */}
            {modeControl ? <div className="contents @max-[30rem]:hidden">{modeControl}</div> : null}
            {modelControl}
          </div>
          {slot.kind === 'stop' || stopBesideSend(state, { running }) ? (
            // why: Stop is the send slot only while there is nothing to
            // send; with something typed it sits to the left of the blue
            // button. An earlier layout kept Stop in the slot and put a grey
            // queue button beside it: thumbs trained on "the button on the
            // right sends" stopped the reply they meant to queue behind.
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
      {uploadError ? (
        <p className={`mt-1 text-xs text-red-600 ${bare ? 'px-3' : ''}`}>{uploadError}</p>
      ) : null}
      {dictationError ? (
        <p className={`mt-1 text-xs text-red-600 ${bare ? 'px-3' : ''}`}>{dictationError}</p>
      ) : null}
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
            // invariant: with no questions the prompt goes in as written, minus any unused variables block.
            dispatch({ type: 'promptPicked', body: variables.template });
            textareaRef.current?.focus();
          }}
          onCompact={() => {
            dispatch({ type: 'promptsClosed' });
            void onCompact();
          }}
        />
      ) : null}
      {variables ? (
        <PromptFormDialog
          title={variables.title}
          variables={variables.variables}
          onAskInChat={() => {
            // why: the template goes in as written, block and all, because the assistant asks for the values.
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
