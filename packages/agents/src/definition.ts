/**
 * invariant: an agent is a set of instructions and the tools it may use.
 * There is no plan here: no steps, branches or loops for the platform to
 * walk. The agent works out which tools to call, in what order, and when to
 * try again.
 *
 * invariant: the hard limits around that autonomy live in the org's
 * settings and the engine, not in the definition. Active runtime
 * (agentRunTimeoutMinutes, default 30) counts only the time the agent holds
 * control, not waits on a person. Tool calls (agentRunToolCallBudget,
 * default 150) are per run. A tool that changes something is never called
 * by the agent: it is STAGED as an action batch that a separate executor
 * runs once accepted (action-batch.ts).
 *
 * why: the validator does not require the INSTRUCTION_SECTIONS headings.
 * They are a convention for the model and the reader, and a person who
 * writes their own instructions in a different shape is still writing
 * instructions.
 *
 * invariant: CLIENT-SAFE. The builder imports this module into the browser.
 */

import { validateTriggerDrafts, type TriggerDraft } from './triggers';

/**
 * invariant: in order. `asks` is the question a section answers, which is
 * what the drafting prompt asks the model to fill in.
 */
export const INSTRUCTION_SECTIONS: readonly { heading: string; asks: string }[] = [
  { heading: 'Goal', asks: 'What outcome this bot exists to produce, in one or two sentences.' },
  {
    heading: 'Context',
    asks:
      'What the bot starts from — what triggers it and what that input contains — and any ' +
      'background it needs (who is involved, which systems are the source of truth).',
  },
  {
    heading: 'Approach',
    asks:
      'The suggested way to get there as a short numbered list. A guide, not a script: the ' +
      'bot may reorder, skip or retry as the situation calls for.',
  },
  {
    heading: 'Tools',
    asks: 'Which of the selected tools serve which part of the work, and anything to know about using them.',
  },
  {
    heading: 'Actions',
    asks:
      'The changes the bot may propose (tickets, messages, updates) and what each should ' +
      'contain. These are staged for acceptance, never made directly.',
  },
  {
    heading: 'Done when',
    asks: 'How the bot knows the goal is met — and when there is nothing to do at all.',
  },
  {
    heading: 'Rules',
    asks: 'Hard constraints: what never to do, what must always hold, when to ask a person.',
  },
];

export function instructionsSkeleton(): string {
  return INSTRUCTION_SECTIONS.map((section) => `## ${section.heading}\n\n`).join('\n');
}

export const MAX_INSTRUCTIONS_CHARS = 30_000;
/** why: every tool is a schema in every model call. */
export const MAX_AGENT_TOOLS = 60;
/**
 * why: a sanity bound, not a style rule. Guardrails are injected in full on
 * purpose, so length is the owner's cost choice; this only stops a paste
 * accident from parking a megabyte in every prompt.
 */
export const MAX_GUARDRAILS_CHARS = 1_000_000;
/**
 * invariant: four days. Past it a staged action batch is treated as
 * declined, and an `ask_person` call that set no wait of its own as
 * unanswered.
 */
export const APPROVAL_DEFAULT_TIMEOUT_HOURS = 96;
/**
 * why: for when no org settings are in hand. It matches the org setting's
 * default (agentApprovalMaxWaitDays = 14); the live setting binds at pause
 * time.
 */
export const DEFAULT_APPROVAL_WAIT_CAP_HOURS = 14 * 24;
/**
 * why: spaces are allowed mid-name because API-trigger input names are
 * labels people read, not identifiers. Not at either end, which the
 * normalizer's trim guarantees before validation sees them.
 */
export const VARIABLE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9 _.-]{0,63}$/;

/**
 * invariant: a run snapshots this (agent_runs.definition_snapshot) and
 * executes the instructions and tool set as they were when it started,
 * even if the agent is edited while it runs or waits.
 */
export interface AgentDefinition {
  instructions: string;
  /** invariant: deduplicated, in the owner's chosen order. */
  tools: string[];
}

export function isAgentDefinition(value: unknown): value is AgentDefinition {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const doc: { instructions?: unknown; tools?: unknown } = value;
  return (
    typeof doc.instructions === 'string' &&
    Array.isArray(doc.tools) &&
    doc.tools.every((tool) => typeof tool === 'string')
  );
}

export function parseAgentDefinition(value: unknown): AgentDefinition | null {
  return isAgentDefinition(value)
    ? { instructions: value.instructions, tools: [...value.tools] }
    : null;
}

