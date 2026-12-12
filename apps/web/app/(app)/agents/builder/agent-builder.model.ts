/**
 * The agent builder's state (agent-builder.tsx): the agent being written
 * (name, instructions, tools, triggers and the switches around them), the
 * trigger panel that is open, the "describe it" drafting box, the
 * worth-checking notes, and the save in flight.
 *
 * The component makes the calls (the draft job and its poll, the save, the
 * re-check), runs the timers, and dispatches what the person did and what
 * the server answered; everything the builder decides from that — what a
 * finished draft fills in and what it leaves alone, whether Save is on,
 * what Save and "Draft it for me" send, what a refused save leaves on
 * screen — is here, and tested in agent-builder.model.test.ts.
 */

import {
  instructionsSkeleton,
  isTriggerDraft,
  triggerVariableDescriptors,
  validateAgentDraft,
  type AgentDraft,
  type TriggerDraft,
  type ValidationIssue,
} from '@renkei/agents';
import type { ToolDescriptor } from '@/lib/mcp-tools/tool-catalog';
import type { MintedApiKey, StoredAgent, TriggerPayload } from '@/lib/agents/store';
import { parseReviewNotes, type ReviewNote } from '@/lib/agents/notes';
import { instanceOn, toggledInstances } from '@/lib/connectors/instance-keys';

/** The payload shape plus the read-only decorations a stored row carries. */
export type BuilderTrigger = TriggerPayload & {
  keyHint?: string | null;
  lastError?: string | null;
};

export type Selection = { type: 'trigger'; index: number } | { type: 'new-trigger' };

export type SaveModal = { stage: 'confirm' } | { stage: 'keys'; apiKeys: MintedApiKey[] };

export type ActApprovalPolicy = 'externally_triggered' | 'all' | 'off';

export interface SaveResponse {
  agentId?: string;
  apiKeys?: MintedApiKey[];
  descriptionPending?: boolean;
  agent?: StoredAgent;
  issues?: ValidationIssue[];
}

export interface BuilderState {
  /** null until the agent is first saved. */
  agentId: string | null;
  /**
   * The bot is the organization's, not the person's making it: an admin's
   * choice at the start, sent with the first save and fixed from then on.
   */
  organization: boolean;
  /** The builder never flips this: the agents list's toggle does. */
  enabled: boolean;
  name: string;
  instructions: string;
  tools: string[];
  triggers: BuilderTrigger[];
  llmModelId: string | null;
  guardrails: string;
  canAskQuestions: boolean;
  /** Of its act tools, the ones it runs without asking its owner. */
  allowedActions: string[];
  /** The servers and orgs it is kept to, by connector key; empty is every one. */
  connectorInstances: string[];
  /** The owner's other bots it works with, by id; chosen on its page, carried through here. */
  teammates: string[];
  selection: Selection | null;
  saving: boolean;
  /** What the server refused the last save with; shown instead of the local check. */
  serverIssues: ValidationIssue[];
  saveError: string | null;
  saveModal: SaveModal | null;
  checkNotes: ReviewNote[];
  checking: boolean;
  prose: string;
  proseOpen: boolean;
  drafting: boolean;
  draftError: string | null;
  draftDetail: string | null;
  draftSeconds: number;
  draftMode: 'create' | 'revise';
  /** The draft job being watched. */
  draftId: string | null;
  /** A draft that finished while the page was closed, offered — never applied unasked. */
  pendingDraft: { id: string; createdAt: string } | null;
  drafted: boolean;
  draftQuestions: string[];
  draftNotes: string[];
}

type Flag = 'canAskQuestions';

