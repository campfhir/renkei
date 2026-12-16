/**
 * A bot working on a project (apps/web/lib/projects): the names of the
 * project tools, and what a run that was started from a project is given.
 *
 * A bot does on a project what the person who brought it in may do
 * there, and the tools themselves hold it to that (the web app's
 * lib/mcp-tools/projects). Two things are decided here, for the engine:
 *
 * - A run started from a project (its opening carries the project it
 *   is for) may use the project tools whether or not its owner ticked
 *   them for the bot, and makes the everyday changes — moving its
 *   deliverable along, changing the plan where its person may — without
 *   waiting: putting the bot on the work was the go-ahead.
 * - What is a person's to decide (signing work off, saying yes to a
 *   charter) is never the bot's to do alone, in any run: it proposes,
 *   and its owner accepts. No "runs without asking" setting lifts that.
 */

import { isRecord } from '@renkei/guards';

export const PROJECT_READ_TOOLS = [
  'project_list',
  'project_read',
  'project_deliverable_read',
] as const;

/** Changes a bot makes as its person would, without asking, on a run started from a project. */
export const PROJECT_WORK_TOOLS = [
  'project_deliverable_update',
  'project_update',
  'project_deliverable_add',
  'project_deliverable_ticket',
  'project_milestone_save',
  'project_charter_draft',
  'project_update_draft',
] as const;

/** A person's decisions: a bot only ever proposes them to its owner. */
export const PROJECT_OWNER_DECIDES_TOOLS = [
  'project_deliverable_sign_off',
  'project_charter_decide',
] as const;

/**
 * Starting a project: a person's alone (whoever starts one manages it),
 * so it is never given to a run; a bot that calls it is refused.
 */
export const PROJECT_START_TOOL = 'project_create';

export const PROJECT_TOOLS: readonly string[] = [
  ...PROJECT_READ_TOOLS,
  ...PROJECT_WORK_TOOLS,
  ...PROJECT_OWNER_DECIDES_TOOLS,
];

/** The project a run was started for, from its opening; null for any other run. */
export function projectOfRun(run: { triggerKind: string; initialState: unknown }): string | null {
  // Only the app's own project code starts a 'chat' run with a project
  // in its opening; a payload from outside never makes one.
  if (run.triggerKind !== 'chat' || !isRecord(run.initialState)) return null;
  const { project } = run.initialState;
  return typeof project === 'string' && project ? project : null;
}

/** The tools a run may use: the bot's own, and on a project run the project tools. */
export function toolsForRun(tools: readonly string[], onProject: boolean): string[] {
  return onProject ? [...new Set([...tools, ...PROJECT_TOOLS])] : [...tools];
}

/**
 * The actions a run makes without waiting for its owner: the bot's own
 * list, on a project run the everyday project changes too, and never a
 * person's decision.
 */
export function allowedActionsForRun(allowed: readonly string[], onProject: boolean): Set<string> {
  const set = new Set([...allowed, ...(onProject ? PROJECT_WORK_TOOLS : [])]);
  for (const tool of PROJECT_OWNER_DECIDES_TOOLS) set.delete(tool);
  return set;
}
