import type { PipelineRun, PipelineSetup } from '@/lib/code/bitbucket-pipelines';

export interface Setup extends PipelineSetup {
  access: {
    /** invariant: why the switch cannot be flipped from here; null when it can. */
    configureNeeds: string | null;
    /** invariant: why variables cannot be set from here; null when they can. */
    variablesNeeds: string | null;
  };
}

export interface FileDraft {
  text: string;
  message: string;
}

export interface RunDraft {
  ref: string;
  refType: 'branch' | 'tag';
  pattern: string;
}

export interface Committed {
  ref: string;
  url: string;
}

export interface PipelinesState {
  /** invariant: null until the first read answers. */
  setup: Setup | null;
  loadError: string | null;
  /** invariant: the last change Bitbucket refused. */
  error: string | null;
  busy: boolean;
  runDraft: RunDraft | null;
  /** invariant: the run just started from here, named until the next start. */
  started: PipelineRun | null;
  fileDraft: FileDraft | null;
  /**
   * invariant: where the file just committed from here went, until the editor
   * opens again.
   */
  committed: Committed | null;
}

export const initialPipelines: PipelinesState = {
  setup: null,
  loadError: null,
  error: null,
  busy: false,
  runDraft: null,
  started: null,
  fileDraft: null,
  committed: null,
};

export type PipelinesAction =
  | { type: 'loaded'; setup: Setup }
  | { type: 'loadFailed'; error: string }
  | { type: 'sent'; what: 'flip' | 'run' | 'file' }
  /** invariant: a refused change leaves every editor as it was. */
  | { type: 'failed'; error: string }
  | { type: 'flipped' }
  | { type: 'fileOpening' }
  | { type: 'fileOpenFailed'; error: string }
  | { type: 'fileOpened'; text: string | null }
  | { type: 'fileChanged'; field: 'text' | 'message'; value: string }
  | { type: 'fileCancelled' }
  | { type: 'fileCommitted'; committed: Committed | null }
  | { type: 'runOpened'; defaultRef: string }
  | { type: 'runChanged'; field: 'ref' | 'pattern'; value: string }
  | { type: 'runTypeChanged'; value: string }
  | { type: 'runCancelled' }
  | { type: 'runStarted'; run: PipelineRun | null };

export function pipelinesReducer(state: PipelinesState, action: PipelinesAction): PipelinesState {
  switch (action.type) {
    case 'loaded':
      return { ...state, setup: action.setup, loadError: null };
    case 'loadFailed':
      return { ...state, loadError: action.error };
    case 'sent':
      return {
        ...state,
        busy: true,
        error: null,
        ...(action.what === 'run' ? { started: null } : {}),
      };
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
          text: action.text ?? '',
          message:
            action.text === null ? 'Add bitbucket-pipelines.yml' : 'Update bitbucket-pipelines.yml',
        },
      };
    case 'fileChanged':
      return state.fileDraft
        ? { ...state, fileDraft: { ...state.fileDraft, [action.field]: action.value } }
        : state;
    case 'fileCancelled':
      return { ...state, fileDraft: null };
    case 'fileCommitted':
      return { ...state, busy: false, fileDraft: null, committed: action.committed };

    case 'runOpened':
      return { ...state, runDraft: { ref: action.defaultRef, refType: 'branch', pattern: '' } };
    case 'runChanged':
      return state.runDraft
        ? { ...state, runDraft: { ...state.runDraft, [action.field]: action.value } }
        : state;
    case 'runTypeChanged':
      return state.runDraft
        ? {
            ...state,
            runDraft: { ...state.runDraft, refType: action.value === 'tag' ? 'tag' : 'branch' },
          }
        : state;
    case 'runCancelled':
      return { ...state, runDraft: null };
    case 'runStarted':
      return { ...state, busy: false, runDraft: null, started: action.run };
  }
}

export function textRows(text: string, min: number, max: number): number {
  return Math.max(min, Math.min(max, text.split('\n').length + 1));
}

export function canCommit(state: PipelinesState): boolean {
  return !state.busy && state.fileDraft !== null && !!state.fileDraft.text.trim();
}

export function fileRequest(draft: FileDraft): { text: string; message: string } {
  return { text: draft.text, message: draft.message.trim() };
}

export function committedReminder(state: PipelinesState): string {
  return state.setup?.enabled === false ? ' Turn Pipelines on above to run it.' : '';
}

/** invariant: offered while Pipelines is not known to be off. */
export function canRun(state: PipelinesState, canEdit: boolean): boolean {
  return canEdit && state.setup !== null && state.setup.enabled !== false;
}

export function canStartRun(state: PipelinesState): boolean {
  return !state.busy && state.runDraft !== null && !!state.runDraft.ref.trim();
}

/** invariant: an empty pattern stands for the ref's default pipeline. */
export function runRequest(draft: RunDraft): RunDraft {
  return { ref: draft.ref.trim(), refType: draft.refType, pattern: draft.pattern.trim() };
}

/** example: 45s, 5m 12s, 2h 3m. */
export function duration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export type Tone = 'green' | 'red' | 'blue' | 'gray';

export function runStatePill(state: string): { tone: Tone; label: string } {
  const upper = state.toUpperCase();
  const tone: Tone =
    upper === 'SUCCESSFUL' || upper === 'PASSED'
      ? 'green'
      : upper === 'FAILED' || upper === 'ERROR'
        ? 'red'
        : upper === 'IN_PROGRESS' || upper === 'RUNNING' || upper === 'PENDING'
          ? 'blue'
          : 'gray';
  const label = state
    ? state.charAt(0) + state.slice(1).toLowerCase().replace(/_/g, ' ')
    : 'Unknown';
  return { tone, label };
}

/** invariant: null when the name is not `workspace/slug`. */
export function pipelinesUrl(repoFullName: string): string | null {
  const [workspace, repoSlug] = repoFullName.split('/');
  return workspace && repoSlug
    ? `https://bitbucket.org/${encodeURIComponent(workspace)}/${encodeURIComponent(repoSlug)}/pipelines`
    : null;
}

export function branchLabel(branch: string): string {
  return branch || 'the default branch';
}