export type BuilderAction =
  | { type: 'nameChanged'; value: string }
  | { type: 'instructionsChanged'; value: string }
  | { type: 'guardrailsChanged'; value: string }
  | { type: 'toolsChanged'; tools: string[] }
  | { type: 'flagChanged'; flag: Flag; value: boolean }
  /** "Runs without asking" switched for one of its act tools. */
  | { type: 'actionAllowed'; tool: string; allowed: boolean }
  /** One of a connector's servers (`all` of them, by key) ticked or unticked. */
  | { type: 'instanceToggled'; all: string[]; key: string; on: boolean }
  | { type: 'modelChanged'; llmModelId: string | null }
  | { type: 'sectionAdded'; heading: string }
  | { type: 'triggerAddOpened' }
  | { type: 'triggerOpened'; index: number }
  | { type: 'panelClosed' }
  | { type: 'triggerChosen'; draft: TriggerDraft }
  | { type: 'triggerEdited'; draft: TriggerDraft }
  | { type: 'triggerRemoved' }
  | { type: 'proseChanged'; value: string }
  | { type: 'proseOpened' }
  | { type: 'proseClosed' }
  /** "Draft it for me" went out. */
  | { type: 'draftStarted'; mode: 'create' | 'revise' }
  | { type: 'draftQueued'; draftId: string }
  | { type: 'draftStartFailed'; error: string | null }
  | { type: 'draftTick' }
  | { type: 'draftFailed'; error: string | null; detail: string | null }
  /** The watched draft finished; `localTimezone` reads a schedule that named none. */
  | { type: 'draftArrived'; result: Record<string, unknown>; localTimezone: string }
  | { type: 'pendingDraftFound'; draft: { id: string; createdAt: string } }
  | { type: 'pendingDraftDismissed' }
  | {
      type: 'pendingDraftLoaded';
      result: Record<string, unknown> | null;
      localTimezone: string;
    }
  | { type: 'recheckStarted' }
  | { type: 'recheckFailed'; error: string }
  | { type: 'recheckDone'; agent: StoredAgent | null }
  /** Update on an existing agent opens the confirm stage without saving. */
  | { type: 'confirmOpened' }
  | { type: 'modalClosed' }
  | { type: 'saveSent' }
  | { type: 'saveRefused'; issues: ValidationIssue[] }
  | { type: 'saveFailed'; error: string | null }
  | { type: 'saved'; response: SaveResponse };

function triggersOf(stored: StoredAgent['triggers']): BuilderTrigger[] {
  return stored.map((trigger) => ({
    id: trigger.id,
    draft: trigger.draft,
    enabled: trigger.enabled,
    keyHint: trigger.keyHint,
    lastError: trigger.lastError,
  }));
}

/** A new agent starts from the section skeleton with the describe box open. */
/** What the builder starts from: the bot being edited, or whose a new one will be. */
export interface BuilderStart {
  existing?: StoredAgent | undefined;
  organization?: boolean | undefined;
}

/** The reducer's start, from the builder's props. */
export function initBuilderFor(start: BuilderStart): BuilderState {
  return { ...initBuilder(start.existing), organization: start.organization === true };
}

export function initBuilder(existing?: StoredAgent): BuilderState {
  return {
    agentId: existing?.id ?? null,
    organization: false,
    enabled: existing?.enabled ?? false,
    name: existing?.name ?? '',
    instructions: existing?.instructions ?? instructionsSkeleton(),
    tools: existing?.tools ?? [],
    triggers: existing ? triggersOf(existing.triggers) : [],
    llmModelId: existing?.llmModelId ?? null,
    guardrails: existing?.guardrails ?? '',
    canAskQuestions: existing?.canAskQuestions ?? false,
    allowedActions: existing?.allowedActions ?? [],
    connectorInstances: existing?.connectorInstances ?? [],
    teammates: existing?.teammates ?? [],
    selection: null,
    saving: false,
    serverIssues: [],
    saveError: null,
    saveModal: null,
    checkNotes: parseReviewNotes(existing?.reviewNotes),
    checking: false,
    prose: '',
    // On edit the box REVISES the current instructions — a bigger act, behind a link.
    proseOpen: !existing,
    drafting: false,
    draftError: null,
    draftDetail: null,
    draftSeconds: 0,
    draftMode: 'create',
    draftId: null,
    pendingDraft: null,
    drafted: false,
    draftQuestions: [],
    draftNotes: [],
  };
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    : [];
}

/** Whether a finished draft carries instructions the builder can use. */
export function isUsableDraft(result: Record<string, unknown> | null | undefined): boolean {
  return !!result && typeof result.instructions === 'string' && !!result.instructions.trim();
}

/**
 * A drafted agent put into the builder — the poll and the on-open offer
 * land identically. It replaces the instructions and tools, and only ever
 * fills what is empty: a name, a guardrails doc, triggers. It only ever
 * turns questions ON.
 */
