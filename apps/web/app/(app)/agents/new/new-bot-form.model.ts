/**
 * The short "New bot" form's state (new-bot-form.tsx): a name, the job in
 * the person's own words, what the bot should watch (any number, or
 * nothing), the other bots it works with, and the one press — "Add to my
 * team" — on its way through.
 *
 * That press is two requests. First the job is sent to be drafted (the
 * same job the builder's "Draft it for me" starts), which turns plain
 * words into instructions and picks the tools; then the bot is saved,
 * switched on, with every change it wants to make waiting for a go-ahead.
 * Drafting is a help, not a gate: when it cannot be started, fails, comes
 * back unusable or takes too long, the bot is saved anyway with the job
 * as the person wrote it under a "## Goal" heading and no tools, so
 * nothing typed is lost and the rest can be added on the bot's page.
 *
 * The component makes the calls and waits between polls; what each request
 * holds, when the button is on, what a refusal leaves on screen and when
 * the fallback is taken are here, and tested in new-bot-form.model.test.ts.
 */

import {
  TRIGGER_EVENT_CATALOG,
  triggerVariableDescriptors,
  type TriggerDraft,
  type ValidationIssue,
} from '@renkei/agents';

/** One thing a bot can watch, in everyday words. */
export interface WatchChoice {
  /** The event's id in the catalog; what the saved watch names. */
  eventId: string;
  /** The chip. */
  label: string;
  /** How the drafting request says it, after "It watches". */
  words: string;
}

/**
 * The everyday watches the form offers, in the order shown. Each names an
 * event the product really emits (the catalog in `@renkei/agents`): a
 * chip here that the catalog no longer has is never offered. A schedule
 * and data sent from another system are watches too, and stay in the full
 * settings, where they have the room they need.
 *
 * "My Zoom meetings" is the meeting summary, not the transcript: a
 * summary arrives after any meeting the person hosted, where a transcript
 * needs the meeting to have been recorded.
 */
const EVERYDAY_WATCHES: readonly WatchChoice[] = [
  {
    eventId: 'microsoft/mail.received',
    label: 'My inbox',
    words: 'my inbox, each time a new email arrives',
  },
  {
    eventId: 'zoom/meeting.summary_completed',
    label: 'My Zoom meetings',
    words: 'my Zoom meetings, each time the summary of one I hosted is ready',
  },
  {
    eventId: 'webex/message.received',
    label: 'Webex messages',
    words: 'Webex, each time a message is posted in a space I belong to',
  },
];

/**
 * The chips to offer one person: the everyday watches whose connector
 * they have tools of. A person's tool list holds a connector's tools only
 * while that connector is switched on for them and connected, so a watch
 * that could never bring anything in is not offered.
 */
export function watchChoicesFor(connectors: readonly string[]): WatchChoice[] {
  return EVERYDAY_WATCHES.filter((choice) => {
    const event = TRIGGER_EVENT_CATALOG.find((entry) => entry.id === choice.eventId);
    return event !== undefined && connectors.includes(event.connector);
  });
}

/** One of the person's other bots, offered as someone the new one works with. */
export interface TeammateChoice {
  id: string;
  name: string;
}

/** What the save will hold besides what the form shows: the drafted half of the bot. */
export interface BotPlan {
  /** The job and watches this was made for (`planBasis`); a change to either makes it stale. */
  madeFor: string;
  instructions: string;
  tools: string[];
  /** Standing rules the draft took out of the job ("never send, only draft"), or null. */
  guardrails: string | null;
  /** False for the fallback: the job as written, under "## Goal", and no tools. */
  drafted: boolean;
}

export type Phase =
  /** The person is filling the form in. */
  | 'editing'
  /** The job is being turned into instructions and tools. */
  | 'drafting'
  /** The bot is being saved. */
  | 'saving'
  /** Saved; the bot's page is taking over. */
  | 'done';

export interface NewBotState {
  name: string;
  job: string;
  /** The chosen watches, by event id, in the order the chips are shown. */
  watches: string[];
  /** The chosen teammates, by bot id. */
  teammates: string[];
  watchChoices: WatchChoice[];
  teammateChoices: TeammateChoice[];
  phase: Phase;
  /** The draft job being waited on. */
  draftId: string | null;
  /** How many times it has been asked about and was not finished. */
  draftPolls: number;
  plan: BotPlan | null;
  /** What the server refused the last save with, by field. */
  issues: ValidationIssue[];
  /** A save that failed without saying which field. */
  error: string | null;
  /** The saved bot, once there is one. */
  agentId: string | null;
}

export type NewBotAction =
  | { type: 'nameChanged'; value: string }
  | { type: 'jobChanged'; value: string }
  | { type: 'watchToggled'; eventId: string }
  | { type: 'teammateToggled'; id: string }
  /** "Add to my team" was pressed. */
  | { type: 'submitted' }
  | { type: 'draftQueued'; draftId: string }
  /** The drafting request itself was refused or never arrived. */
  | { type: 'draftStartFailed' }
  /** The draft was asked about and is still being written (or the question went unanswered). */
  | { type: 'draftPending' }
  | { type: 'draftFailed' }
  | { type: 'draftArrived'; result: Record<string, unknown> | null }
  | { type: 'saveRefused'; issues: ValidationIssue[] }
  | { type: 'saveFailed'; error: string | null }
  | { type: 'saved'; agentId: string };

