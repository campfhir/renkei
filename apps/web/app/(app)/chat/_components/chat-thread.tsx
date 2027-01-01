'use client';

/**
 * The thread: header, messages, composer — and the stream that keeps it
 * moving. State is the reducer in lib/chat/stream-events.ts fed by one
 * EventSource per running turn; the browser handles reconnects (and
 * resends Last-Event-ID) itself, and we close the source ourselves the
 * moment a turn_end arrives because a server-closed EventSource would
 * otherwise reconnect forever.
 *
 * A chat exists before this mounts — "+ New" creates an empty one and
 * lands on its address — so the first Send is a turn like any other: no
 * address change, no reload, nothing lost mid-reply.
 *
 * In a code space's chat the page also holds the **code pane**
 * (code/_components/code-pane.tsx): beside the chat, about 70% of the
 * main column with a drag handle between and the ratio remembered, when
 * the column is wide enough; under the title bar as the Code tab of a
 * Chat | Code switch when it is not. Both are decided by the column's
 * measured width, never the window's, so a laptop with the app menu open
 * gets the tabs too. The pane's state lives here (use-code-pane.ts) so it
 * survives the move between the two.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon, ICONS } from '@/components/icons';
import { chatClient } from '@/lib/chat/client';
import { lockedConnectors } from '@/lib/chat/tool-config';
import {
  applyStreamEvent,
  initialThreadState,
  type ChatStreamEvent,
} from '@/lib/chat/stream-events';
import type {
  AttachmentView,
  ChatMessageView,
  ChatView,
  ModelOption,
  ToolPermissionDecision,
} from '@/lib/chat/views';
import type { WidgetModelContextOutcome } from '@/lib/chat/widget-tools';
import type { VoicePrefs } from '@renkei/user-prefs/prefs';
import type { VoiceAvailability } from '@/lib/voice/availability';
import { voiceClient } from '@/lib/voice/client';
import { announcePreferencesChanged, subscribePreferencesChanged } from '@/lib/preferences-events';
import { documentsChangedIn, voiceReloads } from '../../preferences-sync.model';
import {
  BRIEFING_OWNER,
  INVITATION,
  readBriefingAloud,
  releaseBriefing,
  takeBriefing,
  type BriefingHandoff,
} from '@/lib/voice/spoken-briefing';
import { SpeechQueue, type SpeechQueueState } from '@/lib/voice/speech-queue';
import { takeSpeakable } from '@/lib/voice/sentences';
import { LIVE_REPLY_OWNER, replyProse, useReplySpeech } from '@/lib/voice/use-reply-speech';
import {
  getAudioOutput,
  getEchoCancellation,
  getMicrophone,
  setAudioOutput,
  setEchoCancellation,
  setMicrophone,
} from '@/lib/voice/device-settings';
import Modal from '@/components/modal';
import ArtifactsMenu from './artifacts-menu';
import ChatTitle from './chat-title';
import { BranchPickerModal } from '../../code/_components/branch-switcher';
import { DialogFooter } from './chat-nav';
import { BackgroundActivity } from './background-activity';
import Composer, { type ComposerSubmit } from './composer';
import { useChatSuggestions } from './use-chat-suggestions';
import {
  connectorsPatch,
  initialModelId,
  initialThreadSend,
  isCompactCommand,
  lastQueueId,
  looksForWake,
  menuRefreshOnTurnStart,
  nextToSend,
  promptActionsOffered,
  promptTextOf,
  queueView as queueViewOf,
  refusedForRunningTurn,
  refusedForMachineOffline,
  machineAwayNotice,
  filesWatchRereads,
  resumeCommand,
  sendWaits,
  type LocalMachine,
  machineOf,
  watchedTurnOf,
  renameRequest,
  resendRequest,
  briefingStage,
  resentPrompt,
  submitRoute,
  threadSendReducer,
  turnRequest,
  wakeFound,
  answerLost,
  sendIdFor,
  type LostSend,
} from './chat-thread.model';
import AboutOffer from './about-offer';
import MessageList from './message-list';
import type { BackgroundAgentView } from '@/lib/chat/background-view';
import { subagentsShown, type JumpOffer } from './message-list.model';
import ModelSelect from './model-select';
import ToolsDialog from './tools-dialog';
import { triggerCount } from './tools-dialog.model';
import ToolPermissionsDialog from './tool-permissions-dialog';
import ShareModal from './share-modal';
import {
  ChangesBadge,
  CodeChatButtons,
  useCodeChatTools,
} from '../../code/_components/code-chat-tools';
import AutoModeToggle from './auto-mode-toggle';
import AgentsHint from './agents-hint';
import type { AddressRequest } from './agent-mention';
import { useChatMembers } from './chat-members';
import { askableOf, directWith } from './chat-members.model';
import type { AskableAgent } from '@/lib/chat/agent-ask-view';
import { TemporaryChatMark, TemporaryChatToggle } from './temporary-chat';
import OverflowMenu, { type OverflowItem } from './overflow-menu';
import MoveChatDialog from './move-chat-dialog';
import ExportChatDialog from './export-chat-dialog';
import { rowActions } from './chat-nav.model';
import VoiceMenu from './voice-menu';
import VoiceMode, { type VoiceActivity, type VoiceSendTicket } from './voice-mode';
import SubagentModal from './subagent-modal';
import TasksDialog from './tasks-dialog';
import { useMediaQuery } from '@/lib/use-media-query';
import { useElementWidth } from '@/lib/use-element-width';
import { sendJsonFull } from '@/lib/fetch-json';
import type { ChatNote } from '@/lib/code/note-text';
import CodePane from '../../code/_components/code-pane';
import type { WatchedMachine } from '@/lib/code/local/files-watch';
import { subscribeFilesWatch } from '@/lib/code/local/files-watch-client';
import { codeSpaceUrl } from '@/lib/code/urls';
import LocalMachineHeading from '../../code/_components/local-machine-heading';
import { codeRatioFor, paneLayoutFor } from '../../code/_components/pane-layout.model';
import { useCodePane } from '../../code/_components/use-code-pane';
import { FileLinkProvider } from '@/components/file-link-context';
import type { FileLink } from '@/lib/chat/file-links';
import UploadIndicator from '@/components/uploads/upload-indicator';
import { clientLogger } from '@/lib/client-logger';
import { changedFields } from '@/lib/prefs-patch';
import { buttonClass, countClass, fieldClass, iconButtonClass, Notice } from '@renkei/ui';

interface ThreadProps {
  subject: string;
  initialChat: ChatView;
  initialMessages: ChatMessageView[];
  models: ModelOption[];
  /** The org has file storage; without it the composer offers no uploads. */
  uploadsEnabled: boolean;
  /** More files than this in one chat is a mass upload: the composer warns first. */
  massUploadThreshold: number;
  /** The org has a voice service, and how this person has it set; null shows nothing about voice. */
  voice: VoiceAvailability | null;
  /** Files that change in a code chat's checkout flash in its pane (Preferences › Code spaces). */
  flashChanges: boolean;
  /** Address the first message to this agent (an agent's "Ask in a chat", `?agent=`). */
  addressAgentId?: string | null;
}

/** A code space's page lives under Code; a chat space's under Chat. */
function spaceHref(spaceId: string, kind: 'chat' | 'code' | null): string {
  return kind === 'code' ? `/code/${spaceId}` : `/spaces/${spaceId}`;
}

function parseEvent(data: string): ChatStreamEvent | null {
  try {
    const parsed: unknown = JSON.parse(data);
    if (typeof parsed === 'object' && parsed !== null && 'type' in parsed) {
      // The server built this from the same union; a malformed frame is
      // dropped by the reducer's exhaustive switch returning state as-is.
      return JSON.parse(data);
    }
  } catch (error) {
    clientLogger.warn('chat/stream', 'malformed stream frame', error);
    // Ignored: the next frame or the safety-net snapshot corrects the view.
  }
  return null;
}

/** How often a chat suspended on its tasks, or watching a pull request, looks for the turn that wakes it. */
const TASK_WAKE_POLL_MS = 5_000;

/** The chat pane keeps its compact title bar under this width. */
const COMPACT_MAX_PX = 640;
const PANE_OPEN_KEY = 'code-pane:open';
const PANE_RATIO_KEY = 'code-pane:ratio';
const DEFAULT_RATIO = 0.7;

function readRatio(): number {
  try {
    const raw = Number(localStorage.getItem(PANE_RATIO_KEY));
    return Number.isFinite(raw) && raw > 0.2 && raw < 0.9 ? raw : DEFAULT_RATIO;
  } catch {
    return DEFAULT_RATIO;
  }
}

/** The files the chat's own tools wrote in this thread, for the commit dialog's tags. */
function chatWrittenPaths(messages: ChatMessageView[]): Set<string> {
  const paths = new Set<string>();
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type !== 'tool_use') continue;
      if (block.name !== 'code_write_file' && block.name !== 'code_edit_file') continue;
      const input: unknown = block.input;
      if (typeof input === 'object' && input !== null && 'path' in input) {
        const path: unknown = input.path;
        if (typeof path === 'string' && path) paths.add(path.replace(/^\.?\/+/, ''));
      }
    }
  }
  return paths;
}