export interface AgentDraft {
  name: string;
  instructions: string;
  tools: string[];
  triggers: TriggerDraft[];
  /**
   * invariant: no trigger is needed to be on. An agent that is on with none
   * starts nothing by itself, and is asked in a chat or run by hand.
   */
  enabled: boolean;
  /** invariant: null is the org default. */
  llmModelId: string | null;
  /**
   * invariant: the owner's standing rules, injected IN FULL into every model
   * call and binding over the instructions where the two conflict. Null is
   * none.
   */
  guardrails: string | null;
  /**
   * why: every bot may ask its owner (the free `ask_person` tool). This was
   * a choice once, is stored as true by every save, and is read by nothing.
   * It stays for the rows and files that still carry it.
   */
  canAskQuestions: boolean;
  /**
   * invariant: the act tool names, from `tools`, that a staged batch may
   * carry without waiting for the owner. A batch holding anything else
   * waits, as does one holding a tool the organization locks as high risk,
   * or one the org's policy holds (act-approval.ts). Empty by default: a new
   * agent proposes, a person accepts.
   */
  allowedActions: string[];
  /**
   * invariant: the servers and orgs the agent is kept to, by connector key
   * (`mirth:<id>`, `salesforce:<org>`): its tools take the server as an
   * argument, and a run may only name these. A product with none named is
   * left whole; absent or empty is every one its owner is connected to.
   */
  connectorInstances?: string[];
  /**
   * security: naming a bot here is the owner's consent. A bot never reaches
   * one it was not given.
   *
   * invariant: ids of the owner's other bots, which this one is told about
   * at the start of a task and may hand part of the task to. Absent or empty
   * is none: it works alone unless a chat puts it beside others.
   */
  teammates?: string[];
}

export interface ValidationIssue {
  /** example: 'instructions', 'tools.2' or 'triggers.0'. */
  path: string;
  message: string;
}

export interface ToolDescriptorLike {
  name: string;
  appOnly: boolean;
}

/** invariant: never rejects; that is validateAgentDraft's job. */
export function normalizeAgentDraft(draft: AgentDraft): AgentDraft {
  const guardrails = draft.guardrails?.trim() ? draft.guardrails : null;
  return {
    ...draft,
    name: draft.name.trim(),
    // why: trailing whitespace only. Leading indentation can be meaningful in
    // Markdown, and the editor's own blank skeleton lines are harmless.
    instructions: draft.instructions.trimEnd(),
    tools: [...new Set(draft.tools.map((tool) => tool.trim()).filter(Boolean))],
    guardrails,
    // why: every bot may ask; nothing switches it off any more (see `AgentDraft`).
    canAskQuestions: true,
    // why: an allowed action for a tool the agent was later stripped of means nothing.
    allowedActions: [
      ...new Set((draft.allowedActions ?? []).map((tool) => tool.trim()).filter(Boolean)),
    ]
      .filter((tool) => draft.tools.map((entry) => entry.trim()).includes(tool))
      .sort(),
    connectorInstances: [
      ...new Set((draft.connectorInstances ?? []).map((key) => key.trim()).filter(Boolean)),
    ].sort(),
    teammates: [...new Set((draft.teammates ?? []).map((id) => id.trim()).filter(Boolean))].sort(),
  };
}

export function instructionsHaveContent(instructions: string): boolean {
  return instructions
    .split('\n')
    .some((line) => line.trim().length > 0 && !/^#{1,6}\s/.test(line.trim()));
}

export function validateAgentDraft(
  draft: AgentDraft,
  /** why: the OWNER's tool projection, because the agent runs on the owner's grants. */
  tools: ToolDescriptorLike[]
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const available = new Map(tools.map((tool) => [tool.name, tool]));

  if (draft.name.trim().length === 0) {
    issues.push({ path: 'name', message: 'Give the bot a name.' });
  }
  if (draft.name.trim().length > 200) {
    issues.push({ path: 'name', message: 'Keep the name under 200 characters.' });
  }
  if (!instructionsHaveContent(draft.instructions)) {
    issues.push({
      path: 'instructions',
      message: 'Write the instructions — what the bot should achieve and how.',
    });
  }
  if (draft.instructions.length > MAX_INSTRUCTIONS_CHARS) {
    issues.push({
      path: 'instructions',
      message: `Keep the instructions under ${MAX_INSTRUCTIONS_CHARS.toLocaleString()} characters.`,
    });
  }
  if ((draft.guardrails?.length ?? 0) > MAX_GUARDRAILS_CHARS) {
    issues.push({
      path: 'guardrails',
      message: `The guardrails document is too long to inject — keep it under ${MAX_GUARDRAILS_CHARS.toLocaleString()} characters.`,
    });
  }
  if (draft.tools.length > MAX_AGENT_TOOLS) {
    issues.push({
      path: 'tools',
      message: `Select at most ${MAX_AGENT_TOOLS} tools — every one is described to the model on every call.`,
    });
  }
  draft.tools.forEach((name, index) => {
    const tool = available.get(name);
    if (!tool) {
      issues.push({
        path: `tools.${index}`,
        message: `The tool "${name}" is not available to this bot's owner — remove it or connect the account it needs.`,
      });
    } else if (tool.appOnly) {
      issues.push({
        path: `tools.${index}`,
        message: `The tool "${name}" only works inside the app and cannot be given to a bot.`,
      });
    }
  });

  issues.push(
    ...validateTriggerDrafts(draft.triggers).map((issue) => ({
      path: `triggers.${issue.index}`,
      message: issue.message,
    }))
  );
  return issues;
}

export function agentDefinitionOf(row: { instructions: string; tools: unknown }): AgentDefinition {
  return {
    instructions: row.instructions,
    tools: Array.isArray(row.tools)
      ? row.tools.filter((tool): tool is string => typeof tool === 'string')
      : [],
  };
}
