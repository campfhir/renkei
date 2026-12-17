/**
 * What a chat turn decides (turn-runner.ts): its counters, and every rule
 * that reads them — whether the next model call may go out, what a reply
 * leads to, whether a failed call is tried again, which tool calls are
 * refused, asked about or run, and what an answer to an ask changes.
 *
 * The runner makes the calls, streams, stores and waits; it dispatches
 * what happened (a call went out, the model replied, the person answered,
 * a tool finished) and reads what to do next from here. Nothing here
 * touches the clock, the store or the channel: the time comes in an
 * argument. The rules are tested in turn-runner.model.test.ts.
 */

import type { LlmContentBlock, LlmErrorKind } from '@renkei/agent-llm';
import type { ToolDecision, ToolKind } from './tool-decision';
import { isRefusal, type ToolPermissionDecision } from './views';

/**
 * How many times a reply that said nothing — thought, and then just
 * stopped, whatever the stop reason — is quietly asked to try again
 * before the turn gives up and ends on it.
 */
export const MAX_SILENT_RETRIES = 2;

/**
 * How many times one model call is answered "the prompt is too long" by
 * folding the older history and asking again. A turn whose own tool output
 * is the bulk fails instead of folding forever.
 */
export const MAX_CONTEXT_RECOVERIES = 2;

/**
 * How many times a model call that failed before it produced a single byte
 * — no block_start ever reached the channel — is retried on a fresh
 * connection before the turn gives up on it. This is aimed squarely at the
 * gap a tool permission ask leaves behind: the wait can run anywhere from
 * a couple of seconds to the whole permissionWaitMs budget with no traffic
 * to the model provider at all, and a pooled HTTP connection idle that
 * long is exactly the kind a gateway or load balancer between us and the
 * provider has often already dropped. The next request reusing it then
 * fails immediately — not because the model or the request was bad, but
 * because the wire underneath it was stale. Retrying is safe here
 * specifically because nothing was shown to the person yet to contradict;
 * bounded so a genuinely unreachable provider still fails the turn rather
 * than retrying forever.
 */
export const MAX_MODEL_CALL_RETRIES = 1;

/** Error kinds worth that retry: a transport-level hiccup, not the provider actually answering "no". */
const RETRYABLE_MODEL_ERROR_KINDS = new Set<LlmErrorKind>(['network', 'provider_error']);

/**
 * The longest one model call may take, whatever time the turn has left:
 * a call that runs past it is answered 'timeout'.
 */
export const MODEL_CALL_TIMEOUT_MS = 300_000;

/** What the person is told when the turn ran out of time. */
export const OUT_OF_TIME_ERROR = 'The reply exceeded its time budget and was stopped.';

/**
 * What the person is told when the turn made as many model calls as it may.
 * Every call counts — after a tool round, a quiet retry, an Auto-mode nudge
 * — so it speaks of steps, not tool calls.
 */
export const outOfStepsError = (maxIterations: number) =>
  `The reply reached the limit of ${maxIterations} steps in one turn and was stopped. Send a message to carry on.`;

/**
 * A resumed turn whose original budget is nearly or entirely spent still
 * gets this long to say something — the restart was not the model's
 * doing, and ending the turn the instant it is picked up would leave the
 * person with an interrupted reply for no reason of their own.
 */
export const RESUMED_TURN_MIN_BUDGET_MS = 2 * 60_000;

/** What the model is told in place of a result for a call that was not made. */
export const PERMISSION_DENIED_RESULT =
  'The person declined this tool call, so it was not made. Do not retry it or work around it; tell them what you were going to do and ask how they would like to proceed.';
export const PERMISSION_TIMEOUT_RESULT =
  'Nobody allowed this tool call in time, so it was not made. Tell the person what you were going to do; they can ask again when they are ready.';
export const previewOnlyResult = (preview: string) =>
  `This tool is not available in chat: it acts only after the person confirms on a preview card. Call ${preview} instead and let them decide from the card; do not repeat its contents in your reply.`;
export const PERMISSION_BLOCKED_RESULT =
  'The person has blocked this tool, for this chat or in their preferences, so it cannot be used here. Do not retry it or work around it; tell them what you were going to do and let them decide.';
