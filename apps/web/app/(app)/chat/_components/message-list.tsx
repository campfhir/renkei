'use client';

/**
 * The messages, rendered as a person expects to read them: a prompt, then
 * the reply. A reply is read across every assistant row of its turn as
 * one sequence of blocks; text is Markdown, and every run of thinking and
 * tool calls between texts folds into ONE collapsed "worked" span, so a
 * reply that called ten tools reads as a line, not a wall. Inside the
 * span the steps are listed in order, each tool call folded again with
 * its result under it. The tool_results rows the runner stores are not
 * shown on their own; each result is looked up by id and shown under the
 * call that made it. A cursor marks the streaming end.
 *
 * Two kinds of call are NOT folded away. A milestone — a commit, a push,
 * anything said to the repository's git host (lib/code/milestones.ts) — is lifted out of
 * the run as a card of its own, in order, with the tool's own first line
 * and link, so the calls a person is waiting for never hide under "12
 * tool calls"; a commit's card opens its diff in the Changes panel. And
 * auto mode's `task_complete` reads as the task's end. Auto mode's nudge
 * rows (kind 'nudge', the runner telling the model to carry on) show as
 * a small note between replies, never as the person's bubble.
 *
 * What all of that says and decides — turns, call states, fold lines,
 * the cards' words, Copy's choices, the permission card's buttons, when
 * the reader is at the bottom — is message-list.model.ts's, tested in
 * message-list.model.test.ts. This file renders it and keeps the
 * scroller (stick-to-bottom while pinned, through a ResizeObserver), the
 * clipboard and the timers.
 */

import AgentAskCard from './agent-ask-card';
import type { AskableAgent } from '@/lib/chat/agent-ask-view';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Icon, ICONS } from '@/components/icons';
import ExternalLink from '@/components/external-link';
import LocalTime from '@/components/local-time';
import type { CompactionProgress, SubagentProgress } from '@/lib/chat/stream-events';
import { segment, type Segment, type ToolResult, type WorkStep } from '@/lib/chat/segment';
import { briefingCarried, promptText } from '@/lib/chat/copy-text';
import { imageArtifactFor } from '@/lib/chat/image-artifact';
import type {
  AttachmentView,
  ChatBlock,
  ChatMessageView,
  PendingToolPermission,
  ToolPermissionDecision,
  TurnView,
} from '@/lib/chat/views';
import type { WidgetModelContextOutcome } from '@/lib/chat/widget-tools';
import { diffTotals, parseUnifiedDiff, splitDiffResult } from '@/lib/code/diff';
import { formatDurationMs } from '@/lib/duration';
import { useElapsedMs } from './use-elapsed';
import { usePageSize } from './use-page-size';
import { useSubagentRun } from './use-subagent-run';
import { scriptStepsView } from '@/lib/script-steps.model';
import Modal from '@/components/modal';
import { EXECUTE_TOOLS_TOOL } from '@/lib/chat/subagent-tools';
import {
  canStop,
  latestFirst,
  showsStop,
  stopLabel,
  toolCallsOf,
  turnsOf,
} from './subagent-modal.model';
import { parseNote } from '@/lib/code/note-text';
import type { MilestoneState } from '@/lib/code/milestones';
import {
  askedCall as findAskedCall,
  callInputText,
  callLine as callLineOf,
  cardState,
  compactionView,
  COPIED_MS,
  copyMenu,
  copyReducer,
  foldCallState,
  groupTurns,
  initialCopyState,
  initialPermissionCardState,
  placedArtifacts,
  isAtBottom,
  jumpAnchor,
  jumpOffer,
  laterProgress,
  listenState,
  milestoneCardView,
  openCallsOfLatestRow,
  permissionButtons,
  permissionCardReducer,
  permissionCardText,
  progressOf,
  type PermissionGlyph,
  replyCopies,
  replyEndNote,
  replyTextCount,
  resultRowsById,
  resultsById,
  showsReplyActions,
  subagentCardView,
  toolIconFor,
  turnErrorLine,
  wakeNoteView,
  workFoldView,
  type Call,
  type CallLine,
  type CopyChoice,
  type JumpOffer,
  type MilestoneCardView,
} from './message-list.model';
import DiffView, { Counts } from '../../code/_components/diff-view';
import AttachmentChip from './attachment-chip';
import ArtifactInline from './artifact-inline';
import CodePane from './code-pane';
import { isRecord } from '@renkei/guards';
import ListenButton from './listen-button';
import ReplyRating from './reply-rating';
import { ratedReply, ratingsByTurn, type Thumb } from './reply-rating.model';
import Markdown from './markdown';
import ImageCard from './image-card';
import MockupCard from './mockup-card';
import AskFormCard from './ask-form-card';
import ConnectorOfferCard from './connector-offer-card';
import { isAskFormAnswers } from '@/lib/chat/ask-form';
import { formLaterOf, type AskFormLater } from './ask-form-card.model';
import WidgetCard from './widget-card';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { Button, buttonClass, insetClass, menuClass, menuItemClass, useMenu } from '@renkei/ui';
import { decideAllBar, decideAllReducer, initialDecideAll, pressFor } from './decide-all.model';

/** A call's line as the model words it: a sentence, or a verb and the tool's name. */
function CallLineText({ line, name }: { line: CallLine; name: string }) {
  if (line.kind === 'sentence') return <span className="font-medium">{line.text}</span>;
  return (
    <>
      {/* The trailing space is not drawn in a flex row; it keeps the line's text reading as words. */}
      {line.verb ? <span className="shrink-0">{line.verb}</span> : null}
      <span
        className={`min-w-0 truncate font-medium ${line.code ? 'font-mono text-[0.75rem]' : ''}`}
        title={line.code ? `${name}: ${line.label}` : name}
      >
        {line.label}
      </span>
      {line.subject ? (
        <span className="min-w-0 truncate text-gray-400" title={line.subject} data-call-subject>
          · {line.subject}
        </span>
      ) : null}
    </>
  );
}

function callLine(name: string, state: MilestoneState, input: unknown): ReactNode {
  return <CallLineText line={callLineOf(name, state, input)} name={name} />;
}

/**
 * The ask a running turn is parked behind, and what this reader may do
 * about it: the owner answers; anyone else watches.
 */
export interface PermissionPrompt {
  pending: PendingToolPermission;
  canDecide: boolean;
  onDecide: (toolUseId: string, decision: ToolPermissionDecision) => Promise<string | null>;
}

/** What the owner may do to a prompt of theirs while nothing is running. */
export interface PromptActions {
  onResend: (message: ChatMessageView) => void;
  onEdit: (message: ChatMessageView) => void;
}

/** What a code space's chat can do from a milestone card. */
export interface CodeActions {
  /** Open the Changes panel on this commit's diff; absent where there is none (a local chat). */
  onShowCommit?: ((sha: string) => void) | null;
  /** Open a file in the code pane — the Open link on a tool result's diff. Absent when the pane is not there. */
  onOpenFile?: ((path: string) => void) | null;
}

/** Reading a reply aloud, when the org has a voice service. */
export interface ReplySpeech {
  /** The turn whose reply is playing right now, if any. */
  playingKey: string | null;
  /** That playback is held, to be resumed. */
  paused: boolean;
  onListen: (key: string, markdown: string) => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}

/** How far under the thread's top edge a new message's first line is put when jumped to. */
const JUMP_MARGIN_PX = 12;

