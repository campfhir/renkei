/**
 * why: the Bitbucket panel's model (pipelines-page.model.ts) is this one's
 * twin. What differs is what GitHub changes: many workflow files where
 * Bitbucket has one (so the editor carries a name), and no run form.
 */

import type { ActionsSetup, WorkflowFile } from '@/lib/code/github-actions';
import { workflowFileName } from '@/lib/code/workflow-file-name';
import type { Committed } from './pipelines-page.model';

export interface ActionsPageSetup extends ActionsSetup {
  access: {
    /**
     * invariant: why the switch and the variables cannot be changed from here;
     * null when they can.
     */
    configureNeeds: string | null;
  };
}

export interface WorkflowDraft {
  /**
   * invariant: true for a file that is not on the branch yet: its name is still
   * the person's to set.
   */
  isNew: boolean;
  name: string;
  text: string;
  message: string;
}

export interface ActionsState {
  setup: ActionsPageSetup | null;
  loadError: string | null;
  error: string | null;
  busy: boolean;
  fileDraft: WorkflowDraft | null;
  committed: (Committed & { name: string }) | null;
}

export const initialActions: ActionsState = {
  setup: null,
  loadError: null,
  error: null,
  busy: false,
  fileDraft: null,
  committed: null,
};

export type ActionsAction =
  | { type: 'loaded'; setup: ActionsPageSetup }
  | { type: 'loadFailed'; error: string }
  | { type: 'sent'; what: 'flip' | 'file' }
  | { type: 'failed'; error: string }
  | { type: 'flipped' }
  | { type: 'fileOpening' }
  | { type: 'fileOpenFailed'; error: string }
  | {
      type: 'fileOpened';
      /** invariant: null for a new file. */
      name: string | null;
      text: string | null;
    }
  | { type: 'fileChanged'; field: 'name' | 'text' | 'message'; value: string }
  | { type: 'fileCancelled' }
  | { type: 'fileCommitted'; committed: (Committed & { name: string }) | null };

export function actionsReducer(state: ActionsState, action: ActionsAction): ActionsState {
  switch (action.type) {
    case 'loaded':
      return { ...state, setup: action.setup, loadError: null };
    case 'loadFailed':
      return { ...state, loadError: action.error };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'failed':
      return { ...state, busy: false, error: action.error };
    case 'flipped':
      return { ...state, busy: false };

    case 'fileOpening':
      return { ...state, busy: true, error: null, committed: null };
    case 'fileOpenFailed':
      return { ...state, busy: false, error: action.error };
    case 'fileOpened':
      return {
        ...state,
        busy: false,
        fileDraft: {
          isNew: action.name === null,
          name: action.name ?? '',
          text: action.text ?? '',
          message: action.name === null ? 'Add a workflow' : `Update ${action.name}`,
        },
      };
    case 'fileChanged': {
      if (!state.fileDraft) return state;
      const next = { ...state.fileDraft, [action.field]: action.value };
      // invariant: a new file's commit message follows its name until the
      // person writes their own.
      if (
        action.field === 'name' &&
        state.fileDraft.isNew &&
        state.fileDraft.message === commitMessageFor(state.fileDraft.name)
      ) {
        next.message = commitMessageFor(action.value);
      }
      return { ...state, fileDraft: next };
    }
    case 'fileCancelled':
      return { ...state, fileDraft: null };
    case 'fileCommitted':
      return { ...state, busy: false, fileDraft: null, committed: action.committed };
  }
}

export function commitMessageFor(name: string): string {
  const file = workflowFileName(name);
  return file ? `Add ${file}` : 'Add a workflow';
}

export function canCommitWorkflow(state: ActionsState): boolean {
  const draft = state.fileDraft;
  return (
    !state.busy && draft !== null && workflowFileName(draft.name) !== null && !!draft.text.trim()
  );
}

export function workflowRequest(draft: WorkflowDraft): {
  name: string;
  text: string;
  message: string;
} {
  return {
    name: workflowFileName(draft.name) ?? draft.name.trim(),
    text: draft.text,
    message: draft.message.trim(),
  };
}

/** invariant: null when the name can be used, or while nothing is typed. */
export function workflowNameProblem(
  draft: WorkflowDraft,
  existing: readonly WorkflowFile[]
): string | null {
  if (!draft.isNew || !draft.name.trim()) return null;
  const name = workflowFileName(draft.name);
  if (!name) return 'A file name like ci.yml: letters, digits, dots, dashes, ending .yml or .yaml.';
  if (existing.some((file) => file.name.toLowerCase() === name.toLowerCase())) {
    return `${name} is already a workflow; edit that one instead.`;
  }
  return null;
}

export function committedReminder(state: ActionsState): string {
  return state.setup?.enabled === false ? ' Turn Actions on above to run it.' : '';
}

export function canConfigure(state: ActionsState, canEdit: boolean): boolean {
  return canEdit && state.setup?.access.configureNeeds === null;
}

export function workflowsLine(
  setup: Pick<ActionsSetup, 'workflows' | 'workflowsError'>,
  branchLabel: string
): string {
  if (setup.workflows === null) return setup.workflowsError ?? 'Could not be checked.';
  if (setup.workflows.length === 0) return `No workflow files on ${branchLabel} yet.`;
  return `${setup.workflows.length} on ${branchLabel}.`;
}

export function branchLabel(branch: string): string {
  return branch || 'the default branch';
}