export default function ChatThread({
  initialChat,
  initialMessages,
  models: initialModels,
  uploadsEnabled,
  massUploadThreshold,
  voice,
  flashChanges,
  addressAgentId = null,
}: ThreadProps) {
  const router = useRouter();
  const [chat, setChat] = useState<ChatView>(initialChat);
  const [state, dispatch] = useReducer(
    applyStreamEvent,
    initialThreadState(initialMessages, initialChat.activeTurn, initialChat.artifacts)
  );
  const [activeTurnId, setActiveTurnId] = useState<string | null>(
    initialChat.activeTurn?.status === 'running' ? initialChat.activeTurn.id : null
  );
  const [sending, setSending] = useState(false);
  // The background indicator floats over the thread's foot: while it is
  // drawn the thread leaves room for it and hands it "Jump to latest".
  const [backgroundShown, setBackgroundShown] = useState(false);
  const [jumpOffered, setJumpOffered] = useState<JumpOffer>('none');
  const jumpToLatest = useRef<(() => void) | null>(null);
  const threadOverlay = useMemo(() => ({ onOffer: setJumpOffered, jump: jumpToLatest }), []);
  // A question a chart or mockup in the thread offered, on its way to the message box.
  const [offered, setOffered] = useState<{ text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [moving, setMoving] = useState(false);
  const [exporting, setExporting] = useState(false);
  // The task list (lib/chat/tasks/), opened from the More menu, and whether
  // the chat's model is suspended on it: the thread then watches for the
  // turn that wakes it, which no Send of this page started.
  const [tasksOpen, setTasksOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [taskWait, setTaskWait] = useState(initialChat.taskWait === true);
  // A pull request the chat watches wakes it the same way (code/pr-wakes.ts);
  // the indicator above the message box says whether there is one.
  const [watching, setWatching] = useState((initialChat.background?.watches.length ?? 0) > 0);
  // The chat's `updatedAt` as this page last read it: a later one is a turn it missed.
  const seenAt = useRef(initialChat.updatedAt);
  // The send path's state (chat-thread.model.ts): the queue, the prompt
  // being edited or resent, and the rename / delete / branch dialogs.
  const [sendState, sendDispatch] = useReducer(threadSendReducer, initialChat, initialThreadSend);
  const {
    queue,
    editing,
    confirmResend,
    dialog: manageDialog,
    renameDraft,
    manageBusy,
    manageError,
  } = sendState;
  // The roster, re-read when a turn ends or a send is refused: a turn can
  // take the person to a token limit, and the picker should say so before
  // they choose that model again.
  const [models, setModels] = useState(initialModels);
  const refreshModels = useCallback(async () => {
    const fresh = await chatClient.models();
    if (fresh.data) setModels(fresh.data.models);
  }, []);
  const [modelId, setModelId] = useState<string | null>(() => initialModelId(initialChat, models));
  const [thinking, setThinking] = useState(initialChat.thinkingEnabled);
  const [autoMode, setAutoMode] = useState(initialChat.autoMode);
  const [connectors, setConnectors] = useState<string[] | null>(
    initialChat.toolConfig?.connectors ?? null
  );
  const isOwner = chat.role === 'owner';
  // A local code space's chat: the viewer's machine, null while it is
  // not connected (undefined for any other chat). The chat's watch keeps
  // it current; while it is away a Send waits in the queue.
  const [machine, setMachine] = useState<LocalMachine | undefined>(
    initialChat.local ? (initialChat.machine ?? null) : undefined
  );
  // Agents in chat (lib/chat/agent-asks.ts): the owner of an ordinary chat
  // or chat space's chat may hand one of their agents a task — `@` in the
  // composer, a name in the empty chat, Reply on an agent's card. In a
  // code space's chat the bot works on the space's files (`#` is a path's).
  const agentsOffered = isOwner;
  const [addressRequest, setAddressRequest] = useState<AddressRequest | null>(null);
  const addressAgent = useCallback((agent: AskableAgent) => {
    setAddressRequest((current) => ({ agent, nonce: (current?.nonce ?? 0) + 1 }));
  }, []);
  const running = activeTurnId !== null;
  // What to ask next, at the foot of the thread (lib/chat/suggested-prompts.ts).
  const [threadFoot, setThreadFoot] = useState<HTMLDivElement | null>(null);
  const suggestions = useChatSuggestions({
    chatId: chat.id,
    enabled: isOwner && !sending,
    running,
    lastMessageId: state.messages[state.messages.length - 1]?.id ?? null,
  });
  // The bots in this chat (chat-members.tsx): their faces in the header,
  // and — when the chat is a conversation with one bot — who the composer
  // keeps writing to.
  const chatMembers = useChatMembers({
    chatId: chat.id,
    spaceId: chat.spaceId,
    enabled: !chat.temporary,
    canEdit: isOwner,
    running,
  });
  const firstPrompt = useMemo(() => {
    const first = state.messages.find((message) => message.role === 'user');
    const block = first?.blocks.find((candidate) => candidate.type === 'text');
    return block?.type === 'text' ? block.text : null;
  }, [state.messages]);
  const conversationWith = useMemo(() => {
    const bot = directWith(chatMembers.members, firstPrompt);
    return bot ? askableOf(bot) : null;
  }, [chatMembers.members, firstPrompt]);
  // A chat can be made temporary only before its first message, and never in a space.
  const temporaryOffered = !chat.spaceId && state.messages.length === 0 && !running;
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running) void refreshModels();
    wasRunning.current = running;
  }, [running, refreshModels]);

  /*
    Voice, when the org has it: one speech queue for the thread (a reply
    being read live, or a Listen button's), this person's preferences,
    and whether the immersive voice conversation is open. With `voice`
    null none of this renders and none of it runs.
  */
  const [voicePrefs, setVoicePrefs] = useState<VoicePrefs>(
    voice?.prefs ?? {
      voice: null,
      rate: 1,
      autoPlay: false,
      locale: null,
      detectLanguage: true,
      pushToTalk: false,
      accent: 'rainbow',
      userAccent: 'emerald',
    }
  );
  const [voiceMode, setVoiceMode] = useState(false);
  // This device's echo-cancellation choice: read once mounted (there is
  // no storage on the server), written the moment it is changed.
  const [echoCancellation, setEchoCancellationState] = useState(true);
  useEffect(() => {
    setEchoCancellationState(getEchoCancellation());
  }, []);
  const changeEchoCancellation = useCallback((on: boolean) => {
    setEchoCancellationState(on);
    setEchoCancellation(on);
  }, []);
  // Likewise this device's microphone and speaker, where the browser
  // lets a page choose; null is the system default.
  const [microphone, setMicrophoneState] = useState<string | null>(null);
  const [audioOutput, setAudioOutputState] = useState<string | null>(null);
  useEffect(() => {
    setMicrophoneState(getMicrophone());
    setAudioOutputState(getAudioOutput());
  }, []);
  const changeMicrophone = useCallback((deviceId: string | null) => {
    setMicrophoneState(deviceId);
    setMicrophone(deviceId);
  }, []);
  const changeAudioOutput = useCallback((deviceId: string | null) => {
    setAudioOutputState(deviceId);
    setAudioOutput(deviceId);
  }, []);
  const [speechQueue, setSpeechQueue] = useState<SpeechQueue | null>(null);
  const [speech, setSpeech] = useState<{ state: SpeechQueueState; owner: string | null }>({
    state: 'idle',
    owner: null,
  });
  const [briefing, setBriefing] = useState<BriefingHandoff | null>(null);
  const [briefingWords, setBriefingWords] = useState<string | 'failed' | null>(null);
  const openedFromBriefing = useRef(false);
  // Keyed on whether voice exists, never on the prop object: every
  // turn_end refreshes the page's server data, which hands this a new
  // `voice` object, and a queue rebuilt on that would fall silent in the
  // middle of the reply it was reading.
  const voiceAvailable = voice !== null;
  const voiceDefaultLocale = voice?.defaultLocale ?? null;
  useEffect(() => {
    if (!voiceAvailable) return;
    // Opened by "Talk it through" on Home: its speaker comes with the briefing to read.
    const handed = takeBriefing(chat.id);
    const created = handed?.queue ?? new SpeechQueue((message) => setError(message));
    if (handed) {
      created.reportTo((message) => setError(message));
      openedFromBriefing.current = true;
      setBriefing(handed);
      setVoiceMode(true);
    }
    const unsubscribe = created.subscribe((state) => setSpeech({ state, owner: created.owner }));
    setSpeechQueue(created);
    return () => {
      unsubscribe();
      if (handed) releaseBriefing(handed);
      else created.dispose();
      setSpeechQueue(null);
    };
  }, [voiceAvailable, chat.id]);
  useEffect(() => {
    speechQueue?.setOutputDevice(audioOutput);
  }, [speechQueue, audioOutput]);
  // The language the person was last heard speaking, when detection is
  // on: replies are read in it, in a voice that can, so a turn in Japanese
  // after one in English is answered aloud in Japanese. It stands until
  // the next utterance, or until the Language preference is changed.
  const [heardLocale, setHeardLocale] = useState<string | null>(null);
  useEffect(() => {
    setHeardLocale(null);
  }, [voicePrefs.locale, voicePrefs.detectLanguage]);
  const spokenLocale =
    (voicePrefs.detectLanguage ? heardLocale : null) ?? voicePrefs.locale ?? voiceDefaultLocale;
  useEffect(() => {
    if (!speechQueue || !spokenLocale) return;
    speechQueue.configure({
      voice: voicePrefs.voice,
      rate: voicePrefs.rate,
      locale: spokenLocale,
    });
  }, [speechQueue, spokenLocale, voicePrefs.voice, voicePrefs.rate]);
  // The briefing, read as soon as its words are here; not over an answer
  // to somebody who asked something first.
  useEffect(() => {
    if (!speechQueue || !briefing) return;
    let left = false;
    void briefing.words.then(({ data }) => {
      if (left || speechQueue.owner !== null) return;
      if (!data) {
        setBriefingWords('failed');
        return;
      }
      const words = `${data.greeting} ${data.script} ${INVITATION}`;
      setBriefingWords(words);
      readBriefingAloud(speechQueue, words);
    });
    return () => {
      left = true;
    };
  }, [speechQueue, briefing]);
  const readingBriefing = speech.owner === BRIEFING_OWNER && speech.state !== 'idle';
  const stage = briefingStage({
    opened: briefing !== null,
    words: briefingWords,
    sounding: readingBriefing,
    messages: state.messages.length,
  });
  useReplySpeech({
    queue: speechQueue,
    enabled: voice !== null && (voicePrefs.autoPlay || voiceMode),
    messages: state.messages,
    activeTurnId,
  });
  // Voice settings changed outside this menu (the model, on the person's
  // word; another tab): this copy is read again.
  useEffect(() => {
    if (!voiceAvailable) return;
    return subscribePreferencesChanged(({ documents }) => {
      if (!voiceReloads(documents)) return;
      void voiceClient.status().then((result) => {
        if (result.data?.prefs) setVoicePrefs(result.data.prefs);
      });
    });
  }, [voiceAvailable]);
  const changeVoicePrefs = useCallback(
    (next: VoicePrefs) => {
      // Only what this menu changed: a field the Preferences page saved
      // meanwhile stays as it saved it.
      const patch = changedFields(voicePrefs, next);
      setVoicePrefs(next);
      if (Object.keys(patch).length > 0) void voiceClient.savePrefs(patch);
    },
    [voicePrefs]
  );
  /** Read one earlier reply aloud, in pieces so the first is heard at once. */
  const listen = useCallback(
    (key: string, markdown: string) => {
      if (!speechQueue) return;
      speechQueue.prime();
      speechQueue.begin(key);
      for (const chunk of takeSpeakable(markdown, { final: true }).chunks) {
        speechQueue.enqueue(chunk);
      }
      speechQueue.finish();
    },
    [speechQueue]
  );
  const stopReading = useCallback(() => speechQueue?.stop(), [speechQueue]);
  const pauseReading = useCallback(() => speechQueue?.pause(), [speechQueue]);
  const resumeReading = useCallback(() => speechQueue?.resume(), [speechQueue]);
  /** A conversation begins listening: a reply left paused is let go, since nothing there resumes it. */
  const startVoiceMode = useCallback(() => {
    if (speechQueue?.state === 'paused') speechQueue.stop();
    setVoiceMode(true);
  }, [speechQueue]);
  const nothingSaid = state.messages.length === 0;
  /** Heard the briefing and asked nothing: back to it, not to an empty chat. */
  const closeVoiceMode = useCallback(
    (how: 'leave' | 'type') => {
      setVoiceMode(false);
      setBriefing(null);
      if (how === 'leave' && openedFromBriefing.current && nothingSaid) router.push('/');
    },
    [nothingSaid, router]
  );
  // Below `sm` the title bar keeps only Tools as a button of its own and
  // folds the rest into an overflow menu, so the chat's name stays
  // readable — measured on the chat's own column once it is there, since
  // beside the code pane the column is far narrower than the window.
  const mediaCompact = !useMediaQuery('(min-width: 640px)', true);
  const frameRef = useRef<HTMLDivElement>(null);
  const chatColumnRef = useRef<HTMLDivElement>(null);
  const frameWidth = useElementWidth(frameRef);
  const chatWidth = useElementWidth(chatColumnRef);
  const compact = chatWidth !== null ? chatWidth < COMPACT_MAX_PX : mediaCompact;
  const touch = useMediaQuery('(pointer: coarse)');
  const lastPrompt = useRef<ComposerSubmit | null>(null);
  // The code pane's layout: beside the chat, or the Code tab.
  // A local code space has no checkout here: none of the code pane's
  // panels; its pane is the folder on the person's machine instead.
  const codeSpaceId =
    chat.spaceKind === 'code' && !chat.local && chat.spaceId ? chat.spaceId : null;
  const localSpaceId =
    chat.spaceKind === 'code' && chat.local && chat.spaceId ? chat.spaceId : null;
  const paneSpaceId = codeSpaceId ?? localSpaceId;
  const paneMode = paneLayoutFor(frameWidth);
  const [paneOpen, setPaneOpen] = useState(true);
  const [paneTab, setPaneTab] = useState<'chat' | 'code'>('chat');
  const [ratio, setRatio] = useState(DEFAULT_RATIO);
  // The chat keeps its minimum width however the saved ratio and the window fall.
  const codeRatio = codeRatioFor(ratio, frameWidth);
  useEffect(() => {
    if (!paneSpaceId) return;
    try {
      setPaneOpen(localStorage.getItem(PANE_OPEN_KEY) !== 'closed');
    } catch {
      // Left open.
    }
    setRatio(readRatio());
  }, [paneSpaceId]);
  const togglePane = useCallback(() => {
    setPaneOpen((open) => {
      try {
        localStorage.setItem(PANE_OPEN_KEY, open ? 'closed' : 'open');
      } catch {
        // Not remembered, then.
      }
      return !open;
    });
  }, []);
  const paneVisible =
    paneSpaceId !== null && (paneMode === 'split' ? paneOpen : paneTab === 'code');
  // Bumped when a turn ends or the branch is switched: the pane reads again,
  // whatever its watch on the checkout heard (use-checkout-watch.ts).
  const [checkoutVersion, setCheckoutVersion] = useState(0);
  const bumpCheckout = useCallback(() => setCheckoutVersion((version) => version + 1), []);
  // What the person did from the pane, for the transcript — held while a
  // turn runs (the runner is the only writer then) and sent when it ends.
  const pendingNotes = useRef<ChatNote[]>([]);
  const runningRef = useRef(false);
  const postNote = useCallback(
    async (note: ChatNote) => {
      if (!paneSpaceId) return;
      if (runningRef.current) {
        pendingNotes.current.push(note);
        return;
      }
      const result = await sendJsonFull<{ message: ChatMessageView }>(
        `/api/chat/chats/${chat.id}/notes`,
        'POST',
        { note }
      );
      if (result.data?.message) dispatch({ type: 'row', message: result.data.message });
      else if (result.status === 409) pendingNotes.current.push(note);
    },
    [paneSpaceId, chat.id]
  );
  const pane = useCodePane({
    spaceId: localSpaceId && !isOwner ? null : paneSpaceId,
    local: localSpaceId !== null,
    chatId: chat.id,
    enabled: paneVisible,
    refreshKey: checkoutVersion,
    running: activeTurnId !== null,
    flashChanges,
    onNote: (note) => void postNote(note),
  });
  const chatPaths = useMemo(() => chatWrittenPaths(state.messages), [state.messages]);
  // A local chat's folder, as its machine says: which machine and folder
  // (over the pane's tree), and when to read it all again.
  const [watchedMachine, setWatchedMachine] = useState<WatchedMachine | null>(null);
  useEffect(() => {
    if (!localSpaceId || !isOwner) return;
    let connected: boolean | undefined;
    return subscribeFilesWatch(localSpaceId, (event) => {
      if (event.type === 'machine') setWatchedMachine(event.machine);
      const next = filesWatchRereads(connected, event);
      connected = next.connected;
      if (next.reread) bumpCheckout();
    });
  }, [localSpaceId, isOwner, bumpCheckout]);
  const openPaneFile = pane.open;
  const openInPane = useCallback(
    (path: string) => {
      openPaneFile(path);
      if (paneMode === 'tabs') setPaneTab('code');
      else if (!paneOpen) togglePane();
    },
    [openPaneFile, paneMode, paneOpen, togglePane]
  );
  // A file named in a reply (markdown.tsx's MarkdownLink) opens at its place.
  const openFileLink = useCallback(
    (link: FileLink) => {
      openPaneFile(
        link.path,
        link.line === null
          ? undefined
          : { line: link.line, column: link.column, endLine: link.endLine }
      );
      if (paneMode === 'tabs') setPaneTab('code');
      else if (!paneOpen) togglePane();
    },
    [openPaneFile, paneMode, paneOpen, togglePane]
  );

  // The menu's chat list is the layout's server data, and "+ New" made
  // this chat before anything was said in it: the first turn's start
  // re-reads the list so the chat is in the menu while its reply is still
  // coming (menuRefreshOnTurnStart says when). Counted here, not off
  // `state.messages`: by the time the turn's id is set, the optimistic
  // prompt row is already in the thread.
  const messagesBefore = useRef(initialMessages.length);
  const loadedRunning = useRef(initialChat.activeTurn?.status === 'running');
  useEffect(() => {
    if (!activeTurnId) return;
    const refresh = menuRefreshOnTurnStart({
      messagesBefore: messagesBefore.current,
      loadedRunning: loadedRunning.current,
    });
    // One re-read per chat: the row is listed from here on.
    messagesBefore.current = Math.max(messagesBefore.current, 1);
    if (refresh) router.refresh();
  }, [activeTurnId, router]);

  // The turn whose preference change was already announced live, and the
  // thread's rows as the stream's handler sees them at the turn's end.
  const announcedPreferences = useRef<string | null>(null);
  const messagesRef = useRef(state.messages);
  messagesRef.current = state.messages;

  // One EventSource per running turn.
  useEffect(() => {
    if (!activeTurnId) return;
    const source = new EventSource(chatClient.streamUrl(chat.id, activeTurnId));
    source.addEventListener('turn', (event: MessageEvent<string>) => {
      const parsed = parseEvent(event.data);
      if (!parsed) return;
      dispatch(parsed);
      // The model changed the person's preferences: everything that
      // renders from them hears it here (lib/preferences-events.ts).
      if (parsed.type === 'preferences_changed') {
        announcedPreferences.current = parsed.turnId;
        announcePreferencesChanged({ documents: parsed.documents });
      }
      if (parsed.type === 'turn_end') {
        // A browser that missed the live event (it reconnected mid-turn)
        // still has the call in the turn's rows.
        if (announcedPreferences.current !== parsed.turnId) {
          announcePreferencesChanged({
            documents: documentsChangedIn(messagesRef.current, parsed.turnId),
          });
        }
        source.close();
        setActiveTurnId(null);
        setCheckoutVersion((version) => version + 1);
        // Did the reply end by suspending on its tasks (chat_task_wait)?
        void chatClient.getTasks(chat.id).then((result) => {
          if (result.data) setTaskWait(result.data.wait !== null);
        });
        // The sidebar's title and ordering come from the server.
        router.refresh();
      }
    });
    source.onerror = () => {
      // The browser retries on its own; nothing to do but wait — unless it gave up.
      if (source.readyState === EventSource.CLOSED) {
        clientLogger.warn('chat/stream', 'stream closed and will not reconnect', undefined, {
          chatId: chat.id,
          turnId: activeTurnId,
        });
      }
    };
    return () => source.close();
  }, [chat, activeTurnId, router]);

  /** The chat as just read: its running turn is followed, or the rows this page lacks are taken. */
  const takeUp = useCallback((fresh: { chat: ChatView; messages: ChatMessageView[] }): boolean => {
    seenAt.current = fresh.chat.updatedAt;
    const turn = fresh.chat.activeTurn ?? null;
    if (turn && turn.status === 'running') {
      dispatch({
        type: 'snapshot',
        turn,
        messages: fresh.messages.filter((message) => message.turnId === turn.id),
      });
      setActiveTurnId(turn.id);
      return true;
    }
    // Started and already answered: take the rows we lack.
    const known = new Set(messagesRef.current.map((message) => message.id));
    for (const message of fresh.messages) {
      if (!known.has(message.id)) dispatch({ type: 'row', message });
    }
    return false;
  }, []);

  // A local chat's watch: whether the machine is connected, and the turns
  // its CLI starts (it sends the queue), followed here like one of ours.
  const followingRef = useRef(activeTurnId);
  followingRef.current = activeTurnId;
  useEffect(() => {
    if (!initialChat.local) return;
    const source = new EventSource(chatClient.watchUrl(chat.id));
    const readAgain = async () => {
      const fresh = await chatClient.getChat(chat.id);
      if (fresh.data) takeUp(fresh.data);
    };
    const dataOf = (event: Event): unknown =>
      event instanceof MessageEvent && typeof event.data === 'string'
        ? JSON.parse(event.data)
        : null;
    source.addEventListener('machine', (event) => {
      setMachine(machineOf(dataOf(event)));
    });
    source.addEventListener('turn', (event) => {
      const turnId = watchedTurnOf(dataOf(event));
      if (turnId && turnId !== followingRef.current) void readAgain();
    });
    source.addEventListener('thread', () => {
      if (!followingRef.current) void readAgain();
    });
    return () => source.close();
  }, [initialChat.local, chat.id, takeUp]);

  // A chat suspended on its tasks is woken by the server (tasks/wake.ts):
  // a background sub-agent finished, a task was completed, the wait timed
  // out. So is one watching a pull request, by what arrives on it
  // (code/pr-wakes.ts). Ask now and then, and follow the woken turn like
  // one of our own.
  const lookingForWake = looksForWake({ running, taskWait, watching });
  useEffect(() => {
    if (!lookingForWake) return;
    let cancelled = false;
    const look = async () => {
      // A watch can last days: a tab nobody is looking at asks nothing.
      if (!taskWait && document.hidden) return;
      const result = await chatClient.getTasks(chat.id);
      if (cancelled || !result.data) return;
      const { wait, activeTurn, updatedAt } = result.data;
      const found = wakeFound({
        taskWait,
        waiting: wait !== null,
        turnRunning: activeTurn?.status === 'running',
        seenAt: seenAt.current,
        updatedAt,
      });
      if (!found) return;
      const fresh = await chatClient.getChat(chat.id);
      if (cancelled || !fresh.data) return;
      takeUp(fresh.data);
      setTaskWait(fresh.data.chat.taskWait === true);
    };
    const timer = setInterval(() => void look(), TASK_WAKE_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [lookingForWake, taskWait, chat.id, takeUp]);

  // Stopping a watch from the indicator has the server tell the chat, in a
  // note turn of its own (watches/[watchId]/stop): follow that turn, or
  // take its rows if it has already been answered.
  const followStoppedWatch = useCallback(async () => {
    if (runningRef.current) return;
    const fresh = await chatClient.getChat(chat.id);
    if (fresh.data) takeUp(fresh.data);
  }, [chat.id, takeUp]);

  useEffect(() => {
    runningRef.current = running;
    if (running || pendingNotes.current.length === 0) return;
    const held = pendingNotes.current;
    pendingNotes.current = [];
    // Several saves of one file while a turn ran are one note.
    const edited = new Set<string>();
    const notes: ChatNote[] = [];
    for (const note of held) {
      if (note.type === 'edit') note.paths.forEach((path) => edited.add(path));
      else notes.push(note);
    }
    if (edited.size > 0) notes.unshift({ type: 'edit', paths: [...edited] });
    void (async () => {
      for (const note of notes) await postNote(note);
    })();
  }, [running, postNote]);

  /** The optimistic prompt row and the turn to follow: the stream only carries the reply. */
  const begin = useCallback(
    (started: { turnId: string; userMessageId: string }, input: ComposerSubmit, seq: number) => {
      dispatch({
        type: 'snapshot',
        turn: {
          id: started.turnId,
          status: 'running',
          kind: 'reply',
          error: null,
          startedAt: new Date().toISOString(),
          finishedAt: null,
        },
        messages: [
          {
            id: started.userMessageId,
            turnId: started.turnId,
            seq,
            role: 'user',
            kind: 'prompt',
            status: 'complete',
            blocks: input.text ? [{ type: 'text', text: input.text }] : [],
            llmModelId: null,
            provider: null,
            model: null,
            stopReason: null,
            usage: null,
            error: null,
            createdAt: new Date().toISOString(),
            attachments: input.attachments,
          },
        ],
      });
      setActiveTurnId(started.turnId);
    },
    []
  );

  /**
   * A card's decision, or its failure (widget-card.tsx, mockup-card.tsx;
   * lib/chat/card-errors.ts), landed: the note row goes
   * in the thread where the person's message would, and when the server
   * opened a turn on it, that turn streams like any reply — the same
   * snapshot-then-listen as begin(), with the server's own row in place
   * of an optimistic one. With no turn (no usable model), the note alone.
   */
  const beginWidgetTurn = useCallback((outcome: WidgetModelContextOutcome) => {
    if (!outcome.turn) {
      dispatch({ type: 'row', message: outcome.message });
      return;
    }
    dispatch({
      type: 'snapshot',
      turn: {
        id: outcome.turn.turnId,
        status: 'running',
        kind: 'reply',
        error: null,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      },
      messages: [outcome.message],
    });
    setActiveTurnId(outcome.turn.turnId);
  }, []);

  /**
   * Force a compaction pass: /compact, or "Compact this conversation" from
   * the prompt picker. Rides the same turn machinery as a reply (an
   * optimistic compaction_progress event stands in for begin()'s
   * optimistic prompt row — there is no message of its own to show yet).
   */
  // The last send whose answer was lost (a dropped connection, a server
  // restarting): pressing Send again on the same thing names its id, so a
  // try that did reach the server is not posted twice.
  const lostSend = useRef<LostSend | null>(null);
  /** The id for a send of `request`, and what to note of how it went. */
  const sendIdOfRequest = useCallback((request: string, given?: string) => {
    const sendId = given ?? sendIdFor(lostSend.current, request, crypto.randomUUID());
    return {
      sendId,
      answered: (status: number) => {
        lostSend.current = answerLost(status) ? { request, sendId } : null;
      },
    };
  }, []);

  const forceCompact = useCallback(
    async (given?: string): Promise<boolean> => {
      setError(null);
      const { sendId, answered } = sendIdOfRequest('/compact', given);
      const started = await chatClient.compact(chat.id, sendId);
      answered(started.status);
      if (started.error || !started.data) {
        setError(started.error ?? 'Compaction could not be started.');
        return false;
      }
      dispatch({
        type: 'compaction_progress',
        turnId: started.data.turnId,
        foldedSoFar: 0,
        totalToFold: 0,
      });
      setActiveTurnId(started.data.turnId);
      return true;
    },
    [chat.id, sendIdOfRequest]
  );

  // The last queue id drawn (the queue itself is further down).
  const nextQueueId = useRef(lastQueueId(initialChat.queue));
  /**
   * Send, and the message it became — for a voice correction to name later;
   * null when it could not be sent. Refused because a turn this page had
   * not heard of is running (the server woke the chat), the message is
   * held first in the queue behind that turn, under `queuedAs` when it
   * came out of the queue, and the turn is followed.
   */
  const send = useCallback(
    async (
      input: ComposerSubmit,
      queued?: { id: number; sendId?: string }
    ): Promise<{ userMessageId: string } | { queued: number } | null> => {
      // A slash command, not a message — /compact runs the same fold a
      // person could ask the model for in plain language, directly rather
      // than waiting on the model to decide to call the tool.
      if (isCompactCommand(input.text)) {
        return (await forceCompact()) ? { userMessageId: '' } : null;
      }
      setError(null);
      setSending(true);
      // Asked something: the briefing is not read over the answer, however late it comes.
      setBriefing(null);
      const request = turnRequest(
        input,
        modelId,
        openedFromBriefing.current && state.messages.length === 0
      );
      const { sendId, answered } = sendIdOfRequest(JSON.stringify(request), queued?.sendId);
      const started = await chatClient.sendTurn(chat.id, { ...request, sendId });
      answered(started.status);
      setSending(false);
      if (refusedForMachineOffline(started)) {
        // The machine went away before the page heard: held until it is back.
        setMachine(null);
        const id = queued?.id ?? (nextQueueId.current += 1);
        sendDispatch({ type: 'sendHeld', id, sendId, input });
        return { queued: id };
      }
      if (refusedForRunningTurn(started)) {
        const fresh = await chatClient.getChat(chat.id);
        if (fresh.data) {
          // Followed and held in one go, so the queue never sees a free model between the two.
          takeUp(fresh.data);
          const id = queued?.id ?? (nextQueueId.current += 1);
          sendDispatch({ type: 'sendHeld', id, sendId, input });
          return { queued: id };
        }
      }
      if (started.error || !started.data) {
        setError(started.error ?? 'The message could not be sent.');
        void refreshModels();
        return null;
      }
      lastPrompt.current = input;
      begin(started.data, input, (state.messages[state.messages.length - 1]?.seq ?? 0) + 1);
      return { userMessageId: started.data.userMessageId };
    },
    [forceCompact, modelId, state.messages, chat.id, begin, takeUp, sendIdOfRequest]
  );
  const submit = useCallback(
    async (input: ComposerSubmit): Promise<boolean> => (await send(input)) !== null,
    [send]
  );

  /**
   * While a turn is running — a reply OR a compaction pass, `running`
   * covers both — a new Send queues instead of being rejected, and the
   * moment `running` goes false this effect drains the next one on its
   * own: nobody has to click anything for a queued message to go out.
   * Each item keeps its own id so the composer can list them and let the
   * person remove any one, not just clear the whole queue.
   */
  // Held server-side (queued-sends.ts) so a reload, or the chat opened
  // elsewhere, still finds what is waiting: seeded from the page's load,
  // rewritten below on every change. Ids are drawn here, at once: a voice
  // ticket names its queue place before the reducer has run.
  const savedQueue = useRef(JSON.stringify(initialChat.queue));
  const queueWrites = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (!isOwner) return;
    const serialised = JSON.stringify(queue);
    if (serialised === savedQueue.current) return;
    savedQueue.current = serialised;
    // One write at a time, in order: the last state must be the last write.
    queueWrites.current = queueWrites.current.then(async () => {
      const saved = await chatClient.saveQueue(chat.id, queue);
      if (saved.error) setError('Your queued messages could not be saved.');
    });
  }, [queue, isOwner, chat.id]);
  // What each queued message became once it went out, for a voice
  // correction that names the queue place (correctVoiceSend below).
  const queuedSent = useRef(new Map<number, string>());
  const queueOrSend = useCallback(
    (input: ComposerSubmit): Promise<boolean> => {
      if (!sendWaits({ running, machine })) return submit(input);
      nextQueueId.current += 1;
      sendDispatch({
        type: 'messageQueued',
        id: nextQueueId.current,
        sendId: crypto.randomUUID(),
        input,
      });
      return Promise.resolve(true);
    },
    [running, machine, submit]
  );
  const queueOrCompact = useCallback((): Promise<boolean> => {
    if (!sendWaits({ running, machine })) return forceCompact();
    nextQueueId.current += 1;
    sendDispatch({ type: 'compactQueued', id: nextQueueId.current, sendId: crypto.randomUUID() });
    return Promise.resolve(true);
  }, [running, machine, forceCompact]);
  const removeQueued = useCallback((id: number) => {
    sendDispatch({ type: 'queuedRemoved', id });
  }, []);
  // A reply still being read aloud counts as running for the queue: a
  // turn that starts while the voice is mid-sentence would silence it
  // (use-reply-speech.ts begins a fresh stream), and a person who spoke
  // over a reply still being worked out asked for their words to wait,
  // not to cut the answer short.
  const readingReply = speech.owner === LIVE_REPLY_OWNER && speech.state !== 'idle';
  useEffect(() => {
    // Asked of the queue itself, not of the state mirrored from it: the
    // reply's reading begins in an effect of this same commit
    // (useReplySpeech, declared above), one render before the mirror
    // knows — and the turn's end and its last words arrive together.
    // `readingReply` is in the dependencies so the reading's end runs
    // this again.
    const next = nextToSend(queue, {
      running,
      readingReply: Boolean(
        speechQueue && speechQueue.owner === LIVE_REPLY_OWNER && speechQueue.state !== 'idle'
      ),
      machine,
    });
    if (!next) return;
    sendDispatch({ type: 'queuedSent', id: next.id });
    if (next.kind === 'compact') void forceCompact(next.sendId);
    else {
      void send(next.input, { id: next.id, sendId: next.sendId }).then((started) => {
        if (started && 'userMessageId' in started) {
          queuedSent.current.set(next.id, started.userMessageId);
        }
      });
    }
  }, [running, readingReply, speechQueue, queue, send, forceCompact, machine]);
  const queueView = queueViewOf(queue);

  /**
   * Resend a prompt as it was, or with the text now in the box: the server
   * removes that row and everything after it, then starts a turn; the
   * page drops the same rows and follows the new turn as after Send.
   */
  const resend = useCallback(
    async (message: ChatMessageView, input: ComposerSubmit | null): Promise<boolean> => {
      setError(null);
      setSending(true);
      const request = resendRequest(input, modelId);
      const { sendId, answered } = sendIdOfRequest(
        JSON.stringify({ resend: message.id, ...request })
      );
      const resent = await chatClient.resend(chat.id, message.id, { ...request, sendId });
      answered(resent.status);
      setSending(false);
      if (resent.error || !resent.data) {
        setError(resent.error ?? 'The message could not be resent.');
        return false;
      }
      const prompt = resentPrompt(message, input);
      lastPrompt.current = prompt;
      sendDispatch({ type: 'resent' });
      dispatch({
        type: 'truncate',
        fromSeq: resent.data.fromSeq,
        removedArtifactIds: resent.data.removedArtifactIds,
      });
      begin(resent.data, prompt, resent.data.fromSeq);
      return true;
    },
    [chat.id, modelId, begin, sendIdOfRequest]
  );

  const onComposerSubmit = useCallback(
    (input: ComposerSubmit) =>
      editing && submitRoute(sendState, running) === 'resend'
        ? resend(editing, input)
        : queueOrSend(input),
    [editing, sendState, running, resend, queueOrSend]
  );

  const rename = useCallback(
    async (next: string): Promise<string | null> => {
      const result = await chatClient.updateChat(chat.id, { title: next });
      if (result.error) {
        setError(result.error);
        return null;
      }
      setChat((current) => ({ ...current, title: next }));
      // The menu's list carries the name too.
      router.refresh();
      return next;
    },
    [chat.id, router]
  );

  const runManage = useCallback(async (action: () => Promise<{ error: string | null }>) => {
    sendDispatch({ type: 'manageStarted' });
    const result = await action();
    if (result.error) {
      sendDispatch({ type: 'manageFailed', error: result.error });
      return;
    }
    sendDispatch({ type: 'manageDone' });
  }, []);

  const toggleArchive = useCallback(() => {
    void runManage(async () => {
      const next = !chat.archived;
      const result = await chatClient.updateChat(chat.id, { archived: next });
      if (!result.error) {
        setChat((current) => ({ ...current, archived: next }));
        router.refresh();
      }
      return result;
    });
  }, [chat.archived, chat.id, router, runManage]);

  const deleteChat = useCallback(() => {
    void runManage(async () => {
      const result = await chatClient.deleteChat(chat.id);
      if (!result.error) router.push(`/chat`);
      return result;
    });
  }, [chat.id, router, runManage]);

  /**
   * Answer the tool call the turn is waiting on. Returns the error to show,
   * or null: the stream's tool_permission_decided event clears the card.
   */
  const decidePermission = useCallback(
    async (toolUseId: string, decision: ToolPermissionDecision): Promise<string | null> => {
      if (!activeTurnId) return 'The reply is no longer running.';
      const result = await chatClient.decideToolPermission(
        chat.id,
        activeTurnId,
        toolUseId,
        decision
      );
      if (result.error) {
        // Answered elsewhere already (another tab, a timeout): the next
        // stream event or snapshot removes the card on its own.
        // A lasting allow for a tool the organization locks is refused
        // with its own code: the ask still stands, so say why and keep it.
        if (result.status === 409 && result.data?.code !== 'locked') {
          dispatch({ type: 'tool_permission_decided', turnId: activeTurnId, toolUseId, decision });
          return null;
        }
        return result.error;
      }
      return null;
    },
    [activeTurnId, chat.id]
  );

  const stop = useCallback(async () => {
    // Stopping the reply stops the reading of it too.
    speechQueue?.stop();
    if (!activeTurnId) return;
    await chatClient.cancelTurn(chat.id, activeTurnId);
  }, [chat.id, activeTurnId, speechQueue]);

  /**
   * A voice utterance: sent as any message is, or queued behind a running
   * reply — and either way named by a ticket, because its words may yet
   * be corrected. Voice mode recognises an utterance in the set language
   * first and asks which language it was behind that; when the answer is
   * another language, the words heard in it replace what went out:
   * the queued text, or the message itself, resent (as an edit is) with
   * the reply to the wrong words removed — after that reply is stopped,
   * if it is still running.
   */
  const voiceSend = useCallback(
    async (text: string): Promise<VoiceSendTicket | null> => {
      const input: ComposerSubmit = { text, attachments: [], voice: true };
      if (running) {
        nextQueueId.current += 1;
        const id = nextQueueId.current;
        sendDispatch({ type: 'messageQueued', id, sendId: crypto.randomUUID(), input });
        return { queued: id };
      }
      const started = await send(input);
      if (!started) return null;
      return 'queued' in started ? started : { message: started.userMessageId };
    },
    [running, send]
  );
  const [correction, setCorrection] = useState<{ messageId: string; text: string } | null>(null);
  const correctVoiceSend = useCallback(
    (ticket: VoiceSendTicket, text: string) => {
      let messageId: string;
      if ('queued' in ticket) {
        const sentAs = queuedSent.current.get(ticket.queued);
        if (!sentAs) {
          // Still waiting its turn: only the words change.
          sendDispatch({ type: 'queuedTextCorrected', id: ticket.queued, text });
          return;
        }
        messageId = sentAs;
      } else {
        messageId = ticket.message;
      }
      setCorrection({ messageId, text });
      if (running) void stop();
    },
    [running, stop]
  );
  useEffect(() => {
    // The resend waits for the reply to the wrong words to be over: the
    // server refuses a resend while a turn runs.
    if (!correction || running) return;
    setCorrection(null);
    const message = state.messages.find((row) => row.id === correction.messageId);
    if (!message) return;
    void resend(message, { text: correction.text, attachments: [], voice: true });
  }, [correction, running, state.messages, resend]);

  const changeModel = useCallback(
    async (id: string) => {
      setModelId(id);
      await chatClient.updateChat(chat.id, { llmModelId: id });
    },
    [chat.id]
  );
  const changeThinking = useCallback(
    async (on: boolean) => {
      setThinking(on);
      await chatClient.updateChat(chat.id, { thinkingEnabled: on });
    },
    [chat.id]
  );
  // Auto mode (lib/chat/auto-mode.ts): kept on the chat row, read by the
  // next Send; a switch flipped mid-turn does not change the running one.
  const changeAutoMode = useCallback(
    async (on: boolean) => {
      setAutoMode(on);
      await chatClient.updateChat(chat.id, { autoMode: on });
    },
    [chat.id]
  );
  // Temporary (lib/chat/temporary.ts): only while the chat is empty; the
  // route refuses it after the first message, and the switch is gone then.
  const changeTemporary = useCallback(
    async (on: boolean) => {
      setChat((current) => ({ ...current, temporary: on }));
      const result = await chatClient.updateChat(chat.id, { temporary: on });
      if (result.error) {
        setChat((current) => ({ ...current, temporary: !on }));
        setError(result.error);
      }
    },
    [chat.id]
  );
  const changeConnectors = useCallback(
    async (next: string[] | null) => {
      setConnectors(next);
      await chatClient.updateChat(chat.id, connectorsPatch(next));
    },
    [chat.id]
  );

  const currentModel = models.find((model) => model.id === modelId) ?? null;
  // Untitled until its first reply names it; a space's says which.
  const title = chat.title ?? (chat.spaceName ? `New chat in ${chat.spaceName}` : 'New chat');
  // A chat in a space has a way back to it.
  const backHref = chat.spaceId && chat.spaceName ? spaceHref(chat.spaceId, chat.spaceKind) : null;
  // A chat in a code space: its checkout's changes and environment are
  // a button away in the title bar.
  const codeTools = useCodeChatTools({
    spaceId: codeSpaceId,
    chatId: chat.id,
    canEdit: isOwner,
    running,
    messages: state.messages,
    onAsk: isOwner && !running && !sending ? (text) => submit({ text, attachments: [] }) : null,
    spaceName: chat.spaceName,
    onCheckoutChanged: bumpCheckout,
  });
  // A new chat in the space: through the API, which gives a code space's
  // chat its own worktree; outside one, the page that creates it.
  const startNewChat = useCallback(async () => {
    if (!chat.spaceId) {
      router.push(`/chat/new`);
      return;
    }
    setError(null);
    const created = await chatClient.createChat({ spaceId: chat.spaceId });
    if (created.error || !created.data) {
      setError(created.error ?? 'A new chat could not be started.');
      return;
    }
    router.push(`/chat/${created.data.chatId}`);
  }, [chat.spaceId, router]);
  const openCommit = codeTools.openChanges;
  const codeActions = useMemo(
    () =>
      codeSpaceId
        ? {
            onShowCommit: (sha: string) => openCommit(sha),
            onOpenFile: openInPane,
          }
        : localSpaceId && isOwner
          ? { onOpenFile: openInPane }
          : null,
    [codeSpaceId, localSpaceId, isOwner, openCommit, openInPane]
  );
  // A sub-agent's transcript, open from its card — in any chat, since any
  // chat may delegate (code_delegate over a checkout, chat_delegate over
  // the chat's reading tools).
  const [subagent, setSubagent] = useState<string | null>(null);
  // The background ones as the indicator last read them: they work on
  // after the reply, and its stream, that started them are over.
  const [backgroundAgents, setBackgroundAgents] = useState<BackgroundAgentView[]>(
    initialChat.background?.agents ?? []
  );
  const subagents = useMemo(
    () => subagentsShown(state.subagents, backgroundAgents),
    [state.subagents, backgroundAgents]
  );
  // The branch under the title: the page's word until the first look at
  // the checkout, then whatever the last look said.
  // BranchPickerModal (the overflow menu's mobile picker) unmounts on a
  // successful switch, taking its own optimistic state with it — this
  // override stands in until router.refresh() lands fresh data,
  // matching what the inline dropdown does for itself in place.
  const [branchOverride, setBranchOverride] = useState<string | null>(null);
  const liveBranch = codeSpaceId ? (codeTools.branch ?? chat.spaceBranch) : null;
  // Once the live source catches up (router.refresh() landed, or a tool
  // call moved the branch some other way), it wins again.
  useEffect(() => setBranchOverride(null), [liveBranch]);
  const branch = branchOverride ?? liveBranch;
  const overflow: OverflowItem[] = [
    { label: 'New chat', icon: ICONS.plus, onSelect: () => void startNewChat() },
    { label: 'Tasks', icon: ICONS.checkboxChecked, onSelect: () => setTasksOpen(true) },
  ];
  // A temporary chat stands outside spaces (lib/chat/temporary.ts).
  if (!chat.spaceId) {
    overflow.push({
      label: 'New temporary chat',
      icon: ICONS.ghost,
      onSelect: () => router.push('/chat/new?temporary=1'),
    });
  }
  if (codeSpaceId) {
    overflow.push({ label: 'Environment', icon: ICONS.chip, onSelect: codeTools.openEnvironment });
    // Its repository's runs, the space's tab of that name; a new tab keeps the chat.
    overflow.push({
      // Named as the host names them: Actions on GitHub, Pipelines on Bitbucket.
      label: chat.spaceHost === 'github' ? 'Actions' : 'Pipelines',
      icon: ICONS.deploy,
      onSelect: () => window.open(`/code/${codeSpaceId}?tab=pipelines`, '_blank', 'noopener'),
    });
    if (isOwner)
      overflow.push({ label: 'Add files', icon: ICONS.upload, onSelect: codeTools.openFiles });
    overflow.push({
      label: 'Changes',
      icon: ICONS.diff,
      onSelect: () => codeTools.openChanges(),
      extra:
        (codeTools.stat && codeTools.stat.files > 0) || codeTools.commits.length > 0 ? (
          <ChangesBadge tools={codeTools} />
        ) : undefined,
    });
    // The title bar's own inline switcher (below) hides below `lg` for
    // want of room — this is its only path on a narrow screen, and works
    // at every width, the same way Rename lives beside the pencil below.
    if (isOwner) {
      overflow.push({
        label: 'Switch branch',
        icon: ICONS.gitBranch,
        onSelect: () => sendDispatch({ type: 'branchOpened' }),
      });
    }
    // The space's own server, when a chat or a person has one up: opens
    // in a new tab, signed in, through the app's relay.
    for (const preview of codeTools.previews) {
      overflow.push({
        label: preview.label,
        icon: ICONS.externalLink,
        onSelect: () => window.open(preview.url, '_blank', 'noopener,noreferrer'),
      });
    }
  }
  // Whoever can read the chat can take it with them; an unreadable one has nothing to take.
  if (state.messages.length > 0 && !chat.keyUnavailable) {
    overflow.push({ label: 'Export', icon: ICONS.download, onSelect: () => setExporting(true) });
  }
  if (isOwner) {
    overflow.push({
      label: 'Tool permissions',
      icon: ICONS.shield,
      onSelect: () => setPermissionsOpen(true),
    });
    overflow.push({ label: 'Share', icon: ICONS.share, onSelect: () => setShare(true) });
    // The sidebar row's menu offers the same move; a code space's chats
    // and a temporary chat are never moved (chat-nav.model.ts's rowActions).
    if (rowActions(chat).includes('move')) {
      overflow.push({
        label: 'Move to space…',
        icon: ICONS.folder,
        onSelect: () => setMoving(true),
      });
    }
    overflow.push({
      label: 'Rename',
      icon: ICONS.pencil,
      onSelect: () => sendDispatch({ type: 'renameOpened', title: chat.title }),
    });
    overflow.push({
      label: chat.archived ? 'Unarchive' : 'Archive',
      icon: ICONS.archive,
      onSelect: toggleArchive,
    });
    overflow.push({
      label: 'Delete',
      icon: ICONS.trash,
      danger: true,
      onSelect: () => sendDispatch({ type: 'deleteOpened' }),
    });
  }
  const lastTurn = state.turn;
  // For voice mode: the tool calls in flight by name, and whether the
  // model is mid-thought with nothing said yet. Read off the messages,
  // not the turn view: a turn started from this page has no view until a
  // snapshot arrives, and the calls are in flight before then.
  const voiceActivity = useMemo((): VoiceActivity[] => {
    if (state.pendingToolCalls.length === 0) return [];
    // Each call with what the model said just before it, if anything: a
    // voice turn is asked to introduce its calls, and the page announces
    // only the ones it did not.
    const calls = new Map<string, { name: string; said: string | null }>();
    for (const message of state.messages) {
      let said: string | null = null;
      for (const block of message.blocks) {
        if (block.type === 'text' && block.text.trim()) said = block.text.trim();
        if (block.type === 'tool_use') calls.set(block.id, { name: block.name, said });
      }
    }
    return state.pendingToolCalls.map((id) => ({
      id,
      name: calls.get(id)?.name ?? 'tool',
      said: calls.get(id)?.said ?? null,
    }));
  }, [state.messages, state.pendingToolCalls]);
  const voiceThinking = useMemo(() => {
    if (!running) return false;
    const streaming = [...state.messages]
      .reverse()
      .find((message) => message.role === 'assistant' && message.status === 'streaming');
    const last = streaming?.blocks[streaming.blocks.length - 1];
    return last?.type === 'thinking' || last?.type === 'redacted_thinking';
  }, [running, state.messages]);
  // The handle between the panes: drag to resize, the ratio kept per browser.
  const startResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const frame = frameRef.current;
      if (!frame) return;
      event.preventDefault();
      const rect = frame.getBoundingClientRect();
      let next = ratio;
      const move = (moveEvent: PointerEvent) => {
        next = codeRatioFor((moveEvent.clientX - rect.left) / rect.width, rect.width);
        setRatio(next);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        try {
          localStorage.setItem(PANE_RATIO_KEY, String(next));
        } catch {
          // Not remembered, then.
        }
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [ratio]
  );
  const codePane = codeSpaceId ? (
    <CodePane
      spaceId={codeSpaceId}
      chatId={chat.id}
      pane={pane}
      layout={paneMode === 'tabs' ? 'tab' : 'split'}
      touch={touch}
      canEdit={isOwner}
      chatPaths={chatPaths}
      personName={null}
      refreshKey={checkoutVersion}
      backHref={paneMode === 'split' ? backHref : null}
      onNote={(note) => void postNote(note)}
      onAsk={isOwner && !running && !sending ? (text) => submit({ text, attachments: [] }) : null}
      onClose={togglePane}
    />
  ) : localSpaceId && isOwner ? (
    <CodePane
      spaceId={localSpaceId}
      chatId={chat.id}
      local
      railTop={
        <LocalMachineHeading
          machine={watchedMachine}
          resumeCommand={resumeCommand(chat.id)}
          originUrl={`${codeSpaceUrl(localSpaceId, chat.id, { local: true })}/origin`}
          refreshKey={checkoutVersion}
        />
      }
      pane={pane}
      layout={paneMode === 'tabs' ? 'tab' : 'split'}
      touch={touch}
      canEdit={isOwner}
      chatPaths={chatPaths}
      personName={null}
      refreshKey={checkoutVersion}
      backHref={paneMode === 'split' ? backHref : null}
      onNote={(note) => void postNote(note)}
      onAsk={isOwner && !running && !sending ? (text) => submit({ text, attachments: [] }) : null}
      onClose={togglePane}
    />
  ) : null;
  const canRetry =
    isOwner &&
    !running &&
    lastPrompt.current !== null &&
    (lastTurn?.status === 'failed' || lastTurn?.status === 'interrupted');

  return (
    <FileLinkProvider value={codePane ? openFileLink : null}>
      <div ref={frameRef} className="flex h-full min-h-0 min-w-0">
        {codePane && paneMode === 'split' && paneOpen ? (
          <>
            <div
              style={{
                width:
                  frameWidth !== null
                    ? Math.round(codeRatio * frameWidth)
                    : `${Math.round(codeRatio * 1000) / 10}%`,
              }}
              className="flex min-w-0 shrink-0 flex-col"
            >
              {codePane}
            </div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the code pane"
              onPointerDown={startResize}
              className="w-1 shrink-0 cursor-col-resize border-r border-gray-200 hover:bg-blue-400 dark:border-gray-800 dark:hover:bg-blue-600"
            />
          </>
        ) : null}
        <div ref={chatColumnRef} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center gap-2 border-b border-gray-200 px-4 dark:border-gray-800">
            {backHref && !(codePane && paneMode === 'split' && paneOpen) ? (
              <Link
                href={backHref}
                aria-label="Back to space"
                title="Back to the space"
                className={`${iconButtonClass('sm')} shrink-0`}
              >
                <Icon path={ICONS.chevronLeft} className="h-5 w-5" />
              </Link>
            ) : null}
            <ChatTitle
              title={title}
              space={
                chat.spaceId && chat.spaceName
                  ? {
                      id: chat.spaceId,
                      name: chat.spaceName,
                      href: spaceHref(chat.spaceId, chat.spaceKind),
                      branch,
                    }
                  : null
              }
              canRename={isOwner}
              onRename={rename}
              /* No inline switcher here: the title bar has no reliable
                 room for one (a wide viewport still narrows this column
                 when the code pane sits beside it), so switching always
                 goes through "Switch branch" in the overflow menu (the
                 `overflow` items above) and this stays the plain
                 read-only label ChatTitle renders on its own from
                 `space.branch`. */
            />
            {chat.temporary ? (
              <TemporaryChatMark chatId={chat.id} updatedAt={chat.updatedAt} running={running} />
            ) : null}
            {codePane ? (
              paneMode === 'tabs' ? (
                <div
                  role="tablist"
                  aria-label="Chat or code"
                  className="flex shrink-0 rounded-lg bg-gray-100 p-0.5 dark:bg-gray-800"
                >
                  {(['chat', 'code'] as const).map((which) => (
                    <button
                      key={which}
                      type="button"
                      role="tab"
                      aria-selected={paneTab === which}
                      aria-label={which === 'chat' ? 'Chat' : 'Code'}
                      onClick={() => setPaneTab(which)}
                      className={`flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium ${
                        paneTab === which
                          ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-950 dark:text-gray-100'
                          : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
                      }`}
                    >
                      <Icon
                        path={which === 'chat' ? ICONS.chat : ICONS.code}
                        className="h-3.5 w-3.5"
                      />
                      {!compact ? <span>{which === 'chat' ? 'Chat' : 'Code'}</span> : null}
                      {which === 'code' && pane.dirtyPaths.length > 0 ? (
                        <span
                          className={countClass('amber')}
                          title={`${pane.dirtyPaths.length} file${pane.dirtyPaths.length === 1 ? '' : 's'} with unsaved edits`}
                        >
                          {pane.dirtyPaths.length}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={togglePane}
                  aria-pressed={paneOpen}
                  aria-label={paneOpen ? 'Hide the code' : 'Show the code'}
                  title={
                    localSpaceId
                      ? paneOpen
                        ? 'Hide the folder on your machine'
                        : 'Show the folder on your machine beside the chat'
                      : paneOpen
                        ? 'Hide the repository’s files'
                        : 'Show the repository’s files beside the chat'
                  }
                  className={`flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                    paneOpen
                      ? 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200'
                      : 'border-gray-300 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-900'
                  }`}
                >
                  <Icon path={ICONS.code} className="h-4 w-4" />
                  {!compact ? <span>Code</span> : null}
                </button>
              )
            ) : null}
            {chatMembers.control}
            <ArtifactsMenu artifacts={state.artifacts} />
            {/* Uploads running from Add files (or a drop on the tree): shown
                at every width, since the sends outlive the dialog. */}
            <UploadIndicator compact={compact} />
            {!compact && codeSpaceId ? (
              <CodeChatButtons tools={codeTools} canEdit={isOwner} />
            ) : null}
            <OverflowMenu items={overflow} />
          </header>
          {codeTools.modals}
          {subagent ? (
            <SubagentModal
              chatId={chat.id}
              toolUseId={subagent}
              notStarted={
                running &&
                !state.messages.some((message) =>
                  message.blocks.some(
                    (block) => block.type === 'tool_result' && block.toolUseId === subagent
                  )
                )
              }
              isOwner={isOwner}
              onClose={() => setSubagent(null)}
            />
          ) : null}

          {codePane && paneMode === 'tabs' && paneTab === 'code' ? (
            <div className="flex min-h-0 flex-1 flex-col">{codePane}</div>
          ) : (
            <>
              {!isOwner ? (
                <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                  Shared by {chat.ownerName ?? 'its owner'} — you can read this chat and watch it
                  live. Only the owner can continue it.
                </div>
              ) : null}

              <MessageList
                chatId={chat.id}
                messages={state.messages}
                pendingToolCalls={state.pendingToolCalls}
                running={running}
                turn={state.turn}
                compaction={state.compaction}
                promptActions={
                  promptActionsOffered({ isOwner, running, sending })
                    ? {
                        onResend: (message) => sendDispatch({ type: 'resendAsked', message }),
                        onEdit: (message) => sendDispatch({ type: 'editStarted', message }),
                      }
                    : null
                }
                permission={
                  state.pendingPermission && running
                    ? {
                        pending: state.pendingPermission,
                        canDecide: isOwner,
                        onDecide: decidePermission,
                      }
                    : null
                }
                code={codeActions}
                subagents={subagents}
                artifacts={state.artifacts}
                overlay={backgroundShown ? threadOverlay : null}
                footRef={setThreadFoot}
                onShowSubagent={setSubagent}
                canStopSubagents={isOwner}
                onReplyToAgent={agentsOffered ? addressAgent : null}
                onWidgetDecision={isOwner ? beginWidgetTurn : null}
                onAnswerForm={isOwner ? (text) => queueOrSend({ text, attachments: [] }) : null}
                onToolsetSwitched={setConnectors}
                onAskFromMockup={isOwner ? (text) => setOffered({ text }) : null}
                speech={
                  voice && speechQueue
                    ? {
                        playingKey: speech.state === 'idle' ? null : speech.owner,
                        paused: speech.state === 'paused',
                        onListen: listen,
                        onPause: pauseReading,
                        onResume: resumeReading,
                        onStop: stopReading,
                      }
                    : null
                }
                empty={
                  state.messages.length === 0 ? (
                    <EmptyState
                      hasModel={currentModel !== null}
                      temporary={chat.temporary}
                      agents={agentsOffered ? { spaceId: chat.spaceId, onAsk: addressAgent } : null}
                    />
                  ) : null
                }
              />

              {canRetry ? (
                <div className="px-4 pb-1">
                  <button
                    type="button"
                    onClick={() => lastPrompt.current && void submit(lastPrompt.current)}
                    className={buttonClass('secondary', 'sm')}
                  >
                    Retry
                  </button>
                </div>
              ) : null}
              {error ? (
                <p
                  role="alert"
                  className="mx-4 mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                >
                  {error}
                </p>
              ) : null}

              {chat.keyUnavailable === 'delegation' || chat.keyUnavailable === 'not-enrolled' ? (
                <div
                  data-testid="chat-key-unavailable-notice"
                  role="status"
                  className="border-t border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
                >
                  <p>
                    <span className="font-medium">
                      {chat.keyUnavailable === 'not-enrolled'
                        ? 'Your encryption key is not set up yet.'
                        : 'Your encryption key is not connected to this session.'}
                    </span>{' '}
                    This chat cannot be read or continued until it is. Renkei reconnects it from
                    this browser; if that does not happen within a moment, sign in again.
                  </p>
                  <div className="mt-2">
                    <Link href={`/preferences/security`} className={buttonClass()}>
                      Encryption key in Preferences
                    </Link>
                  </div>
                </div>
              ) : null}

              {/* Floats over the foot of the thread, just above the message box. */}
              <div className="relative h-0">
                <BackgroundActivity
                  chatId={chat.id}
                  initial={initialChat.background ?? null}
                  refreshKey={checkoutVersion}
                  subagents={Object.keys(state.subagents).length}
                  owner={isOwner}
                  onOpenTasks={() => setTasksOpen(true)}
                  onShowSubagent={setSubagent}
                  jump={jumpOffered}
                  onJumpToLatest={() => jumpToLatest.current?.()}
                  onShown={setBackgroundShown}
                  onUnwatched={followStoppedWatch}
                  onWatching={setWatching}
                  onAgents={setBackgroundAgents}
                />
              </div>

              {isOwner && machineAwayNotice(machine) ? (
                <div className="mb-2" data-testid="chat-machine-away">
                  <Notice tone="warning">{machineAwayNotice(machine)}</Notice>
                </div>
              ) : null}
              {/* A regular chat's: where the offer is made (start-turn.ts). */}
              {isOwner && !chat.temporary && !chat.spaceId ? (
                <AboutOffer running={running} />
              ) : null}
              {isOwner ? (
                <Composer
                  chatId={chat.id}
                  draft={initialChat.draft}
                  disabled={sending || models.length === 0}
                  sendBlocked={currentModel?.limitReached ?? null}
                  running={running}
                  queue={queueView}
                  onRemoveQueued={removeQueued}
                  onClearQueue={() => sendDispatch({ type: 'queueCleared' })}
                  uploads={uploadsEnabled}
                  dropZone={chatColumnRef}
                  massUploadThreshold={massUploadThreshold}
                  onSubmit={onComposerSubmit}
                  onCompact={queueOrCompact}
                  editing={editing ? { text: promptTextOf(editing) } : null}
                  offered={offered}
                  suggestions={suggestions}
                  suggestionsIn={threadFoot}
                  onCancelEdit={() => sendDispatch({ type: 'editCancelled' })}
                  space={
                    chat.spaceId ? { id: chat.spaceId, name: chat.spaceName ?? 'this space' } : null
                  }
                  pathCompletions={codeSpaceId ? { spaceId: codeSpaceId, chatId: chat.id } : null}
                  agents={
                    agentsOffered
                      ? {
                          spaceId: chat.spaceId,
                          conversationWith,
                          addressRequest,
                          // Only an empty chat takes `?agent=`: a reload later leaves it alone.
                          preferAgentId: state.messages.length === 0 ? addressAgentId : null,
                        }
                      : null
                  }
                  onStop={stop}
                  tools={{
                    count: triggerCount(connectors),
                    onOpen: () => setToolsOpen(true),
                  }}
                  modelControl={
                    <ModelSelect
                      models={models}
                      value={modelId}
                      onChange={changeModel}
                      thinking={thinking}
                      onThinking={changeThinking}
                      hasHistory={state.messages.length > 0}
                      contextTokens={initialChat.contextTokens}
                      contextBreakdown={initialChat.contextBreakdown}
                      onCompact={state.messages.length > 0 ? () => void queueOrCompact() : null}
                      mode={
                        codeSpaceId
                          ? {
                              kind: 'auto',
                              on: autoMode,
                              onChange: (on) => void changeAutoMode(on),
                              disabled: models.length === 0,
                            }
                          : temporaryOffered
                            ? {
                                kind: 'temporary',
                                on: chat.temporary,
                                onChange: (on) => void changeTemporary(on),
                              }
                            : null
                      }
                    />
                  }
                  modeControl={
                    codeSpaceId ? (
                      <AutoModeToggle
                        on={autoMode}
                        onChange={changeAutoMode}
                        disabled={models.length === 0}
                      />
                    ) : temporaryOffered ? (
                      <TemporaryChatToggle on={chat.temporary} onChange={changeTemporary} />
                    ) : null
                  }
                  dictation={
                    voice
                      ? {
                          locale: voicePrefs.locale ?? voice.defaultLocale,
                          detectLanguage: voicePrefs.detectLanguage,
                          onHeard: setHeardLocale,
                          accent: voicePrefs.userAccent,
                          echoCancellation,
                          microphone,
                        }
                      : null
                  }
                  voiceControl={
                    voice && speechQueue ? (
                      <VoiceMenu
                        prefs={voicePrefs}
                        defaults={{ voice: voice.defaultVoice, locale: voice.defaultLocale }}
                        queueState={speech.state}
                        levels={speechQueue}
                        echoCancellation={echoCancellation}
                        onEchoCancellation={changeEchoCancellation}
                        microphone={microphone}
                        onMicrophone={changeMicrophone}
                        audioOutput={audioOutput}
                        onAudioOutput={changeAudioOutput}
                        onChange={changeVoicePrefs}
                        onStopReading={stopReading}
                        onStartVoiceMode={startVoiceMode}
                        onPrime={() => speechQueue.prime()}
                        disabled={models.length === 0}
                      />
                    ) : null
                  }
                  voicePanel={
                    voice && speechQueue
                      ? (level) => (
                          <VoiceMenu
                            embedded={level}
                            prefs={voicePrefs}
                            defaults={{ voice: voice.defaultVoice, locale: voice.defaultLocale }}
                            queueState={speech.state}
                            levels={speechQueue}
                            echoCancellation={echoCancellation}
                            onEchoCancellation={changeEchoCancellation}
                            microphone={microphone}
                            onMicrophone={changeMicrophone}
                            audioOutput={audioOutput}
                            onAudioOutput={changeAudioOutput}
                            onChange={changeVoicePrefs}
                            onStopReading={stopReading}
                            onStartVoiceMode={startVoiceMode}
                            onPrime={() => speechQueue.prime()}
                            disabled={models.length === 0}
                          />
                        )
                      : undefined
                  }
                  onVoiceOpen={speechQueue ? () => speechQueue.prime() : undefined}
                />
              ) : null}
            </>
          )}
        </div>
        {voiceMode && voice && speechQueue ? (
          <VoiceMode
            locale={voicePrefs.locale ?? voice.defaultLocale}
            detectLanguage={voicePrefs.detectLanguage}
            onHeard={setHeardLocale}
            queue={speechQueue}
            queueState={
              speech.owner === LIVE_REPLY_OWNER || readingBriefing ? speech.state : 'idle'
            }
            running={running}
            briefing={stage}
            accent={voicePrefs.accent}
            userAccent={voicePrefs.userAccent}
            echoCancellation={echoCancellation}
            microphone={microphone}
            pushToTalk={voicePrefs.pushToTalk}
            replyText={
              stage === 'reading' && briefingWords
                ? briefingWords
                : lastTurn
                  ? replyProse(state.messages, lastTurn.id)
                  : ''
            }
            activity={voiceActivity}
            thinking={voiceThinking}
            permission={
              state.pendingPermission && running
                ? {
                    pending: state.pendingPermission,
                    canDecide: isOwner,
                    onDecide: decidePermission,
                  }
                : null
            }
            queued={queue.length}
            onSend={voiceSend}
            onCorrect={correctVoiceSend}
            onInterrupt={() => void stop()}
            onClose={closeVoiceMode}
          />
        ) : null}
        {confirmResend ? (
          <Modal
            title="Resend this message?"
            onClose={() => sendDispatch({ type: 'resendDismissed' })}
          >
            <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
              The message is sent again as it was. Every reply after it, and any files those replies
              produced, are removed.
            </p>
            <DialogFooter
              busy={sending}
              error={null}
              label="Resend"
              onCancel={() => sendDispatch({ type: 'resendDismissed' })}
              onConfirm={() => {
                const message = confirmResend;
                sendDispatch({ type: 'resendDismissed' });
                void resend(message, null);
              }}
            />
          </Modal>
        ) : null}
        {exporting ? (
          <ExportChatDialog
            chatId={chat.id}
            title={chat.title}
            messages={state.messages}
            onClose={() => setExporting(false)}
          />
        ) : null}
        {moving ? (
          <MoveChatDialog
            chatId={chat.id}
            currentSpaceId={chat.spaceId}
            onMoved={(space) => {
              setMoving(false);
              // The page holds its own copy of the chat: the header follows at once.
              setChat((current) => ({
                ...current,
                spaceId: space?.id ?? null,
                spaceName: space?.name ?? null,
                spaceKind: space ? 'chat' : null,
              }));
              router.refresh();
            }}
            onClose={() => setMoving(false)}
          />
        ) : null}
        {isOwner ? (
          <ToolsDialog
            selected={connectors}
            onChange={changeConnectors}
            locked={lockedConnectors(codeSpaceId ? 'code' : 'chat')}
            kind={codeSpaceId ? 'code' : 'chat'}
            spaceDefault={chat.spaceToolConfig?.connectors ?? null}
            open={toolsOpen}
            onOpenChange={setToolsOpen}
            trigger={false}
          />
        ) : null}
        {permissionsOpen ? (
          <ToolPermissionsDialog chatId={chat.id} onClose={() => setPermissionsOpen(false)} />
        ) : null}
        {tasksOpen ? (
          <TasksDialog
            chatId={chat.id}
            chatTitle={chat.title}
            isOwner={isOwner}
            onClose={() => setTasksOpen(false)}
          />
        ) : null}
        {share ? (
          <ShareModal
            kind="chat"
            resourceId={chat.id}
            title={`Share “${chat.title ?? 'New chat'}”`}
            chatTitle={chat.title}
            onClose={() => setShare(false)}
          />
        ) : null}
        {manageDialog === 'rename' ? (
          <Modal title="Rename chat" onClose={() => sendDispatch({ type: 'dialogClosed' })}>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void runManage(async () => {
                  const request = renameRequest(renameDraft);
                  if ('error' in request) return request;
                  const saved = await rename(request.title);
                  return { error: saved ? null : 'The chat could not be renamed.' };
                });
              }}
              className="space-y-3"
            >
              <input
                autoFocus
                value={renameDraft}
                onChange={(event) =>
                  sendDispatch({ type: 'renameTyped', text: event.target.value })
                }
                maxLength={200}
                className={fieldClass('sm')}
              />
              <DialogFooter
                busy={manageBusy}
                error={manageError}
                label="Rename"
                onCancel={() => sendDispatch({ type: 'dialogClosed' })}
              />
            </form>
          </Modal>
        ) : null}
        {manageDialog === 'delete' ? (
          <Modal title="Delete chat" onClose={() => sendDispatch({ type: 'dialogClosed' })}>
            <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
              This deletes the chat, its messages and its files for everyone it was shared with.
            </p>
            <DialogFooter
              busy={manageBusy}
              error={manageError}
              label="Delete"
              danger
              onCancel={() => sendDispatch({ type: 'dialogClosed' })}
              onConfirm={deleteChat}
            />
          </Modal>
        ) : null}
        {manageDialog === 'branch' && codeSpaceId ? (
          <BranchPickerModal
            spaceId={codeSpaceId}
            chatId={chat.id}
            branch={branch}
            onClose={() => sendDispatch({ type: 'dialogClosed' })}
            onSwitched={(name) => {
              setBranchOverride(name);
              bumpCheckout();
            }}
          />
        ) : null}
      </div>
    </FileLinkProvider>
  );
}

function EmptyState({
  hasModel,
  temporary,
  agents,
}: {
  hasModel: boolean;
  temporary: boolean;
  /** Agents in chat: suggest the person's agents by name; null where they are not offered. */
  agents: { spaceId: string | null; onAsk: (agent: AskableAgent) => void } | null;
}) {
  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center text-sm text-gray-500">
      {hasModel && temporary ? (
        <>
          <p className="text-base font-medium text-gray-700 dark:text-gray-300">Temporary chat</p>
          <p className="mt-2">
            This chat doesn’t read or save your memories, and it is deleted 24 hours after its last
            activity. It still uses your own access to the organization’s tools.
          </p>
        </>
      ) : hasModel ? (
        <>
          <p className="text-base font-medium text-gray-700 dark:text-gray-300">
            What are you working on?
          </p>
          <p className="mt-2">
            Ask about tickets, mail, documents or meetings. The assistant uses your own access to
            the organization's tools, and can read files you attach.
          </p>
          {agents ? <AgentsHint spaceId={agents.spaceId} onAsk={agents.onAsk} /> : null}
        </>
      ) : (
        <p>
          No model is configured for this organization yet. An administrator can add one under Bot
          models.
        </p>
      )}
    </div>
  );
}

export type { AttachmentView };
