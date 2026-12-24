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
  'project_file_read',
  'project_folder_options',
] as const;

/** Changes a bot makes as its person would, without asking, on a run started from a project. */
export const PROJECT_WORK_TOOLS = [
  'project_deliverable_update',
  'project_change',
  'project_deliverable_add',
  'project_deliverable_remove',
  'project_deliverable_ticket',
  'project_milestone_save',
  'project_milestone_remove',
  'project_charter_draft',
  'project_charter_withdraw',
  'project_risk_save',
  'project_update_draft',
  'project_update_discard',
  'project_request_send',
  'project_file_add',
  'project_file_remove',
  'project_file_details',
] as const;

/** A person's decisions: a bot only ever proposes them to its owner. */
export const PROJECT_OWNER_DECIDES_TOOLS = [
  'project_deliverable_sign_off',
  'project_charter_decide',
  'project_request_answer',
  'project_sponsors_set',
  'project_member_save',
  'project_member_remove',
  'project_delete',
] as const;

/**
 * What only a person does on a project, so it is never given to a run
 * and a bot that calls it is refused: starting one (whoever starts it
 * manages it), bringing in, ruling and asking their own bots, handing
 * their work to one, posting an update, voting on or recording a
 * decision, and where its files are kept.
 */
export const PROJECT_PERSON_TOOLS = [
  'project_create',
  'project_bot_bring',
  'project_bot_remove',
  'project_bots_lead',
  'project_deliverable_hand_to_bot',
  'project_deliverable_ask_bot',
  'project_update_post',
  'project_decision',
  'project_folder_set',
  'project_files_move',
] as const;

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