function applyDraft(
  state: BuilderState,
  data: Record<string, unknown>,
  localTimezone: string
): BuilderState {
  const instructions = typeof data.instructions === 'string' ? data.instructions : '';
  let triggers = state.triggers;
  if (state.triggers.length === 0 && Array.isArray(data.triggers)) {
    // A drafted schedule with no stated timezone means "the prose never
    // said" — the person's own zone is the only sensible reading.
    const drafted = data.triggers.filter(isTriggerDraft);
    if (drafted.length > 0) {
      triggers = drafted.map((draft) => ({
        draft:
          draft.kind === 'schedule' && !draft.timezone
            ? { ...draft, timezone: localTimezone || 'UTC' }
            : draft,
        enabled: true,
      }));
    }
  }
  return {
    ...state,
    instructions,
    tools: stringsOf(data.tools),
    draftQuestions: stringsOf(data.questions),
    draftNotes: stringsOf(data.notes),
    guardrails:
      !state.guardrails.trim() && typeof data.guardrails === 'string'
        ? data.guardrails
        : state.guardrails,
    canAskQuestions: data.canAskQuestions === true ? true : state.canAskQuestions,
    name: !state.name.trim() && typeof data.name === 'string' && data.name ? data.name : state.name,
    triggers,
    drafted: true,
    serverIssues: [],
  };
}

export function builderReducer(state: BuilderState, action: BuilderAction): BuilderState {
  switch (action.type) {
    case 'nameChanged':
      return { ...state, name: action.value };
    case 'instructionsChanged':
      return { ...state, instructions: action.value, serverIssues: [] };
    case 'guardrailsChanged':
      return { ...state, guardrails: action.value, serverIssues: [] };
    case 'toolsChanged':
      // A tool taken away takes its "runs without asking" with it.
      return {
        ...state,
        tools: action.tools,
        allowedActions: state.allowedActions.filter((tool) => action.tools.includes(tool)),
        serverIssues: [],
      };
    case 'actionAllowed': {
      if (!state.tools.includes(action.tool)) return state;
      const rest = state.allowedActions.filter((tool) => tool !== action.tool);
      return { ...state, allowedActions: action.allowed ? [...rest, action.tool].sort() : rest };
    }
    case 'instanceToggled':
      return {
        ...state,
        connectorInstances: toggledInstances(
          state.connectorInstances,
          action.all,
          action.key,
          action.on
        ),
      };
    case 'flagChanged':
      return { ...state, [action.flag]: action.value };
    case 'modelChanged':
      return { ...state, llmModelId: action.llmModelId };
    case 'sectionAdded':
      return {
        ...state,
        instructions: `${state.instructions.replace(/\s+$/, '')}\n\n## ${action.heading}\n\n`,
      };
    case 'triggerAddOpened':
      return { ...state, selection: { type: 'new-trigger' } };
    case 'triggerOpened':
      return { ...state, selection: { type: 'trigger', index: action.index } };
    case 'panelClosed':
      return { ...state, selection: null };
    case 'triggerChosen':
      if (action.draft.kind === 'event' && !offersEventWatches(state)) return state;
      return {
        ...state,
        triggers: [...state.triggers, { draft: action.draft, enabled: true }],
        selection: { type: 'trigger', index: state.triggers.length },
        serverIssues: [],
      };
    case 'triggerEdited': {
      const selection = state.selection;
      if (selection?.type !== 'trigger') return state;
      return {
        ...state,
        triggers: state.triggers.map((entry, at) =>
          at === selection.index ? { ...entry, draft: action.draft } : entry
        ),
      };
    }
    case 'triggerRemoved': {
      const selection = state.selection;
      if (selection?.type !== 'trigger') return state;
      return {
        ...state,
        triggers: state.triggers.filter((_, at) => at !== selection.index),
        selection: null,
      };
    }
    case 'proseChanged':
      return { ...state, prose: action.value };
    case 'proseOpened':
      return { ...state, proseOpen: true };
    case 'proseClosed':
      return { ...state, proseOpen: false };
    case 'draftStarted':
      return {
        ...state,
        draftMode: action.mode,
        drafting: true,
        draftSeconds: 0,
        draftError: null,
        draftDetail: null,
        draftQuestions: [],
        draftNotes: [],
      };
    case 'draftQueued':
      return { ...state, draftId: action.draftId };
    case 'draftStartFailed':
      return {
        ...state,
        drafting: false,
        draftError: action.error ?? 'Drafting could not be started — try again.',
      };
    case 'draftTick':
      return state.drafting ? { ...state, draftSeconds: state.draftSeconds + 1 } : state;
    case 'draftFailed':
      return {
        ...state,
        draftId: null,
        drafting: false,
        draftError: action.error ?? 'Drafting failed — try again.',
        draftDetail: action.detail ?? state.draftDetail,
      };
    case 'draftArrived': {
      const settled = { ...state, draftId: null, drafting: false };
      if (!isUsableDraft(action.result)) {
        return {
          ...settled,
          draftError: 'The draft came back in a shape this build does not understand.',
        };
      }
      return applyDraft(settled, action.result, action.localTimezone);
    }
    case 'pendingDraftFound':
      return { ...state, pendingDraft: action.draft };
    case 'pendingDraftDismissed':
      return { ...state, pendingDraft: null };
    case 'pendingDraftLoaded': {
      const settled = { ...state, pendingDraft: null };
      if (!action.result || !isUsableDraft(action.result)) {
        return { ...settled, draftError: 'That draft could not be loaded.' };
      }
      return applyDraft(settled, action.result, action.localTimezone);
    }
    case 'recheckStarted':
      return { ...state, checking: true };
    case 'recheckFailed':
      return { ...state, checking: false, saveError: action.error };
    case 'recheckDone':
      return {
        ...state,
        checking: false,
        checkNotes: action.agent ? parseReviewNotes(action.agent.reviewNotes) : state.checkNotes,
      };
    case 'confirmOpened':
      return { ...state, saveError: null, saveModal: { stage: 'confirm' } };
    case 'modalClosed':
      return { ...state, saveModal: null };
    case 'saveSent':
      return { ...state, saving: true, saveError: null };
    case 'saveRefused':
      // The server's issues render where the local ones would; the confirm stage closes on them.
      return { ...state, saving: false, serverIssues: action.issues, saveModal: null };
    case 'saveFailed':
      return {
        ...state,
        saving: false,
        saveError: action.error ?? 'The bot could not be saved.',
      };
    case 'saved': {
      const { response } = action;
      const agentId = response.agentId ?? response.agent?.id ?? state.agentId;
      const triggers = response.agent?.triggers
        ? triggersOf(response.agent.triggers)
        : state.triggers;
      const apiKeys = response.apiKeys ?? [];
      return {
        ...state,
        agentId,
        triggers,
        serverIssues: [],
        // Minted keys show once; otherwise `saving` stays on until the overview takes over.
        ...(apiKeys.length > 0
          ? { saving: false, saveModal: { stage: 'keys', apiKeys } }
          : { saving: true }),
      };
    }
  }
}