/**
 * What the model is told in place of a result for a tool call whose
 * arguments were cut off mid-stream (the reply hit its output-token
 * ceiling while still emitting this call's JSON). The call is never made:
 * the arguments the accumulator would parse from a cut-off buffer collapse
 * to `{}` (stream-accumulator.ts), which for a write tool with required
 * fields either fails validation in a way that hides the real cause, or —
 * worse — silently "succeeds" with missing data. Telling the model plainly,
 * so it shrinks the call instead of quietly resending the same oversized one.
 */
export const TOOL_CALL_TRUNCATED_RESULT =
  "This call's arguments were cut off before they finished — the reply ran out of room mid-call, so it was not made. Retry with a smaller or more focused call (e.g. fewer steps at once, or a narrower patch tool instead of one call for everything).";

/**
 * The turn's permission policy. Absent, nothing asks — the runner then
 * runs every call as it always did, which is what a test against fakes
 * and a caller with its own gate want. Present, every call is decided by
 * `decide` (tool-decision.ts over the turn's layers: blocks, the
 * organization's locks, this chat's, its space's and the person's
 * lists, Auto mode): it runs, asks first, or is refused. A read tool can
 * ask too — one the organization locks, or one made to ask. An answer
 * that outlasts its call ("in this chat", "always", a block) holds for
 * the rest of the turn; the route has already stored it for the next.
 */
export interface TurnPermissions {
  decide: (name: string, kind: ToolKind) => ToolDecision;
  /**
   * The organization's locked high-risk tools (@renkei/settings'
   * lockedHighRiskTools): an allowing answer to one of them does not stick
   * — it asks again next time — and the card offers none.
   */
  locked?: ReadonlySet<string>;
  /**
   * Tools the person blocked outright (permission-prefs.ts). The surface
   * never offers these, so a call can only come from the model's memory
   * of an earlier turn — refused without asking, and said so.
   */
  denied?: ReadonlySet<string>;
  /**
   * Act tools chat does not offer because a preview card stands in front of
   * them, by that preview (tool-surface.ts's PreviewRouting). Like `denied`
   * the surface never offers them, so a call can only come from the model's
   * memory of an earlier turn or an external guess — refused, and told which
   * preview to call, so the card is never skipped.
   */
  previewOnly?: ReadonlyMap<string, string>;
  /**
   * Tools this chat goes without, with what the model is told instead — a
   * temporary chat's memory tools (temporary.ts), a code space's tools
   * while its checkout is not usable (lib/code/turn.ts). Never offered, so a call
   * is a guess or a memory of another chat: refused without asking.
   */
  unavailable?: Pick<ReadonlyMap<string, string>, 'has' | 'get'>;
}

/**
 * Auto mode's other half (auto-mode.ts): a turn that hands work to a
 * sub-agent (`subagentTool`) does not end when the model stops talking
 * without a successful call to `doneTool` — that is answered by the
 * runner itself with `nudge` as a user-role row of kind 'nudge', and the
 * loop goes again — in the same turn, so Stop, the wall clock and the
 * iteration cap still bound it. After `maxContinues` nudges the turn
 * completes as it is. A turn that never called `subagentTool` is never
 * nudged: nothing was handed off to come back and check on.
 */
export interface AutoContinue {
  doneTool: string;
  nudge: string;
  maxContinues: number;
  /** The tool that delegates work to a sub-agent — see the type doc. */
  subagentTool: string;
}

/**
 * What a resumed turn hands the loop back (turn-recovery.ts works these
 * out from the turn's rows): the counters the loop keeps in memory, and
 * when the turn began, so a restart never extends its wall clock.
 */