export default function MessageList({
  chatId,
  messages,
  pendingToolCalls,
  running,
  turn,
  compaction,
  empty,
  promptActions,
  speech = null,
  permission = null,
  code = null,
  subagents = {},
  onShowSubagent = null,
  canStopSubagents = false,
  onWidgetDecision = null,
  onAnswerForm = null,
  onToolsetSwitched = null,
  onAskFromMockup = null,
  onReplyToAgent = null,
  artifacts = [],
  overlay = null,
  footRef,
}: {
  chatId: string;
  messages: ChatMessageView[];
  pendingToolCalls: string[];
  running: boolean;
  turn: TurnView | null;
  compaction: CompactionProgress | null;
  empty: ReactNode;
  promptActions: PromptActions | null;
  speech?: ReplySpeech | null;
  /** The tool call the running turn is waiting on, shown inline in that reply. */
  permission?: PermissionPrompt | null;
  /** In a code space's chat: what a milestone card can open. */
  code?: CodeActions | null;
  /** Sub-agents' live state by delegating call (subagentsShown, message-list.model.ts). */
  subagents?: Record<string, SubagentProgress>;
  /** Open a sub-agent's run — progress, report, transcript — by its delegating call. */
  onShowSubagent?: ((toolUseId: string) => void) | null;
  /** The chat's owner may stop a tool script from its card; a viewer only reads. */
  canStopSubagents?: boolean;
  /** "Reply to …" on an agent's card: address the composer to it; null when the person cannot send. */
  onReplyToAgent?: ((agent: AskableAgent) => void) | null;
  /** A card's decision or failure landed (widget-card.tsx, mockup-card.tsx): the note and the turn. */
  onWidgetDecision?: ((outcome: WidgetModelContextOutcome) => void) | null;
  /** Send a form's answers as the person's next message (chat_ask_form); null when they cannot send. */
  onAnswerForm?: ((text: string) => Promise<boolean>) | null;
  /** A connector card switched one on (connector-offer-card.tsx): the chat's own toolset now. */
  onToolsetSwitched?: ((connectors: string[]) => void) | null;
  /** A mockup or chart offered a follow-up question: it goes to the message box, unsent. */
  onAskFromMockup?: ((question: string) => void) | null;
  /** The chat's files tools produced; an image call finds its picture among them. */
  artifacts?: AttachmentView[];
  /**
   * Something floats over the foot of the thread (the background
   * indicator, background-activity.tsx): the thread ends with room for
   * it, so the last lines scroll clear, and "Jump to latest" is that
   * thing's to show — it sits where this one would.
   */
  overlay?: {
    onOffer: (offer: JumpOffer) => void;
    /** Given the way to the latest message, for the overlay's own press. */
    jump: RefObject<(() => void) | null>;
  } | null;
  /**
   * Given the element that ends the thread, after the last message: where
   * the composer draws its suggested prompts (composer.tsx's `suggestionsIn`).
   */
  footRef?: (element: HTMLDivElement | null) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const overlaid = overlay != null;

  // The person's own ratings of this chat's replies, read once: a thumb
  // they pressed before shows as pressed.
  const [ratings, setRatings] = useState<Map<string, Thumb>>(() => new Map());
  useEffect(() => {
    let current = true;
    fetch(`/api/reports/ratings?chatId=${encodeURIComponent(chatId)}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        if (current && isRecord(body)) setRatings(ratingsByTurn(body.ratings));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [chatId]);

  // How many passages the agent had written when the reader left the
  // bottom: one written since is a new message, and the way back goes to
  // its top (message-list.model.ts).
  const [leftAt, setLeftAt] = useState<number | null>(null);
  const written = useMemo(() => replyTextCount(messages), [messages]);
  const offer = jumpOffer(messages, leftAt);
  const anchor = jumpAnchor(messages, leftAt);

  const jumpToLatest = useCallback(() => {
    const element = scroller.current;
    const passage = anchor === null ? null : element?.querySelectorAll('[data-reply-text]')[anchor];
    if (element && passage) {
      // Its first line under the top edge. It has been shown now: what is
      // left to offer, if the reader is still short of the end, is the end.
      const top = passage.getBoundingClientRect().top - element.getBoundingClientRect().top;
      element.scrollTop += top - JUMP_MARGIN_PX;
      setLeftAt(written);
      return;
    }
    setPinned(true);
    setLeftAt(null);
    if (element) element.scrollTop = element.scrollHeight;
  }, [anchor, written]);
  const onOffer = overlay?.onOffer;
  const jump = overlay?.jump;
  useEffect(() => {
    onOffer?.(offer);
  }, [onOffer, offer]);
  useEffect(() => {
    if (!jump) return;
    jump.current = jumpToLatest;
    return () => {
      jump.current = null;
    };
  }, [jump, jumpToLatest]);

  // Follow the stream while the reader is at the bottom; stop following
  // the moment they scroll up, and offer a way back.
  useEffect(() => {
    const element = scroller.current;
    if (!element || !pinned) return;
    element.scrollTop = element.scrollHeight;
    // `overlaid`: the room left for the overlay is more to be at the bottom of.
  }, [messages, compaction, permission, pinned, overlaid]);

  // The box itself shrinks when a phone's keyboard opens (chat-frame.tsx),
  // and what is in it grows with no new message (a preview card sizing
  // itself to its content, an image loading): a reader at the bottom stays
  // at the bottom as it happens, rather than the next message jumping the
  // thread under them — and under a press on a card.
  useEffect(() => {
    const element = scroller.current;
    if (!element || !pinned || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, [pinned]);

  const results = useMemo(() => resultsById(messages), [messages]);
  // Which tool_results row answered each call: the file a call kept carries
  // that row's id, which is how its picture is found again (image-artifact.ts).
  const resultRows = useMemo(() => resultRowsById(messages), [messages]);

  const turns = useMemo(() => groupTurns(messages), [messages]);
  const lastTurnKey = turns.length > 0 ? turns[turns.length - 1].key : null;
  const turnError = turnErrorLine(turn);

  return (
    <div
      ref={scroller}
      data-chat-scroll
      onScroll={(event) => {
        const atBottom = isAtBottom(event.currentTarget);
        setPinned(atBottom);
        setLeftAt((left) => (atBottom ? null : (left ?? written)));
      }}
      className="@container relative min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-4"
    >
      {turns.length === 0 ? empty : null}
      {/* Room at the foot for the background pill, which is taller where
          the thread is narrow (background-activity.tsx). */}
      <div className={`mx-auto flex max-w-3xl flex-col gap-5 ${overlaid ? 'pb-13 @md:pb-10' : ''}`}>
        {turns.map((group, groupIndex) => (
          <div key={group.key} className="flex flex-col gap-5">
            {group.prompts
              // A form's answers went to the model as a message; the form's card, collapsed,
              // is where the person sees them, not a bubble of their own.
              .filter((message) => !isAskFormAnswers(messageText(message)))
              .map((message) => (
                <UserMessage key={message.id} message={message} actions={promptActions} />
              ))}
            {group.replies.length > 0 ? (
              <Reply
                chatId={chatId}
                messages={group.replies}
                prompts={group.prompts}
                results={results}
                pendingToolCalls={pendingToolCalls}
                streaming={running && group.key === lastTurnKey}
                speech={speech}
                speechKey={group.key}
                rated={ratings.get(group.key) ?? null}
                permission={running && group.key === lastTurnKey ? permission : null}
                code={code}
                subagents={subagents}
                onShowSubagent={onShowSubagent}
                canStopSubagents={canStopSubagents}
                onReplyToAgent={onReplyToAgent}
                onWidgetDecision={onWidgetDecision}
                onAnswerForm={onAnswerForm}
                onToolsetSwitched={onToolsetSwitched}
                onAskFromMockup={onAskFromMockup}
                formLater={formLaterOf(promptTexts(turns[groupIndex + 1]))}
                artifacts={artifacts}
                resultRows={resultRows}
              />
            ) : null}
          </div>
        ))}
        {turnError ? <p className="text-xs text-gray-500">{turnError}</p> : null}
        {compaction ? <CompactionCard progress={compaction} /> : null}
        {/* Empty, it takes no room and no gap. */}
        {footRef ? <div ref={footRef} className="empty:hidden" /> : null}
      </div>
      {offer !== 'none' && !overlaid ? (
        <button
          type="button"
          data-jump={offer}
          onClick={jumpToLatest}
          className="sticky bottom-2 left-1/2 flex w-fit -translate-x-1/2 items-center gap-1.5 rounded-full border border-gray-300 bg-white px-3 py-1 text-xs shadow dark:border-gray-700 dark:bg-gray-900"
        >
          {offer === 'message' ? (
            <Icon path={ICONS.chat} className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          ) : null}
          {offer === 'message' ? 'New message' : 'Jump to latest'}
        </button>
      ) : null}
    </div>
  );
}

export type { ToolResult, Segment, WorkStep };

/**
 * One inline card for whatever compaction is doing right now — a
 * dedicated compaction turn (/compact, or asked for in chat) or the
 * chat_compact tool running inside an ordinary reply. Left in place after
 * it finishes (status 'done'/'failed') as a small record, rather than
 * disappearing the moment the turn ends.
 */
function CompactionCard({ progress }: { progress: CompactionProgress }) {
  const { status } = progress;
  const { label, percent: pct } = compactionView(progress);
  return (
    <div className="flex max-w-md items-start gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600 dark:border-gray-800 dark:bg-gray-900/60 dark:text-gray-400">
      <Icon
        path={ICONS.package}
        className={`mt-0.5 h-4 w-4 shrink-0 ${
          status === 'running'
            ? 'text-blue-500'
            : status === 'failed'
              ? 'text-red-500'
              : 'text-gray-400'
        }`}
      />
      <div className="min-w-0 flex-1">
        <p>{label}</p>
        {status === 'running' ? (
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800">
            <div
              className={`h-full rounded-full bg-blue-500 ${pct === null ? 'chat-compact-indeterminate w-1/3' : 'transition-[width]'}`}
              style={pct !== null ? { width: `${pct}%` } : undefined}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Over a message sent from Home: its briefing went to the assistant with
 * it. The person did not type that and it is not shown as their words, so
 * it is said, the way a tool call is, and opens to what was sent.
 */
function BriefingCarried({ briefing }: { briefing: { written: string | null; text: string } }) {
  return (
    <details className="chat-fold max-w-[85%]">
      <summary title="The briefing on your Home page was given to the assistant with this message.">
        <Icon path={ICONS.home} className="h-3.5 w-3.5" />
        Your Home briefing was included
        <Icon path={ICONS.chevron} className="chat-fold-chevron h-3.5 w-3.5 text-gray-400" />
      </summary>
      <div className="text-gray-600 dark:text-gray-400">
        <p className="text-xs">
          What the assistant was given beside your words
          {briefing.written ? (
            <>
              , as it was written <LocalTime at={briefing.written} />
            </>
          ) : null}
          .
        </p>
        <p className="mt-2 whitespace-pre-wrap break-words">{briefing.text}</p>
      </div>
    </details>
  );
}

function UserMessage({
  message,
  actions,
}: {
  message: ChatMessageView;
  actions: PromptActions | null;
}) {
  // The attachment excerpts ride inside the prompt for the model; the
  // person sees the chips instead.
  const text = promptText(message);
  const briefing = briefingCarried(message);
  return (
    <div className="group flex flex-col items-end">
      {briefing ? <BriefingCarried briefing={briefing} /> : null}
      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-blue-600 px-4 py-2.5 text-sm text-white">
        <Markdown text={text} variant="user" />
        {message.attachments.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {message.attachments.map((attachment) => (
              <AttachmentChip key={attachment.id} attachment={attachment} />
            ))}
          </div>
        ) : null}
      </div>
      {actions ? (
        // Shown on hover where there is a pointer to hover with; always on
        // a touch screen, where there is not.
        <div className="mt-1 flex gap-1 text-xs text-gray-500 transition-opacity lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100">
          <button
            type="button"
            onClick={() => actions.onEdit(message)}
            className="flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-gray-100 hover:text-gray-800 dark:hover:bg-gray-900 dark:hover:text-gray-200"
          >
            <Icon path={ICONS.pencil} className="h-3.5 w-3.5" />
            Edit
          </button>
          <button
            type="button"
            onClick={() => actions.onResend(message)}
            className="flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-gray-100 hover:text-gray-800 dark:hover:bg-gray-900 dark:hover:text-gray-200"
          >
            <Icon path={ICONS.loop} className="h-3.5 w-3.5" />
            Resend
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The reply's Copy: the prose alone, which is what most people copy a
 * reply for. A chevron beside it offers the fuller copies
 * (message-list.model.ts's `replyCopies`) one click further, so they
 * never get in the way of the plain copy. The clipboard and the timer
 * that takes "Copied" away are here; the state is the model's.
 */
function CopyButton({ text, more }: { text: string; more: CopyChoice[] }) {
  const [state, dispatch] = useReducer(copyReducer, initialCopyState);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  const copy = useCallback((value: string) => {
    if (!value) return;
    void navigator.clipboard?.writeText(value).then(() => {
      dispatch({ type: 'copied' });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => dispatch({ type: 'copied-expired' }), COPIED_MS);
    });
  }, []);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => dispatch({ type: 'close-menu' }), []);
  useMenu(state.menuOpen, ref, close);
  const menu = copyMenu(text, more);
  return (
    <div ref={ref} className="relative flex items-center">
      <button
        type="button"
        onClick={() => copy(text)}
        className="flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-gray-100 hover:text-gray-800 dark:hover:bg-gray-900 dark:hover:text-gray-200"
      >
        <Icon path={state.copied ? ICONS.check : ICONS.copy} className="h-3.5 w-3.5" />
        {state.copied ? 'Copied' : 'Copy'}
      </button>
      {menu.length > 0 ? (
        <>
          <button
            type="button"
            onClick={() => dispatch({ type: 'toggle-menu' })}
            aria-haspopup="menu"
            aria-expanded={state.menuOpen}
            aria-label="More copy options"
            className="rounded-md px-0.5 py-0.5 hover:bg-gray-100 hover:text-gray-800 dark:hover:bg-gray-900 dark:hover:text-gray-200"
          >
            <Icon path={ICONS.chevron} className="h-3.5 w-3.5 rotate-90" />
          </button>
          {state.menuOpen ? (
            // Opens upward: the row sits at the foot of a reply, often the
            // last thing above the composer.
            <div
              role="menu"
              className={`${menuClass()} absolute bottom-full left-0 z-40 mb-1 w-56 p-1 text-sm text-gray-700 dark:text-gray-300`}
            >
              {menu.map((choice) => (
                <button
                  key={choice.label}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    dispatch({ type: 'picked' });
                    copy(choice.text);
                  }}
                  className={`${menuItemClass()} block w-full`}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Reply({
  chatId,
  messages,
  prompts,
  results,
  pendingToolCalls,
  streaming,
  speech,
  speechKey,
  rated,
  permission,
  code,
  subagents,
  onShowSubagent,
  canStopSubagents,
  onReplyToAgent,
  onWidgetDecision,
  onAnswerForm,
  onToolsetSwitched,
  onAskFromMockup,
  formLater,
  artifacts,
  resultRows,
}: {
  chatId: string;
  messages: ChatMessageView[];
  /** The turn's prompt rows, for Copy with context. */
  prompts: ChatMessageView[];
  results: Map<string, ToolResult>;
  pendingToolCalls: string[];
  streaming: boolean;
  speech: ReplySpeech | null;
  speechKey: string;
  /** The person's own earlier rating of this reply, once read. */
  rated: Thumb | null;
  permission: PermissionPrompt | null;
  code: CodeActions | null;
  subagents: Record<string, SubagentProgress>;
  onShowSubagent: ((toolUseId: string) => void) | null;
  canStopSubagents: boolean;
  onReplyToAgent: ((agent: AskableAgent) => void) | null;
  onWidgetDecision: ((outcome: WidgetModelContextOutcome) => void) | null;
  onAnswerForm: ((text: string) => Promise<boolean>) | null;
  onToolsetSwitched: ((connectors: string[]) => void) | null;
  onAskFromMockup: ((question: string) => void) | null;
  /** What came after this reply's forms in the thread. */
  formLater: AskFormLater;
  artifacts: AttachmentView[];
  resultRows: Map<string, string>;
}) {
  // Milestone cards are a code space's: `code` is there exactly then.
  const codeSpace = code !== null;
  const segments = useMemo(
    () => segment(messages, results, { codeSpace }),
    [messages, results, codeSpace]
  );
  // The call the ask is about, for the card to show its input.
  const askedCall = useMemo(
    () => (permission ? findAskedCall(messages, permission.pending.toolUseId) : null),
    [messages, permission]
  );
  const { text: copyText, more: moreCopies } = useMemo(
    () => replyCopies(segments, prompts),
    [segments, prompts]
  );
  // The calls of the latest tool-calling row still open: in flight while
  // the turn runs, whatever a snapshot did to `pendingToolCalls`.
  const inFlight = useMemo(() => openCallsOfLatestRow(messages, results), [messages, results]);
  const placed = useMemo(
    () => placedArtifacts(messages, segments, artifacts, resultRows),
    [messages, segments, artifacts, resultRows]
  );
  const last = messages[messages.length - 1];
  const lastIndex = segments.length - 1;
  const endNote = replyEndNote(last);
  // The reply's preview cards, decided together from the bar under the
  // last of them (decide-all.model.ts). Only the chat's owner decides.
  const [deciding, decide] = useReducer(decideAllReducer, initialDecideAll);
  const cardOrder = useMemo(
    () => segments.flatMap((part) => (part.kind === 'widget' ? [part.step.block.id] : [])),
    [segments]
  );
  const lastCard = segments.findLastIndex((part) => part.kind === 'widget');
  const onDeciding = useCallback(
    (id: string, event: 'decidable' | 'decided' | 'settled') => decide({ type: event, id }),
    []
  );
  const allBar = onWidgetDecision ? decideAllBar(deciding, cardOrder) : null;
  const waitingOn = permission?.pending.toolUseId ?? null;
  const stateOf = (step: Call, tail: boolean) =>
    cardState(step, { waitingOn, pendingToolCalls, live: tail, streaming, inFlight });
  const files = (list: AttachmentView[]) =>
    list.map((artifact) => (
      <ArtifactInline key={artifact.id} artifact={artifact} onAsk={onAskFromMockup ?? undefined} />
    ));
  const partOf = (part: Segment, index: number) => {
    const tail = streaming && index === lastIndex;
    switch (part.kind) {
      case 'text':
        return (
          <div key={index} data-reply-text>
            <Markdown text={part.text} />
            {tail ? <Cursor /> : null}
          </div>
        );
      case 'note':
        return (
          <p key={index} className="text-xs text-gray-400">
            {part.text}
          </p>
        );
      case 'nudge':
        return <NudgeNote key={index} text={part.text} />;
      case 'person':
        return <PersonNote key={index} text={part.text} onOpenFile={code?.onOpenFile ?? null} />;
      case 'agent': {
        const step = part.step;
        return (
          <AgentAskCard
            key={step.block.id}
            chatId={chatId}
            toolUseId={step.block.id}
            call={{
              name: step.block.name,
              state: stateOf(step, tail),
              input: step.block.input,
              result: step.result,
            }}
            onReply={onReplyToAgent}
          />
        );
      }
      case 'subagent': {
        const step = part.step;
        if (step.block.name === EXECUTE_TOOLS_TOOL) {
          return (
            <ScriptCard
              key={step.block.id}
              chatId={chatId}
              step={step}
              state={stateOf(step, tail)}
              progress={subagents[step.block.id] ?? null}
              isOwner={canStopSubagents}
            />
          );
        }
        return (
          <SubagentCard
            key={step.block.id}
            chatId={chatId}
            step={step}
            state={stateOf(step, tail)}
            progress={subagents[step.block.id] ?? null}
            onShow={onShowSubagent}
            isOwner={canStopSubagents}
          />
        );
      }
      case 'milestone': {
        const step = part.step;
        return (
          <MilestoneCard key={step.block.id} step={step} state={stateOf(step, tail)} code={code} />
        );
      }
      case 'image': {
        // Same states as a sub-agent's card: asked, running, done, failed.
        const step = part.step;
        return (
          <ImageCard
            key={step.block.id}
            call={step.block}
            result={step.result}
            state={stateOf(step, tail)}
            image={imageArtifactFor(
              step.block.id,
              resultRows,
              artifacts,
              step.result?.content ?? ''
            )}
          />
        );
      }
      case 'form':
        return (
          <AskFormCard
            key={part.step.block.id}
            request={part.request}
            later={formLater}
            onAnswer={onAnswerForm}
          />
        );
      case 'connectors':
        return (
          <ConnectorOfferCard
            key={part.step.block.id}
            chatId={chatId}
            request={part.request}
            waiting={formLater.kind === 'none'}
            onContinue={onAnswerForm}
            onSwitched={onToolsetSwitched ?? undefined}
          />
        );
      case 'mockup':
        return (
          <MockupCard
            key={part.step.block.id}
            chatId={chatId}
            toolUseId={part.step.block.id}
            request={part.request}
            onAsk={onAskFromMockup ?? undefined}
            onCardFailed={onWidgetDecision ?? undefined}
          />
        );
      case 'widget': {
        // segment() only ever routes a call here once its result has
        // arrived with a uiResourceUri — never pending, so there is
        // always a resourceUri to hand the card.
        const result = part.step.result;
        const resourceUri = result?.uiResourceUri;
        return result && resourceUri ? (
          <WidgetCard
            key={part.step.block.id}
            chatId={chatId}
            toolUseId={part.step.block.id}
            resourceUri={resourceUri}
            toolInput={part.step.block.input}
            result={result}
            onModelContext={onWidgetDecision}
            press={pressFor(deciding, part.step.block.id)}
            onDeciding={onDeciding}
          />
        ) : null;
      }
      case 'work':
        return (
          <WorkFold
            key={index}
            steps={part.steps}
            modelMs={part.modelMs}
            pendingToolCalls={pendingToolCalls}
            live={tail}
            waitingOn={waitingOn}
            seed={`${speechKey}:${index}`}
            onOpenFile={code?.onOpenFile ?? null}
          />
        );
    }
  };
  return (
    <div className="group min-w-0 text-sm">
      {segments.map((part, index) => (
        // A file sits after the part of the reply whose call made it.
        <Fragment key={index}>
          {partOf(part, index)}
          {index === lastCard && allBar ? (
            <div
              data-decide-all
              className={`${insetClass()} my-2 flex max-w-md px-3 py-2 flex-wrap items-center justify-between gap-2`}
            >
              <span className="text-xs text-gray-500" aria-live="polite">
                {allBar.text}
              </span>
              {allBar.buttons ? (
                <span className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => decide({ type: 'start', decision: 'cancel', order: cardOrder })}
                  >
                    {allBar.buttons.decline}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => decide({ type: 'start', decision: 'confirm', order: cardOrder })}
                  >
                    {allBar.buttons.approve}
                  </Button>
                </span>
              ) : null}
            </div>
          ) : null}
          {files(placed.after.get(index) ?? [])}
        </Fragment>
      ))}
      {segments.length === 0 && streaming ? <Cursor /> : null}
      {files(placed.rest)}
      {permission ? <PermissionCard prompt={permission} call={askedCall} /> : null}
      {endNote ? (
        <p
          className={`mt-1 text-xs ${endNote.tone === 'error' ? 'text-red-600 dark:text-red-400' : 'text-gray-400'}`}
        >
          {endNote.text}
        </p>
      ) : null}
      {showsReplyActions(copyText, streaming) ? (
        // Shown on hover where there is a pointer to hover with; always on
        // a touch screen, where there is not.
        <div
          className={`mt-1 flex gap-1 text-xs text-gray-500 transition-opacity lg:group-focus-within:opacity-100 lg:group-hover:opacity-100 ${
            speech?.playingKey === speechKey ? '' : 'lg:opacity-0'
          }`}
        >
          <CopyButton text={copyText} more={moreCopies} />
          {speech ? (
            <ListenButton
              state={listenState(speech.playingKey, speech.paused, speechKey)}
              onListen={() => speech.onListen(speechKey, copyText)}
              onPause={speech.onPause}
              onResume={speech.onResume}
              onStop={speech.onStop}
            />
          ) : null}
          <ReplyRating
            reply={ratedReply({
              chatId,
              turnKey: speechKey,
              replies: messages,
              prompt: prompts.map(promptText).filter(Boolean).join('\n\n'),
              reply: copyText,
            })}
            rated={rated}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * One collapsed line for a run of thinking and tool calls. Shut by
 * default — the reply is what the person came for — but while the run is
 * still live the line itself says what is happening right now. A thinking
 * block with no text (a provider that signals thinking but returns none of
 * it, or one that has only just started) has nothing to unfold, so a run
 * made of nothing else is a plain line rather than an empty fold.
 */
function WorkFold({
  steps,
  modelMs = 0,
  pendingToolCalls,
  live,
  waitingOn,
  seed,
  onOpenFile = null,
}: {
  steps: WorkStep[];
  /** What picks this run's thinking word: the reply and the run's place in it. */
  seed: string;
  /** The model calls behind these steps, summed (segment.ts); 0 when unknown. */
  modelMs?: number;
  pendingToolCalls: string[];
  live: boolean;
  /** The tool_use id the turn is waiting on permission for, if any. */
  waitingOn: string | null;
  /** Open a changed file in the code pane, from a result's diff. */
  onOpenFile?: ((path: string) => void) | null;
}) {
  const context = { waitingOn, pendingToolCalls, live };
  const view = workFoldView(steps, { ...context, modelMs, seed });
  const isWaiting = (step: Call) => foldCallState(step, context) === 'waiting';
  const isPending = (step: Call) => foldCallState(step, context) === 'pending';
  const { shown, failed } = view;
  const label: ReactNode =
    view.label.kind === 'summary' ? (
      view.label.text
    ) : view.label.kind === 'waiting' ? (
      <CallLineText line={view.label.line} name={view.label.name} />
    ) : view.label.kind === 'pending' ? (
      <>
        <CallLineText line={view.label.line} name={view.label.name} />
        <span className="chat-dots" aria-hidden="true" />
      </>
    ) : (
      <>
        {view.label.word}
        <span className="chat-dots" aria-hidden="true" />
      </>
    );

  const icon = (
    <Icon path={view.icon === 'brain' ? ICONS.brain : ICONS.tool} className="h-3.5 w-3.5" />
  );

  if (!view.foldable) {
    return (
      <div className="chat-fold">
        <p className="chat-fold-static">
          {icon}
          {label}
        </p>
      </div>
    );
  }

  return (
    <details className={`chat-fold ${failed ? 'chat-fold-error' : ''}`}>
      <summary>
        {icon}
        {label}
        <Icon path={ICONS.chevron} className="chat-fold-chevron h-3.5 w-3.5 text-gray-400" />
      </summary>
      <StepList
        steps={shown}
        live={live}
        isPending={isPending}
        isWaiting={isWaiting}
        onOpenFile={onOpenFile}
      />
    </details>
  );
}

/**
 * The steps of a run in order — thinking as prose, each tool call folded
 * with its result (a diff rendered as one) — as the work fold lists
 * them, and as a sub-agent's transcript lists its own (subagent-modal.tsx).
 */
export function StepList({
  steps,
  live = false,
  isPending = () => false,
  isWaiting = () => false,
  onOpenFile = null,
}: {
  steps: WorkStep[];
  live?: boolean;
  isPending?: (step: Extract<WorkStep, { kind: 'call' }>) => boolean;
  isWaiting?: (step: Extract<WorkStep, { kind: 'call' }>) => boolean;
  /** Open a changed file in the code pane, from a result's diff. */
  onOpenFile?: ((path: string) => void) | null;
}) {
  const shown = steps;
  return (
    <ol className="space-y-2">
      {shown.map((step, index) => {
        switch (step.kind) {
          case 'thinking':
            return (
              <li
                key={index}
                className="whitespace-pre-wrap break-words text-gray-600 dark:text-gray-400"
              >
                {step.text}
                {live && index === shown.length - 1 ? <Cursor /> : null}
              </li>
            );
          case 'redacted':
            return (
              <li key={index} className="text-xs text-gray-400">
                (some reasoning was withheld by the model provider)
              </li>
            );
          case 'call': {
            const pending = isPending(step);
            const waiting = isWaiting(step);
            const args = callInputText(step.block);
            // A code tool that changed a file carries the file's diff,
            // fenced; it is shown as a diff, and its counts on the line.
            const split =
              step.result && !step.result.isError && step.block.name.startsWith('code_')
                ? splitDiffResult(step.result.content)
                : null;
            const counts = split?.diff ? diffTotals(parseUnifiedDiff(split.diff)) : null;
            return (
              // Under its own id: in a list with the latest on top, one a
              // person unfolded stays unfolded as others arrive above it.
              <li key={step.block.id}>
                <details className={`chat-fold ${step.result?.isError ? 'chat-fold-error' : ''}`}>
                  <summary>
                    <Icon path={ICONS[toolIconFor(step.block.name)]} className="h-3.5 w-3.5" />
                    {callLine(
                      step.block.name,
                      waiting
                        ? 'waiting'
                        : pending
                          ? 'pending'
                          : step.result?.isError
                            ? 'failed'
                            : 'done',
                      step.block.input
                    )}
                    {pending ? <span className="chat-dots" aria-hidden="true" /> : null}
                    {counts ? <Counts added={counts.added} deleted={counts.deleted} /> : null}
                    {step.result?.durationMs !== undefined ? (
                      <span className="text-xs text-gray-400" data-call-duration>
                        {formatDurationMs(step.result.durationMs)}
                      </span>
                    ) : null}
                    <Icon
                      path={ICONS.chevron}
                      className="chat-fold-chevron h-3.5 w-3.5 text-gray-400"
                    />
                  </summary>
                  <div className="space-y-2">
                    <div>
                      <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">
                        Input
                      </p>
                      <CodePane text={args} language="json" />
                    </div>
                    {step.result && split?.diff ? (
                      <>
                        <div>
                          <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">
                            Result
                          </p>
                          <CodePane text={split.text} />
                        </div>
                        <div>
                          <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">
                            Diff
                          </p>
                          <DiffView diff={split.diff} openAll onOpen={onOpenFile} />
                        </div>
                      </>
                    ) : step.result ? (
                      <div>
                        <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">
                          {step.result.isError ? 'Error' : 'Result'}
                        </p>
                        <CodePane text={step.result.content} />
                      </div>
                    ) : null}
                  </div>
                </details>
              </li>
            );
          }
        }
      })}
    </ol>
  );
}

/**
 * A sub-agent's tool calls as its card lists them: a line each, the
 * latest on top, a page at a time (latestFirst).
 */
function SubagentToolCalls({
  calls,
  running,
}: {
  calls: ReturnType<typeof toolCallsOf>;
  running: boolean;
}) {
  const [top, setTop] = useState<number | null>(null);
  const { shown, range, newer, older } = latestFirst(calls, top, usePageSize());
  return (
    <div className="space-y-2" data-subagent-calls>
      <StepList steps={shown} isPending={(step) => running && !step.result} />
      {range ? (
        <nav aria-label="Tool calls" className="flex items-center gap-2 text-xs">
          <button
            type="button"
            className={buttonClass('secondary', 'sm')}
            disabled={newer === undefined}
            onClick={() => newer !== undefined && setTop(newer)}
          >
            ← Newer
          </button>
          <button
            type="button"
            className={buttonClass('secondary', 'sm')}
            disabled={older === undefined}
            onClick={() => older !== undefined && setTop(older)}
          >
            Older →
          </button>
          <span className="text-gray-500 dark:text-gray-400">Tool calls {range}</span>
        </nav>
      ) : null}
    </div>
  );
}

/**
 * A qualifier on a card's folded line (a model, a branch): it shrinks to
 * nothing before the sentence beside it loses a letter.
 */
const GIVES_WAY = 'min-w-0 shrink-[99] truncate';

/**
 * Stop, in a run's details: where a helper bot or a script is ended by
 * hand, with why it was not when it was not. The thread's own line stays
 * a line.
 */
function RunStop({
  following,
  isOwner,
  script,
}: {
  following: ReturnType<typeof useSubagentRun>;
  isOwner: boolean;
  script: boolean;
}) {
  if (!showsStop(following.state, isOwner) && !following.state.stopError) return null;
  return (
    <div className="flex flex-col items-end gap-1">
      {showsStop(following.state, isOwner) ? (
        <button
          type="button"
          className={`${buttonClass('danger', 'sm')} shrink-0`}
          data-run-stop
          onClick={() => void following.stop()}
          disabled={!canStop(following.state, isOwner)}
        >
          {stopLabel(following.state, script)}
        </button>
      ) : null}
    </div>
  );
}

/**
 * A helper bot's line in the thread: what it was sent to do and how far
 * it is while it works (what it last reached for, its step, how long),
 * and its report's first line once it is back — the one thing the chat's
 * own context ever holds of it. Details opens the rest: the task, its
 * latest tool calls as it makes them, the report, and Stop while it
 * works. The whole transcript opens from there (subagent-modal.tsx); it
 * is kept, not thrown away, but never fed back to the model.
 */
function SubagentCard({
  chatId,
  step,
  state,
  progress: told,
  onShow,
  isOwner,
}: {
  chatId: string;
  step: Extract<WorkStep, { kind: 'call' }>;
  state: MilestoneState;
  progress: SubagentProgress | null;
  /** Open the run's transcript; absent where the thread cannot show one. */
  onShow: ((toolUseId: string) => void) | null;
  /** The chat's owner, who may stop a run. */
  isOwner: boolean;
}) {
  const [open, setOpen] = useState(false);
  const following = useSubagentRun({
    chatId,
    toolUseId: step.block.id,
    notStarted: state === 'pending',
    isOwner,
    // A call still waiting for permission has no run to read.
    enabled: open && onShow !== null && state !== 'waiting',
  });
  const { run, queued } = following.state;
  const progress = laterProgress(told, run ? progressOf(run) : null);
  // How long it has been (or was) at work: ticks while it runs, and keeps
  // its total once it ends.
  const elapsedMs = useElapsedMs(
    progress?.startedAt ?? null,
    progress?.finishedAt ?? null,
    progress?.status === 'running'
  );
  const elapsed = elapsedMs === null ? null : formatDurationMs(elapsedMs);
  const view = subagentCardView(step, state, progress, elapsed);
  const calls = useMemo(() => toolCallsOf(run ? turnsOf(run.transcript) : []), [run]);
  const { task, instructions, readOnly, model, sentence, live, inline } = view;
  const failed = state === 'failed';
  return (
    <div className={`chat-fold ${failed ? 'chat-fold-error' : ''}`} data-subagent>
      <div className="chat-fold-static">
        <Icon
          path={ICONS.subagent}
          className={`h-3.5 w-3.5 shrink-0 ${failed ? 'text-red-500' : 'text-indigo-500 dark:text-indigo-400'}`}
        />
        {/* In a narrow thread (a phone, or beside the code pane) the line
            gives way instead of widening the thread: the model's name and
            "read-only" first, the sentence last. */}
        <span className="min-w-0 truncate" title={step.block.name}>
          {sentence}
        </span>
        {state === 'pending' ? <span className="chat-dots shrink-0" aria-hidden="true" /> : null}
        {readOnly ? <span className={`${GIVES_WAY} text-gray-400`}>read-only</span> : null}
        {model ? (
          <span className={`${GIVES_WAY} text-gray-400`} title={model} data-subagent-model>
            on {model}
          </span>
        ) : null}
        {inline ? (
          // Its clock reads the time: a second may pass between the server's
          // drawing of it and the browser's.
          <span
            className="min-w-0 flex-1 truncate text-gray-400"
            data-subagent-line
            suppressHydrationWarning
          >
            · {inline}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <button
          type="button"
          className={`${buttonClass('quiet', 'sm')} shrink-0`}
          data-subagent-details
          onClick={() => setOpen(true)}
        >
          Details
        </button>
      </div>
      {open ? (
        <Modal
          title={sentence}
          subtitle={
            [readOnly ? 'read-only' : null, model ? `on ${model}` : null]
              .filter(Boolean)
              .join(' · ') || undefined
          }
          size="lg"
          onClose={() => setOpen(false)}
        >
          <div className="space-y-4 text-sm" data-subagent-dialog>
            <div className="flex items-start gap-3">
              <p className="min-w-0 flex-1 text-gray-600 dark:text-gray-400">
                {live ? (
                  <>
                    {view.liveCounts}
                    {elapsed ? (
                      <>
                        {' '}
                        · <span data-subagent-elapsed>{elapsed}</span> running
                      </>
                    ) : null}
                    {view.lastTool ? ` · ${view.lastTool}` : ''}
                  </>
                ) : elapsed ? (
                  <>
                    Ran for <span data-subagent-elapsed>{elapsed}</span>
                  </>
                ) : null}
              </p>
              <RunStop following={following} isOwner={isOwner} script={false} />
            </div>
            {task ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">Task</p>
                <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words">{task}</p>
              </div>
            ) : null}
            {instructions ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">
                  Instructions
                </p>
                <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words">
                  {instructions}
                </p>
              </div>
            ) : null}
            {calls.length > 0 ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">
                  Tool calls, latest first
                </p>
                <SubagentToolCalls calls={calls} running={run?.status === 'running'} />
              </div>
            ) : queued || run?.status === 'running' ? (
              <p className="text-gray-500 dark:text-gray-400">
                {queued
                  ? 'Waiting to start: it runs after the call before it.'
                  : 'No tool calls yet.'}
              </p>
            ) : null}
            {step.result ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">
                  {view.resultLabel}
                </p>
                <CodePane text={step.result.content} />
              </div>
            ) : null}
            {view.resultLabel === 'Sent off' && run?.report ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">Report</p>
                <CodePane text={run.report} />
              </div>
            ) : null}
            {onShow && view.transcriptLabel !== null ? (
              <button
                type="button"
                onClick={() => {
                  // One dialog at a time: the transcript takes this one's place.
                  setOpen(false);
                  onShow(step.block.id);
                }}
                className={`${buttonClass('secondary', 'sm')} flex items-center gap-1`}
              >
                <Icon path={ICONS.history} className="h-3.5 w-3.5" />
                {view.transcriptLabel}
              </button>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/** The mark beside a script's step: working, done, cut off or failed. */
const STEP_MARK: Record<'working' | 'done' | 'failed' | 'kept', string> = {
  working: 'bg-blue-500',
  done: 'bg-green-500',
  kept: 'bg-green-500',
  failed: 'bg-red-500',
};

/**
 * A tool script's line in the thread (lib/chat/execute-tools.ts): not a
 * helper bot's card, because nothing here thinks — a program is working
 * through steps. The line says what for and where it is (the step it is
 * in, how many are done). Everything else — each step, the calls it
 * made, what came back, the program, and Stop while it works — is a
 * dialog away, for whoever wants to look.
 */
function ScriptCard({
  chatId,
  step,
  state,
  progress: told,
  isOwner,
}: {
  chatId: string;
  step: Extract<WorkStep, { kind: 'call' }>;
  state: MilestoneState;
  progress: SubagentProgress | null;
  /** The chat's owner, who may stop it. */
  isOwner: boolean;
}) {
  const [open, setOpen] = useState(false);
  const working = told?.status === 'running' || state === 'pending';
  const following = useSubagentRun({
    chatId,
    toolUseId: step.block.id,
    notStarted: state === 'pending',
    isOwner,
    // Read while it works (its steps are the line) and while it is looked at.
    enabled: state !== 'waiting' && (open || working),
  });
  const { run } = following.state;
  const progress = laterProgress(told, run ? progressOf(run) : null);
  const elapsedMs = useElapsedMs(
    progress?.startedAt ?? null,
    progress?.finishedAt ?? null,
    progress?.status === 'running'
  );
  const elapsed = elapsedMs === null ? null : formatDurationMs(elapsedMs);
  const view = subagentCardView(step, state, progress, elapsed);
  const steps = scriptStepsView(run?.script, view.running);
  const calls = useMemo(() => toolCallsOf(run ? turnsOf(run.transcript) : []), [run]);
  const failed = state === 'failed';
  const detail = view.running && steps.line ? steps.line : view.inline;
  return (
    <div className={`chat-fold ${failed ? 'chat-fold-error' : ''}`} data-tool-script-card>
      <div className="chat-fold-static">
        <Icon
          path={ICONS.steps}
          className={`h-3.5 w-3.5 shrink-0 ${failed ? 'text-red-500' : 'text-purple-600 dark:text-purple-400'}`}
        />
        <span className="min-w-0 truncate">{view.sentence}</span>
        {view.running ? <span className="chat-dots shrink-0" aria-hidden="true" /> : null}
        {detail ? (
          // Its clock reads the time: a second may pass between the server's
          // drawing of it and the browser's.
          <span
            className="min-w-0 flex-1 truncate text-gray-400"
            data-tool-script-line
            suppressHydrationWarning
          >
            · {detail}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <button
          type="button"
          className={`${buttonClass('quiet', 'sm')} shrink-0`}
          data-tool-script-details
          onClick={() => setOpen(true)}
        >
          Details
        </button>
      </div>
      {open ? (
        <Modal
          title={view.sentence}
          subtitle={view.task || undefined}
          size="lg"
          onClose={() => setOpen(false)}
        >
          <div className="space-y-4 text-sm" data-tool-script-dialog>
            <div className="flex items-start gap-3">
              <p className="min-w-0 flex-1 text-gray-600 dark:text-gray-400">
                {[
                  steps.line,
                  progress && progress.toolCalls > 0
                    ? `${progress.toolCalls} tool call${progress.toolCalls === 1 ? '' : 's'}`
                    : null,
                  elapsed ? (view.running ? `${elapsed} so far` : `ran for ${elapsed}`) : null,
                  view.taskRef ? `task ${view.taskRef}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <RunStop following={following} isOwner={isOwner} script />
            </div>
            {steps.rows.length > 0 ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">Steps</p>
                <ol className="space-y-1" data-tool-script-steps>
                  {steps.rows.map((row, index) => (
                    <li key={index} className="flex items-baseline gap-2" data-state={row.state}>
                      <span
                        className={`h-2 w-2 shrink-0 translate-y-[-1px] rounded-full ${
                          row.state === 'working' && !view.running
                            ? 'bg-amber-500'
                            : STEP_MARK[row.state]
                        }`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 break-words">
                        {row.name}
                        {row.error ? (
                          <span className="block text-xs text-red-600 dark:text-red-400">
                            {row.error}
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">
                        {row.says}
                      </span>
                    </li>
                  ))}
                </ol>
                {steps.more ? (
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{steps.more}</p>
                ) : null}
              </div>
            ) : null}
            {calls.length > 0 ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">
                  Tool calls, latest first
                </p>
                <SubagentToolCalls calls={calls} running={run?.status === 'running'} />
              </div>
            ) : null}
            {view.resultLabel === 'Sent off' && run?.report ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">Result</p>
                <CodePane text={run.report} />
              </div>
            ) : step.result ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">
                  {view.resultLabel}
                </p>
                <CodePane text={step.result.content} />
              </div>
            ) : null}
            {view.script ? (
              <div data-tool-script>
                <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">Program</p>
                <CodePane text={view.script} />
              </div>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/**
 * Auto mode's word to carry on, between two replies: the runner wrote it
 * in the person's place, so it reads as a note in the margin, not as a
 * message of theirs.
 */
/**
 * What the person did to the checkout from the code pane — a save, a
 * commit, a push — read back from the note row's text (lib/code/notes.ts)
 * and shown as a small line, never as the person's bubble. A commit's
 * line opens the Changes panel on that commit; a saved file opens in
 * the pane.
 */
function PersonNote({
  text,
  onOpenFile,
}: {
  text: string;
  onOpenFile: ((path: string) => void) | null;
}) {
  const note = parseNote(text);
  if (!note) return <WakeNote text={text} />;
  const linkClass = 'font-mono text-gray-700 hover:underline dark:text-gray-300';
  return (
    <p
      className="my-2 flex items-start gap-1.5 text-xs text-gray-500 dark:text-gray-400"
      title={text}
    >
      <Icon
        path={
          note?.type === 'commit'
            ? ICONS.gitCommit
            : note?.type === 'push'
              ? ICONS.gitPush
              : ICONS.pencil
        }
        className="mt-0.5 h-3.5 w-3.5 shrink-0"
      />
      <span>
        {note?.type === 'edit' ? (
          <>
            You edited{' '}
            {note.paths.map((path, index) => (
              <span key={path}>
                {index > 0 ? ', ' : ''}
                {onOpenFile ? (
                  <button type="button" onClick={() => onOpenFile(path)} className={linkClass}>
                    {path}
                  </button>
                ) : (
                  <span className="font-mono">{path}</span>
                )}
              </span>
            ))}{' '}
            and saved to the checkout, not committed.
          </>
        ) : note?.type === 'commit' ? (
          <>
            You committed <span className="font-mono">{note.sha}</span> on{' '}
            <span className="font-mono">{note.branch}</span>
            {note.subject ? <>: {note.subject}</> : null}
          </>
        ) : note?.type === 'push' ? (
          <>
            You pushed <span className="font-mono">{note.branch}</span> to{' '}
            <span className="font-mono">origin/{note.remoteBranch}</span>
          </>
        ) : (
          text
        )}
      </span>
    </p>
  );
}

/**
 * A note the app woke the chat with — a task wait finishing, a sleep
 * ending, a pull request's update. Its text is the model's to read (each
 * task's result is in it); the thread shows why the chat woke, and folds
 * the rest under that line.
 */
function WakeNote({ text }: { text: string }) {
  const { headline, detail } = wakeNoteView(text);
  const icon = <Icon path={ICONS.clock} className="h-3.5 w-3.5 shrink-0" />;
  if (!detail) {
    return (
      <p className="my-2 flex items-start gap-1.5 text-xs text-gray-500 dark:text-gray-400">
        {icon}
        <span className="min-w-0 break-words">{headline}</span>
      </p>
    );
  }
  return (
    <details className="chat-fold" data-wake-note>
      <summary>
        {icon}
        <span className="min-w-0 truncate" title={headline}>
          {headline}
        </span>
        <Icon path={ICONS.chevron} className="chat-fold-chevron h-3.5 w-3.5 text-gray-400" />
      </summary>
      <p className="whitespace-pre-wrap break-words text-xs text-gray-600 dark:text-gray-400">
        {detail}
      </p>
    </details>
  );
}

function NudgeNote({ text }: { text: string }) {
  return (
    <p
      className="my-2 flex items-start gap-1.5 text-xs text-violet-700 dark:text-violet-300"
      title={text}
    >
      <Icon path={ICONS.loop} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        Auto mode: the task was not marked complete, so the assistant was told to carry on.
      </span>
    </p>
  );
}

const MILESTONE_TONES: Record<MilestoneCardView['tone'], string> = {
  failed: 'text-red-500',
  busy: 'text-blue-500',
  'needs-input': 'text-amber-600 dark:text-amber-400',
  complete: 'text-green-600 dark:text-green-400',
  done: 'text-blue-600 dark:text-blue-400',
};

/**
 * A milestone, lifted out of the fold: a commit, a push, a pull request
 * opened or merged, a pipeline or workflow started — or any other word to the git host,
 * more quietly. The sentence is the card's own (lib/code/milestones.ts),
 * the headline is the tool's first line, the link the tool's own; the
 * input and the full result fold under it. A commit's card opens its
 * diff in the Changes panel; auto mode's task_complete reads as the end
 * of the task, with the model's summary as its headline.
 */
function MilestoneCard({
  step,
  state,
  code,
}: {
  step: Extract<WorkStep, { kind: 'call' }>;
  state: MilestoneState;
  code: CodeActions | null;
}) {
  const name = step.block.name;
  const view = milestoneCardView(step, state, Boolean(code?.onShowCommit));
  const { sentence, commit, failLine, inline } = view;
  const args = callInputText(step.block);
  const iconTone = MILESTONE_TONES[view.tone];
  const hasActions = view.link !== null || view.canShowCommit;
  return (
    <details
      className={`chat-fold ${state === 'failed' ? 'chat-fold-error' : ''}`}
      data-milestone={name}
    >
      <summary>
        <Icon path={ICONS[toolIconFor(name)]} className={`h-3.5 w-3.5 shrink-0 ${iconTone}`} />
        <span className="min-w-0 truncate" title={name}>
          {sentence}
        </span>
        {state === 'pending' ? <span className="chat-dots shrink-0" aria-hidden="true" /> : null}
        {commit ? (
          <span className={`${GIVES_WAY} text-gray-400`} title={commit.branch}>
            on {commit.branch}
          </span>
        ) : null}
        {inline ? (
          <span
            className={`min-w-0 flex-1 truncate ${failLine ? 'text-red-600 dark:text-red-400' : 'text-gray-400'} ${commit && !failLine ? 'font-mono' : ''}`}
          >
            · {inline}
          </span>
        ) : null}
        <Icon path={ICONS.chevron} className="chat-fold-chevron h-3.5 w-3.5 text-gray-400" />
      </summary>
      <div className="space-y-2">
        {hasActions ? (
          <div className="flex flex-wrap items-center gap-2">
            {commit && code?.onShowCommit && view.canShowCommit ? (
              <button
                type="button"
                onClick={() => code.onShowCommit?.(commit.sha)}
                className={`${buttonClass('secondary', 'sm')} flex items-center gap-1 bg-white dark:bg-gray-900`}
              >
                <Icon path={ICONS.diff} className="h-3.5 w-3.5" />
                View diff
              </button>
            ) : null}
            {view.link ? (
              <ExternalLink
                href={view.link.url}
                className={`${buttonClass('secondary', 'sm')} flex items-center gap-1 bg-white dark:bg-gray-900`}
              >
                <Icon path={ICONS.externalLink} className="h-3.5 w-3.5" />
                {view.link.label}
              </ExternalLink>
            ) : null}
          </div>
        ) : null}
        <div>
          <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">Input</p>
          <CodePane text={args} language="json" />
        </div>
        {step.result ? (
          <div>
            <p className="mb-1 text-[11px] font-semibold uppercase text-gray-400">
              {step.result.isError ? 'Error' : 'Result'}
            </p>
            <CodePane text={step.result.content} />
          </div>
        ) : null}
      </div>
    </details>
  );
}

/** The menu items' glyphs (message-list.model.ts's PermissionGlyph). */
const GLYPHS: Record<PermissionGlyph, string> = {
  check: ICONS.check,
  'double-check': ICONS.doubleCheck,
  hand: ICONS.stopHand,
  ban: ICONS.ban,
};

/**
 * The ask, inline where the reply stopped: what the assistant wants to
 * call, with what, and two split buttons — Allow once ▾ (in this chat,
 * always) and Deny ▾ (block in this chat, block always). The lasting
 * answers are kept where they can be taken back: the chat's own list, or
 * the person's under Preferences. A tool the organization locks can only
 * be allowed once. A viewer of a shared chat sees the ask but not the
 * buttons: only the owner can let the chat act. The rules are
 * message-list.model.ts's (permissionCardReducer, permissionButtons).
 */
function PermissionCard({
  prompt,
  call,
}: {
  prompt: PermissionPrompt;
  call: Extract<ChatBlock, { type: 'tool_use' }> | null;
}) {
  const [state, dispatch] = useReducer(permissionCardReducer, initialPermissionCardState);
  const name = prompt.pending.name;
  const locked = prompt.pending.locked === true;
  const text = permissionCardText(name, prompt.canDecide, call, locked);
  const groupRef = useRef<HTMLDivElement>(null);
  const decide = async (decision: ToolPermissionDecision) => {
    if (state.busy) return;
    dispatch({ type: 'decide', decision });
    const failure = await prompt.onDecide(prompt.pending.toolUseId, decision);
    if (failure) dispatch({ type: 'refused', error: failure });
    // On success the stream's tool_permission_decided event takes the
    // card away; nothing to reset here.
  };
  // An open menu shuts on Escape or a press anywhere outside the buttons.
  const closeMenu = useCallback(() => dispatch({ type: 'close-menu' }), []);
  useMenu(state.menu !== null, groupRef, closeMenu);
  const cardAnchor = useCoachAnchor('chat-permission-card');
  const segment = 'px-3 py-1.5 text-xs font-medium disabled:cursor-default disabled:opacity-50';
  const tones = {
    allow: {
      main: 'rounded-l-md bg-blue-600 text-white hover:bg-blue-700',
      arrow: 'rounded-r-md border-l border-blue-500 bg-blue-600 text-white hover:bg-blue-700',
      alone: 'rounded-md bg-blue-600 text-white hover:bg-blue-700',
    },
    deny: {
      main: 'rounded-l-md border border-gray-300 bg-white text-red-700 hover:bg-red-50 dark:border-gray-700 dark:bg-gray-900 dark:text-red-300 dark:hover:bg-red-950/40',
      arrow:
        'rounded-r-md border border-l-0 border-gray-300 bg-white text-red-700 hover:bg-red-50 dark:border-gray-700 dark:bg-gray-900 dark:text-red-300 dark:hover:bg-red-950/40',
      alone: 'rounded-md border border-gray-300 bg-white text-red-700 dark:border-gray-700',
    },
  } as const;
  return (
    <div
      role="group"
      aria-label="Permission needed"
      {...cardAnchor}
      className="my-2 max-w-xl rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40"
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400">
          <Icon path={ICONS.approval} className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium text-gray-900 dark:text-gray-100">
            {text.lead} The assistant wants to <span title={name}>{text.action}</span>.
          </p>
          <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-400">
            This changes something outside the conversation, so it waits for a yes. Tool:{' '}
            <code className="font-mono">{name}</code>
          </p>
          {text.locked ? (
            <p className="mt-1 flex items-center gap-1 text-xs text-amber-800 dark:text-amber-300">
              <Icon path={ICONS.lock} className="h-3 w-3 shrink-0" />
              {text.locked}
            </p>
          ) : null}
          {text.input ? (
            <details className="chat-fold mt-1">
              <summary>
                What it will send
                <Icon
                  path={ICONS.chevron}
                  className="chat-fold-chevron h-3.5 w-3.5 text-gray-400"
                />
              </summary>
              <CodePane text={text.input} language="json" />
            </details>
          ) : null}
          {prompt.canDecide ? (
            <div ref={groupRef} className="mt-2 flex flex-wrap items-center gap-2">
              {permissionButtons(state, locked).map((button) => {
                const tone = tones[button.side];
                const menuId = `permission-menu-${prompt.pending.toolUseId}-${button.side}`;
                return (
                  <div key={button.side} className="relative inline-flex">
                    <button
                      type="button"
                      disabled={button.disabled}
                      onClick={() => void decide(button.main.decision)}
                      className={`${segment} ${button.more.length > 0 ? tone.main : tone.alone}`}
                    >
                      {button.main.label}
                    </button>
                    {button.more.length > 0 ? (
                      <button
                        type="button"
                        disabled={button.disabled}
                        aria-haspopup="menu"
                        aria-expanded={button.menuOpen}
                        aria-controls={button.menuOpen ? menuId : undefined}
                        aria-label={
                          button.side === 'allow' ? 'More ways to allow' : 'More ways to deny'
                        }
                        onClick={() => dispatch({ type: 'toggle-menu', side: button.side })}
                        className={`${segment} px-1.5 ${tone.arrow}`}
                      >
                        <Icon path={ICONS.chevron} className="h-3.5 w-3.5 rotate-90" />
                      </button>
                    ) : null}
                    {button.menuOpen ? (
                      <div
                        id={menuId}
                        role="menu"
                        aria-label={button.side === 'allow' ? 'Allow' : 'Deny'}
                        className={`${menuClass()} absolute bottom-full left-0 z-20 mb-1 w-56 py-1`}
                      >
                        {button.more.map((choice) => (
                          <button
                            key={choice.decision}
                            type="button"
                            role="menuitem"
                            onClick={() => void decide(choice.decision)}
                            className={`${menuItemClass()} flex w-full items-start gap-2 focus-visible:bg-gray-100 dark:focus-visible:bg-gray-900`}
                          >
                            <Icon
                              path={GLYPHS[choice.glyph]}
                              solid={choice.glyph === 'hand'}
                              className={`mt-0.5 h-4 w-4 shrink-0 ${
                                button.side === 'deny'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-green-600 dark:text-green-400'
                              }`}
                            />
                            <span className="min-w-0">
                              <span
                                className={`block text-sm font-medium ${
                                  button.side === 'deny'
                                    ? 'text-red-700 dark:text-red-300'
                                    : 'text-gray-900 dark:text-gray-100'
                                }`}
                              >
                                {choice.label}
                              </span>
                              {choice.hint ? (
                                <span className="block text-xs text-gray-500 dark:text-gray-400">
                                  {choice.hint}
                                </span>
                              ) : null}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              Only the chat&rsquo;s owner can allow or deny it.
            </p>
          )}
          {state.error ? (
            <p className="mt-1 text-xs text-red-600 dark:text-red-400" role="alert">
              {state.error}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Cursor() {
  return <span className="chat-cursor" aria-hidden="true" />;
}

/** The text of one message: its text blocks, joined. */
function messageText(message: ChatMessageView): string {
  return message.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
}

/** The texts of the person's prompts in a turn, or null when there is no such turn. */
function promptTexts(turn: { prompts: ChatMessageView[] } | undefined): string[] | null {
  return turn ? turn.prompts.map(messageText) : null;
}