// ---------------------------------------------------------------- selectors

/** The agent as the shared validator and the server read it. */
export function agentDraftOf(state: BuilderState): AgentDraft {
  return {
    name: state.name,
    instructions: state.instructions,
    tools: state.tools,
    triggers: state.triggers.map((trigger) => trigger.draft),
    enabled: state.enabled,
    llmModelId: state.llmModelId,
    guardrails: state.guardrails.trim() ? state.guardrails : null,
    canAskQuestions: state.canAskQuestions,
    allowedActions: state.allowedActions,
    connectorInstances: state.connectorInstances,
    teammates: state.teammates,
  };
}

/** The same check the server treats as authority, run here only for inline hints. */
export function clientIssuesOf(state: BuilderState, tools: ToolDescriptor[]): ValidationIssue[] {
  return validateAgentDraft(agentDraftOf(state), tools);
}

/** What the fields show: the server's last refusal while it stands, else the local check. */
export function shownIssues(
  state: BuilderState,
  clientIssues: ValidationIssue[]
): ValidationIssue[] {
  return state.serverIssues.length > 0 ? state.serverIssues : clientIssues;
}

/** The messages for one field and everything under it (`tools` covers `tools.0`). */
export function issuesAt(issues: ValidationIssue[], prefix: string): string[] {
  return issues
    .filter((issue) => issue.path === prefix || issue.path.startsWith(`${prefix}.`))
    .map((issue) => issue.message);
}