export interface TurnResumeSeed {
  /** The turn's original start, epoch ms; the deadline counts from here. */
  startedAt: number;
  iterations: number;
  continues: number;
  silentRetries: number;
  spawnedSubagent: boolean;
  taskDone: boolean;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Why a call was answered without being made: the person said no ('deny'),
 * nobody answered in time ('timeout'), a block or the layers refuse it
 * ('blocked'), the chat goes without it ('unavailable'), it acts only
 * through a preview card ('preview'), or its arguments were cut off
 * ('truncated').
 */
export type Refusal = 'deny' | 'timeout' | 'blocked' | 'unavailable' | 'preview' | 'truncated';

/** What the turn is held to, fixed when it starts. */
export interface TurnRules {
  maxIterations: number;
  /** The whole turn's budget for waiting on the person's answers. */
  permissionWaitMs: number;
  /** Tool names that only read; a name absent here is taken to act. */
  readOnlyTools: ReadonlySet<string>;
  /** Null: no call ever asks. */
  permissions: TurnPermissions | null;
  /** Null: a reply without tool calls ends the turn. */
  autoContinue: AutoContinue | null;
}

/**
 * What a reply leads to: asked again for having said nothing, nudged on
 * in Auto mode, the turn finished, or its tool calls run.
 */
export type AfterReply = 'silent-retry' | 'nudge' | 'complete' | 'tools';

export interface TurnState {
  rules: TurnRules;
  /** Model calls made, a resumed turn's included. */
  iterations: number;
  /** Auto-mode nudges given. */
  continues: number;
  /** Times a reply that said nothing was asked again. */
  silentRetries: number;
  /**
   * Whether work was handed to a sub-agent. Only that leaves work that can
   * legitimately be mid-flight when the model stops talking; a reply that
   * only answered directly is finished the moment it ends, so it is never
   * nudged into inventing a task_complete call for nothing.
   */
  spawnedSubagent: boolean;
  /** Whether the model marked the task finished (Auto mode's doneTool). */
  taskDone: boolean;
  /** Folds tried after "the prompt is too long", across the turn. */
  contextRecoveries: number;
  /**
   * When the turn's time runs out, epoch ms. Every permission wait pushes
   * it out by exactly the time waited: a person away from their desk is
   * not the model being slow.
   */
  deadline: number;
  /** Time spent waiting on the person's answers, across the turn. */
  permissionWaitedMs: number;
  /** Allowed by an answer this turn ("in this chat", "always"). */
  answeredAllowed: ReadonlySet<string>;
  /** Blocked from the start, plus every "block" answered this turn. */
  denied: ReadonlySet<string>;
  /** What the last reply leads to; null until one is folded in. */
  next: AfterReply | null;
}

export type TurnAction =
  /** A model call is about to go out. */
  | { type: 'callStarted' }
  /** The provider said the prompt is too long, and a fold is being tried. */
  | { type: 'contextRecoveryStarted' }
  /** The model's assembled reply. */
  | { type: 'replied'; content: LlmContentBlock[] }
  /** The person answered an ask (or nobody did, or Stop came), after waiting this long. */
  | {
      type: 'permissionAnswered';
      name: string;
      answer: ToolPermissionDecision | 'timeout' | 'canceled';
      waitedMs: number;
    }
  /** A tool call came back. */
  | { type: 'toolFinished'; name: string; isError: boolean };

/**
 * The turn as it starts: a fresh one with its whole wall clock, or a
 * resumed one with its counters back and its clock still counting from
 * when it began — with the floor RESUMED_TURN_MIN_BUDGET_MS describes.
 */
export function initialTurnState(
  rules: TurnRules,
  start: { nowMs: number; wallClockMs: number; resume?: TurnResumeSeed }
): TurnState {
  const { nowMs, wallClockMs, resume } = start;
  return {
    rules,
    iterations: resume?.iterations ?? 0,
    continues: resume?.continues ?? 0,
    silentRetries: resume?.silentRetries ?? 0,
    spawnedSubagent: resume?.spawnedSubagent ?? false,
    taskDone: resume?.taskDone ?? false,
    contextRecoveries: 0,
    deadline: resume
      ? Math.max(resume.startedAt + wallClockMs, nowMs + RESUMED_TURN_MIN_BUDGET_MS)
      : nowMs + wallClockMs,
    permissionWaitedMs: 0,
    answeredAllowed: new Set(),
    denied: new Set(rules.permissions?.denied ?? []),
    next: null,
  };
}

function toolUseNames(content: LlmContentBlock[]): string[] {
  return content.flatMap((block) => (block.type === 'tool_use' ? [block.name] : []));
}

/**
 * Whether a reply left the person something: text that says something, or
 * a tool call. A thought and nothing else does not, whatever stop reason
 * came back with it.
 */
function saidSomething(content: LlmContentBlock[]): boolean {
  return content.some(
    (block) => (block.type === 'text' && block.text.trim() !== '') || block.type === 'tool_use'
  );
}

export function turnReducer(state: TurnState, action: TurnAction): TurnState {
  switch (action.type) {
    case 'callStarted':
      return { ...state, iterations: state.iterations + 1 };
    case 'contextRecoveryStarted':
      return { ...state, contextRecoveries: state.contextRecoveries + 1 };
    case 'replied': {
      const names = toolUseNames(action.content);
      const auto = state.rules.autoContinue;
      const spawnedSubagent =
        state.spawnedSubagent || (auto !== null && names.includes(auto.subagentTool));
      const replied = { ...state, spawnedSubagent };
      // Nothing to read is never "done", Auto mode or not: asked again a
      // bounded number of times rather than making the person type
      // "continue" themselves, then the turn ends on it as it stands.
      if (!saidSomething(action.content) && state.silentRetries < MAX_SILENT_RETRIES) {
        return { ...replied, silentRetries: state.silentRetries + 1, next: 'silent-retry' };
      }
      // Whether a tool round runs turns on the calls themselves, not the
      // stop reason: a call cut off by the output ceiling comes back with
      // 'max_tokens', and is still answered (refused as truncated), never
      // skipped with the turn silently ended.
      if (names.length > 0) return { ...replied, next: 'tools' };
      if (
        auto !== null &&
        !state.taskDone &&
        spawnedSubagent &&
        state.continues < auto.maxContinues
      ) {
        return { ...replied, continues: state.continues + 1, next: 'nudge' };
      }
      return { ...replied, next: 'complete' };
    }
    case 'permissionAnswered': {
      const { name, answer, waitedMs } = action;
      const locked = state.rules.permissions?.locked;
      // The answers that outlast this call hold for the rest of the turn
      // too; the route has already stored them for the next. A locked
      // tool keeps asking, whatever was answered.
      const allows = (answer === 'always' || answer === 'chat') && !locked?.has(name);
      const blocks = answer === 'deny-chat' || answer === 'deny-always';
      return {
        ...state,
        permissionWaitedMs: state.permissionWaitedMs + waitedMs,
        deadline: state.deadline + waitedMs,
        answeredAllowed: allows ? new Set([...state.answeredAllowed, name]) : state.answeredAllowed,
        denied: blocks ? new Set([...state.denied, name]) : state.denied,
      };
    }
    case 'toolFinished': {
      const done = state.rules.autoContinue?.doneTool;
      return done !== undefined && action.name === done && !action.isError
        ? { ...state, taskDone: true }
        : state;
    }
  }
}

/**
 * Whether the next model call may go out at `nowMs`, or how the turn ends
 * instead: out of time, or out of calls. Silent retries and nudges are
 * calls too.
 */
export function beforeCall(
  state: TurnState,
  nowMs: number
): { go: true } | { go: false; status: 'interrupted' | 'failed'; error: string } {
  if (nowMs > state.deadline) {
    return { go: false, status: 'interrupted', error: OUT_OF_TIME_ERROR };
  }
  if (state.iterations >= state.rules.maxIterations) {
    return { go: false, status: 'failed', error: outOfStepsError(state.rules.maxIterations) };
  }
  return { go: true };
}

/**
 * How long a model call starting at `nowMs` may take: MODEL_CALL_TIMEOUT_MS,
 * or less when the turn has less time left, so no call runs the turn past
 * its budget. `budgetBound` says the turn's time was the shorter, so that
 * a timeout of this call means the turn is out of time (endingAfterFailedCall).
 */
export function modelCallTimeout(
  state: TurnState,
  nowMs: number
): { ms: number; budgetBound: boolean } {
  const left = Math.max(1, state.deadline - nowMs);
  return left < MODEL_CALL_TIMEOUT_MS
    ? { ms: left, budgetBound: true }
    : { ms: MODEL_CALL_TIMEOUT_MS, budgetBound: false };
}

/**
 * How the turn ends on a model call that failed for good: interrupted when
 * it timed out on the turn's own time budget — the same as running out of
 * time between calls — otherwise failed.
 */
export function endingAfterFailedCall(
  kind: LlmErrorKind,
  budgetBound: boolean
): 'interrupted' | 'failed' {
  return kind === 'timeout' && budgetBound ? 'interrupted' : 'failed';
}

/**
 * What a failed model call leads to: a fold of the older history and the
 * call again, the call again on a fresh connection, or the turn failing.
 * `streamed` is whether anything of the reply reached the person: after
 * that, asking again would contradict what they already saw.
 * `networkRetries` counts this call's own tries on a fresh connection.
 */
export function afterModelError(
  state: TurnState,
  failure: {
    kind: LlmErrorKind;
    stopped: boolean;
    streamed: boolean;
    canRecoverContext: boolean;
    networkRetries: number;
  }
): 'recover-context' | 'retry' | 'give-up' {
  if (failure.kind === 'aborted' || failure.stopped) return 'give-up';
  if (
    failure.kind === 'context_length' &&
    !failure.streamed &&
    failure.canRecoverContext &&
    state.contextRecoveries < MAX_CONTEXT_RECOVERIES
  ) {
    return 'recover-context';
  }
  if (
    failure.streamed ||
    !RETRYABLE_MODEL_ERROR_KINDS.has(failure.kind) ||
    failure.networkRetries >= MAX_MODEL_CALL_RETRIES
  ) {
    return 'give-up';
  }
  return 'retry';
}

function kindOf(state: TurnState, name: string): ToolKind {
  return state.rules.readOnlyTools.has(name) ? 'read' : 'act';
}

/** Refused outright: blocked by an answer this turn, or by the layers. */
function isBlocked(state: TurnState, name: string): boolean {
  const permissions = state.rules.permissions;
  return (
    state.denied.has(name) ||
    (permissions !== null && permissions.decide(name, kindOf(state, name)) === 'refuse')
  );
}

/**
 * Why a call of the round is answered without being made, decided before
 * any of the round's calls is asked about or run; null when it may go on
 * to its turn (atItsTurn). `truncated` is whether its arguments were cut
 * off mid-stream.
 */
export function refusalBeforeRound(
  state: TurnState,
  name: string,
  truncated: boolean
): Refusal | null {
  const permissions = state.rules.permissions;
  if (isBlocked(state, name)) return 'blocked';
  if (permissions?.unavailable?.has(name)) return 'unavailable';
  if (permissions?.previewOnly?.has(name)) return 'preview';
  if (truncated) return 'truncated';
  return null;
}

/**
 * A call that passed refusalBeforeRound, when its turn in the round comes:
 * blocked by an answer earlier in the round ("block in this chat"), to be
 * asked about first, or run. An "always" or "in this chat" answered this
 * turn stands in for asking, except for a locked tool.
 */
export function atItsTurn(state: TurnState, name: string): 'blocked' | 'ask' | 'run' {
  const permissions = state.rules.permissions;
  if (isBlocked(state, name)) return 'blocked';
  if (permissions === null || permissions.unavailable?.has(name)) return 'run';
  if (permissions.decide(name, kindOf(state, name)) !== 'ask') return 'run';
  const allowedThisTurn = state.answeredAllowed.has(name) && !permissions.locked?.has(name);
  return allowedThisTurn ? 'run' : 'ask';
}

/** The refusal an answer to an ask leaves on its call, or null when the call may run. */
export function refusalOfAnswer(answer: ToolPermissionDecision | 'timeout'): Refusal | null {
  if (answer === 'timeout') return 'timeout';
  return isRefusal(answer) ? 'deny' : null;
}

/** How long the next ask may still wait: what is left of the turn's budget for answers. */
export function permissionBudgetMs(state: TurnState): number {
  return Math.max(0, state.rules.permissionWaitMs - state.permissionWaitedMs);
}

/** What the model is told in place of the result of a call that was not made. */
export function refusalText(state: TurnState, refusal: Refusal, name: string): string {
  const permissions = state.rules.permissions;
  switch (refusal) {
    case 'deny':
      return PERMISSION_DENIED_RESULT;
    case 'timeout':
      return PERMISSION_TIMEOUT_RESULT;
    case 'blocked':
      return PERMISSION_BLOCKED_RESULT;
    case 'unavailable':
      return permissions?.unavailable?.get(name) ?? PERMISSION_BLOCKED_RESULT;
    case 'preview':
      return previewOnlyResult(permissions?.previewOnly?.get(name) ?? 'its preview tool');
    case 'truncated':
      return TOOL_CALL_TRUNCATED_RESULT;
  }
}