/**
 * How long a draft is waited for: 45 looks two seconds apart, a minute and
 * a half. A draft can take longer on a slow model; past this the person
 * gets their bot with the job as written instead of a longer wait.
 */
export const MAX_DRAFT_POLLS = 45;

/** The pause between two looks at a running draft. */
export const DRAFT_POLL_MS = 2_000;

export function initNewBot(props: {
  watchChoices: WatchChoice[];
  teammateChoices: TeammateChoice[];
}): NewBotState {
  return {
    name: '',
    job: '',
    watches: [],
    teammates: [],
    watchChoices: props.watchChoices,
    teammateChoices: props.teammateChoices,
    phase: 'editing',
    draftId: null,
    draftPolls: 0,
    plan: null,
    issues: [],
    error: null,
    agentId: null,
  };
}

function toggled(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value];
}

/** The chosen watches as their chips, in the order shown. */
function chosenWatches(state: NewBotState): WatchChoice[] {
  return state.watchChoices.filter((choice) => state.watches.includes(choice.eventId));
}

/**
 * The text sent to be drafted: the name, the job as written, and the
 * chosen watches in words, so the instructions are written for a bot that
 * is handed an email or a meeting rather than one that goes looking.
 */
export function draftTextOf(state: NewBotState): string {
  const watches = chosenWatches(state).map((choice) => choice.words);
  return [
    `A bot called "${state.name.trim()}".`,
    `Its job: ${state.job.trim()}`,
    watches.length > 0
      ? `It watches ${watches.join('; and ')}. It is handed each one as it comes in and starts work only when its job applies.`
      : 'It watches nothing: it works when I, or a bot it works with, message it.',
  ].join('\n\n');
}

/**
 * What a plan is made from: the job and the chosen watches. Not the name,
 * so a bot renamed after "you already have a bot with this name" is saved
 * with the draft already made rather than drafted a second time.
 */
function planBasis(state: NewBotState): string {
  return JSON.stringify([state.job.trim(), chosenWatches(state).map((choice) => choice.eventId)]);
}

/** The job as the person wrote it, as instructions: what a bot is saved with when no draft came. */
export function fallbackInstructions(job: string): string {
  return `## Goal\n\n${job.trim()}`;
}

function fallbackPlan(state: NewBotState): BotPlan {
  return {
    madeFor: planBasis(state),
    instructions: fallbackInstructions(state.job),
    tools: [],
    guardrails: null,
    drafted: false,
  };
}

/** A finished draft as a plan, or null when it holds no instructions to use. */
function planOf(state: NewBotState, result: Record<string, unknown> | null): BotPlan | null {
  if (!result || typeof result.instructions !== 'string' || !result.instructions.trim()) {
    return null;
  }
  return {
    madeFor: planBasis(state),
    instructions: result.instructions,
    tools: Array.isArray(result.tools)
      ? result.tools.filter((tool): tool is string => typeof tool === 'string' && tool.length > 0)
      : [],
    guardrails:
      typeof result.guardrails === 'string' && result.guardrails.trim() ? result.guardrails : null,
    drafted: true,
  };
}

/** The draft is over, one way or the other: on to the save, with what there is. */
function toSaving(state: NewBotState, plan: BotPlan | null): NewBotState {
  return {
    ...state,
    phase: 'saving',
    draftId: null,
    draftPolls: 0,
    plan: plan ?? fallbackPlan(state),
  };
}

export function newBotReducer(state: NewBotState, action: NewBotAction): NewBotState {
  // Once the press is on its way the form holds still: what is sent is what was on screen.
  const editing = state.phase === 'editing';
  switch (action.type) {
    case 'nameChanged':
      if (!editing) return state;
      // The name's own refusal ("you already have a bot with this name") goes with the old name.
      return {
        ...state,
        name: action.value,
        issues: state.issues.filter((issue) => issue.path !== 'name'),
      };
    case 'jobChanged':
      return editing ? { ...state, job: action.value } : state;
    case 'watchToggled':
      if (!editing) return state;
      if (!state.watchChoices.some((choice) => choice.eventId === action.eventId)) return state;
      return {
        ...state,
        watches: toggled(state.watches, action.eventId),
        issues: state.issues.filter((issue) => !isUnder(issue, 'triggers')),
      };
    case 'teammateToggled':
      if (!editing) return state;
      if (!state.teammateChoices.some((choice) => choice.id === action.id)) return state;
      return {
        ...state,
        teammates: toggled(state.teammates, action.id),
        issues: state.issues.filter((issue) => !isUnder(issue, 'teammates')),
      };
    case 'submitted': {
      if (!canSubmit(state)) return state;
      const cleared = { ...state, issues: [], error: null };
      // A draft already made for this job and these watches (the save was
      // refused over the name, say) is used again rather than paid for twice. A fallback
      // is not kept: another press is another try at a real draft.
      if (state.plan?.drafted && state.plan.madeFor === planBasis(state)) {
        return { ...cleared, phase: 'saving' };
      }
      return { ...cleared, phase: 'drafting', plan: null, draftId: null, draftPolls: 0 };
    }
    case 'draftQueued':
      return state.phase === 'drafting' ? { ...state, draftId: action.draftId } : state;
    case 'draftPending': {
      if (state.phase !== 'drafting') return state;
      const draftPolls = state.draftPolls + 1;
      return draftPolls >= MAX_DRAFT_POLLS ? toSaving(state, null) : { ...state, draftPolls };
    }
    case 'draftStartFailed':
    case 'draftFailed':
      return state.phase === 'drafting' ? toSaving(state, null) : state;
    case 'draftArrived':
      return state.phase === 'drafting' ? toSaving(state, planOf(state, action.result)) : state;
    case 'saveRefused': {
      // Back to the form as it was. The plan is kept for the next press
      // unless it is what was refused (a drafted tool, say): the form has
      // no field to mend that with, so the next press drafts afresh.
      const refused = { ...state, phase: 'editing' as const, issues: action.issues };
      return otherIssues(refused).length > 0 ? { ...refused, plan: null } : refused;
    }
    case 'saveFailed':
      return {
        ...state,
        phase: 'editing',
        error: action.error ?? 'The bot could not be added. Nothing was saved; try again.',
      };
    case 'saved':
      return { ...state, phase: 'done', agentId: action.agentId };
  }
}