/** Whether the instructions say anything beyond the starting skeleton. */
export function hasRealInstructions(state: BuilderState): boolean {
  const text = state.instructions.trim();
  return text !== '' && text !== instructionsSkeleton().trim();
}

/**
 * The instructions' messages. An untouched skeleton is where you start,
 * not an error: its missing-content issue still blocks Save, it just is
 * not shown in red.
 */
export function instructionIssuesOf(state: BuilderState, issues: ValidationIssue[]): string[] {
  return hasRealInstructions(state) || state.serverIssues.length > 0
    ? issuesAt(issues, 'instructions')
    : [];
}

/** Save is on once the local check passes and nothing is in flight. */
export function canSave(state: BuilderState, clientIssues: ValidationIssue[]): boolean {
  return !state.saving && clientIssues.length === 0;
}

export function saveLabel(state: BuilderState): string {
  if (state.saving) return 'Saving…';
  return state.agentId ? 'Update' : 'Save';
}

/** The line beside Save. */
export function saveSummary(state: BuilderState, issues: ValidationIssue[]): string {
  if (issues.length > 0) {
    return `${issues.length} thing${issues.length === 1 ? '' : 's'} to fix before saving`;
  }
  return state.enabled
    ? 'This bot is on.'
    : 'Saved bots start turned off — you review, then turn them on.';
}

/** Where Cancel, Done and a finished save go. */
export function overviewHref(agentId: string | null): string {
  return agentId ? `/agents/${agentId}` : '/agents';
}

/** Save on an existing agent asks first; a new one saves straight away. */
export function saveAsksFirst(state: BuilderState): boolean {
  return state.agentId !== null;
}

/** What Save sends: a create, or an update of the agent being edited. */
export function saveRequestOf(state: BuilderState): {
  url: string;
  method: 'POST' | 'PUT';
  body: Record<string, unknown>;
} {
  return {
    url: state.agentId ? `/api/agents/${state.agentId}` : '/api/agents',
    method: state.agentId ? 'PUT' : 'POST',
    body: {
      name: state.name,
      instructions: state.instructions,
      tools: state.tools,
      triggers: state.triggers,
      enabled: state.enabled,
      llmModelId: state.llmModelId,
      guardrails: state.guardrails.trim() ? state.guardrails : null,
      canAskQuestions: state.canAskQuestions,
      allowedActions: state.allowedActions,
      connectorInstances: state.connectorInstances,
      teammates: state.teammates,
      // Every save is content the owner may have changed — the summary is
      // rewritten in the background (see the PUT route).
      refreshDescription: true,
      // Whose it is, is said once, when it is made.
      ...(state.organization && !state.agentId ? { organization: true } : {}),
    },
  };
}

/** "Draft it for me" is on with ten characters to go on and no draft running. */
export function canDraft(state: BuilderState): boolean {
  return !state.drafting && state.prose.trim().length >= 10;
}

/**
 * What "Draft it for me" sends. With real instructions present it is a
 * REVISION (the component confirms first): they go along as context and
 * the model applies the described change. Triggers are suggested only
 * while none are configured.
 */
export function draftRequestOf(state: BuilderState): {
  revising: boolean;
  body: Record<string, unknown>;
} {
  const revising = hasRealInstructions(state);
  return {
    revising,
    body: {
      text: state.prose,
      guardrails: state.guardrails.trim() ? state.guardrails : null,
      current: revising ? { instructions: state.instructions, tools: state.tools } : null,
      ...(state.triggers.length === 0 ? { suggestTriggers: true } : {}),
      triggerVars: triggerValuesOf(state).map(({ name, description }) => ({ name, description })),
      ...(state.agentId ? { agentId: state.agentId } : {}),
    },
  };
}

export function draftButtonLabel(state: BuilderState): string {
  if (state.drafting) return 'Drafting…';
  return state.drafted ? 'Draft again' : 'Draft it for me';
}

/** What the drafting box says while the job runs, by how long it has been. */
export function draftStatus(state: Pick<BuilderState, 'draftSeconds' | 'draftMode'>): string {
  const seconds = state.draftSeconds;
  if (seconds < 3) return 'Sending your description to your org’s model…';
  if (seconds < 20) {
    return state.draftMode === 'revise'
      ? 'Revising the instructions — applying the change you described…'
      : 'Writing the instructions and picking the tools…';
  }
  return (
    `Still working (${seconds}s). This runs in the background — you can leave this page ` +
    'and the draft will be waiting when you come back.'
  );
}

/** What each run is handed by the agent's triggers — what the instructions can refer to. */
export function triggerValuesOf(state: BuilderState): { name: string; description: string }[] {
  return triggerVariableDescriptors(state.triggers.map((trigger) => trigger.draft));
}

/**
 * Whether the bot may start when something happens to a person: a mail
 * arriving, a message, a meeting ending. Every event there is so far is one
 * person's, and a bot the organization owns has no person behind it, so it
 * is offered none; it still starts on a schedule, after another bot, or
 * when another system sends it something.
 */
export function offersEventWatches(state: BuilderState): boolean {
  return !state.organization;
}

/** The trigger whose editor is open, if one is. */
export function selectedTriggerOf(state: BuilderState): BuilderTrigger | null {
  return state.selection?.type === 'trigger'
    ? (state.triggers[state.selection.index] ?? null)
    : null;
}

/** Whether a `## Heading` for the section is present in the text. */
export function hasSection(instructions: string, heading: string): boolean {
  return new RegExp(`^##\\s+${heading}\\b`, 'mi').test(instructions);
}

/** The model picker's first option: the org default, named when there is one. */
export function defaultModelLabel(models: { label: string; isDefault: boolean }[]): string {
  const fallback = models.find((model) => model.isDefault);
  return `Organization default${fallback ? ` (${fallback.label})` : ''}`;
}

/** One of the agent's act tools, as "Runs without asking" lists it. */
export interface AllowedActionRow {
  name: string;
  label: string;
  allowed: boolean;
  /** The organization locks it as high risk: it always waits, and the switch is off. */
  locked: boolean;
}

/**
 * The agent's act tools, each with whether it runs without asking — only
 * what it was given (a read tool never waits, so it is not listed), in
 * the catalog's words. A tool the organization locks shows off and
 * unswitchable: it always waits.
 */
export function allowedActionRows(
  state: BuilderState,
  catalog: readonly Pick<ToolDescriptor, 'name' | 'title' | 'kind'>[],
  locked: readonly string[]
): AllowedActionRow[] {
  return state.tools
    .map((name) => ({ name, entry: catalog.find((tool) => tool.name === name) }))
    .filter(({ entry }) => entry === undefined || entry.kind !== 'read')
    .map(({ name, entry }) => ({
      name,
      label: entry?.title ?? name,
      allowed: state.allowedActions.includes(name) && !locked.includes(name),
      locked: locked.includes(name),
    }));
}

/** The line under "Runs without asking": what it can and cannot skip. */
export function allowedActionsNote(policy: ActApprovalPolicy): string {
  const base =
    'The bot never changes anything itself: it proposes a batch, and a batch made only of the actions switched on here runs without waiting for you. Tools your organization locks always wait.';
  switch (policy) {
    case 'all':
      return `Your organization requires a person to accept every bot’s changes, so these have no effect right now. ${base}`;
    case 'off':
      return base;
    case 'externally_triggered':
      return `${base} Tasks started by an email, a message or an API call still wait for you — your organization requires it.`;
  }
}

/** One connector whose servers the agent can be kept to some of. */
export interface InstanceChoice {
  connector: string;
  servers: { key: string; label: string; on: boolean }[];
}

/**
 * The connectors to choose servers for: those the agent has a tool of and
 * its owner is connected to more than one server or org of. Every server
 * is on until one is unticked.
 */
export function instanceChoices(
  state: Pick<BuilderState, 'tools' | 'connectorInstances'>,
  catalog: readonly { name: string; connector: string | null }[],
  instances: Readonly<Record<string, readonly { key: string; label: string }[]>>
): InstanceChoice[] {
  const used = new Set(
    catalog.filter((tool) => state.tools.includes(tool.name)).map((tool) => tool.connector)
  );
  return Object.entries(instances)
    .filter(([connector, servers]) => used.has(connector) && servers.length > 1)
    .map(([connector, servers]) => {
      const all = servers.map((server) => server.key);
      return {
        connector,
        servers: servers.map((server) => ({
          ...server,
          on: instanceOn(state.connectorInstances, all, server.key),
        })),
      };
    })
    .sort((a, b) => a.connector.localeCompare(b.connector));
}