// ---------------------------------------------------------------- selectors

/** "Add to my team" is on once the bot has a name and a job, and no press is on its way. */
export function canSubmit(state: NewBotState): boolean {
  return state.phase === 'editing' && state.name.trim() !== '' && state.job.trim() !== '';
}

/** Whether the press is on its way: the fields hold still and the button waits. */
export function isBusy(state: NewBotState): boolean {
  return state.phase !== 'editing';
}

/** The line shown while the press is on its way, or null. */
export function progressLine(state: NewBotState): string | null {
  switch (state.phase) {
    case 'editing':
      return null;
    case 'drafting':
      return state.draftPolls >= 10
        ? 'Still working out what it needs. This can take a minute…'
        : 'Working out what it needs…';
    case 'saving':
    case 'done':
      return 'Adding it to your team…';
  }
}

/** What "Add to my team" first sends to `POST /api/agents/draft`. */
export function draftRequestOf(state: NewBotState): Record<string, unknown> {
  return {
    text: draftTextOf(state),
    current: null,
    guardrails: null,
    // What each chosen watch hands the bot (the email's subject, the
    // meeting's title), so the instructions can say what to do with it.
    triggerVars: triggerVariableDescriptors(triggersOf(state).map((entry) => entry.draft)).map(
      ({ name, description }) => ({ name, description })
    ),
  };
}

/** The chosen watches as the save sends them: one event watch each, on. */
function triggersOf(state: NewBotState): { draft: TriggerDraft; enabled: boolean }[] {
  return chosenWatches(state).map((choice) => ({
    draft: { kind: 'event', eventId: choice.eventId },
    enabled: true,
  }));
}

/**
 * What is then sent to `POST /api/agents`: the builder's own save, for a
 * bot that is on straight away, may ask its owner questions, and runs
 * nothing without asking (no allowed actions: every change waits for a
 * go-ahead). Null until there is a plan to save.
 */
export function saveRequestOf(state: NewBotState): Record<string, unknown> | null {
  const plan = state.plan;
  if (!plan) return null;
  return {
    name: state.name.trim(),
    instructions: plan.instructions,
    tools: plan.tools,
    triggers: triggersOf(state),
    enabled: true,
    llmModelId: null,
    guardrails: plan.guardrails,
    canAskQuestions: true,
    allowedActions: [],
    connectorInstances: [],
    teammates: state.teammates,
    refreshDescription: true,
  };
}

function isUnder(issue: ValidationIssue, prefix: string): boolean {
  return issue.path === prefix || issue.path.startsWith(`${prefix}.`);
}

/** The refusals shown under one part of the form (`triggers` covers `triggers.0`). */
export function issuesAt(state: NewBotState, prefix: 'name' | 'triggers' | 'teammates'): string[] {
  return state.issues.filter((issue) => isUnder(issue, prefix)).map((issue) => issue.message);
}

/**
 * The refusals about what the form has no field for (the drafted
 * instructions or tools), shown beside the button with the way to the
 * full settings.
 */
export function otherIssues(state: NewBotState): string[] {
  return state.issues
    .filter((issue) => !['name', 'triggers', 'teammates'].some((prefix) => isUnder(issue, prefix)))
    .map((issue) => issue.message);
}

/** The line under the watch chips: what picking none, or some, means. */
export function watchNote(state: NewBotState): string {
  return state.watches.length === 0
    ? 'Leave this empty and it works only when you message it. A schedule, or data sent from another system, can be added later under all the settings.'
    : 'It looks at each one that comes in and starts a task only when its job applies. A schedule, or data sent from another system, can be added later under all the settings.';
}

/** Where a saved bot's page is. */
export function botHref(agentId: string): string {
  return `/agents/${agentId}`;
}
