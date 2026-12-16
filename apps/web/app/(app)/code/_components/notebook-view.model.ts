/**
 * invariant: cells are named by their place in the file. Cells may be typed in
 * while others run, but not added, moved or removed (`structureLocked`), so a
 * place means the same cell from the moment it is queued to the moment its
 * outputs come back.
 */

import { isRecord, isString } from '@renkei/guards';

export type NotebookViewMode = 'notebook' | 'source';

export interface KernelInfo {
  /**
   * invariant: `kernel` is a real Jupyter kernel in the checkout's
   * environment, `builtin` the sandbox's built-in runner.
   */
  engine: 'kernel' | 'builtin';
  python: string;
  /**
   * invariant: the sandbox instance holding it, as that instance names itself;
   * '' when it does not say.
   */
  instance: string;
}

export interface Notice {
  tone: 'good' | 'bad' | 'info';
  text: string;
}

export interface PackagesState {
  open: boolean;

  text: string;
  installing: boolean;
  /** invariant: what pip said; null until an install has run. */
  log: string | null;
  succeeded: boolean | null;
}

export interface NotebookViewState {
  mode: NotebookViewMode;
  /** invariant: the kernel as last heard; null when it has none, or none is known. */
  kernel: KernelInfo | null;

  running: number | null;

  queue: number[];
  /** invariant: cells that finished since the kernel was last idle, for the summary. */
  ran: number;
  /** invariant: Stop was pressed and the running cell is being interrupted. */
  stopping: boolean;
  /** invariant: the cell that raised and stopped the last run. */
  failed: number | null;
  notice: Notice | null;
  /**
   * invariant: the cell whose run found no kernel and had to start one, when
   * there had been one. The cells above it are no longer defined in the new
   * kernel.
   */
  lostAt: number | null;
  /** invariant: the markdown cell open as text. */
  editing: number | null;
  restarting: boolean;
  packages: PackagesState;
}

export interface CellRun {
  outputs: unknown[];
  executionCount: number | null;
  succeeded: boolean;
  /**
   * invariant: true when this run started the kernel, so nothing earlier cells
   * defined is there.
   */
  started: boolean;
  /**
   * invariant: when this run started the kernel, what the sandbox worker that
   * answered knows became of the last one: reaped unused, or ended. Null when
   * that worker never had one.
   */
  previous: 'idle' | 'ended' | null;
  /** why: a short uptime of the worker that answered tells a restart from another replica. */
  workerUptimeMs: number;
  timedOut: boolean;
  kernel: KernelInfo;
}

export type NotebookViewAction =
  | { type: 'modeChosen'; mode: NotebookViewMode }
  | { type: 'kernelKnown'; kernel: KernelInfo | null }
  /** invariant: the cells run in the order given. */
  | { type: 'runAsked'; cells: number[] }
  | { type: 'cellFinished'; index: number; run: CellRun }
  /** invariant: the sandbox refused, or could not be reached. */
  | { type: 'runRefused'; index: number; error: string; kernelGone: boolean }
  | { type: 'stopAsked' }
  | { type: 'restartAsked' }
  | { type: 'restarted' }
  | { type: 'restartRefused'; error: string }
  | { type: 'noticeDismissed' }
  | { type: 'cellInserted'; index: number; cell: 'code' | 'markdown' }
  | { type: 'cellRemoved'; index: number }
  | { type: 'cellMoved'; from: number; to: number }
  | { type: 'editStarted'; index: number }
  | { type: 'editEnded' }
  | { type: 'packagesToggled' }
  | { type: 'packagesTyped'; text: string }
  | { type: 'installStarted' }
  | { type: 'installFinished'; run: CellRun }
  | { type: 'installRefused'; error: string };

export const initialNotebookView: NotebookViewState = {
  mode: 'notebook',
  kernel: null,
  running: null,
  queue: [],
  ran: 0,
  stopping: false,
  failed: null,
  notice: null,
  lostAt: null,
  editing: null,
  restarting: false,
  packages: { open: false, text: '', installing: false, log: null, succeeded: null },
};

const GONE = 'What earlier cells defined is gone.';

function ago(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 90) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
}

/**
 * why: an instance that answers but never had the kernel means the space's
 * calls now go to another instance than before. Its old one stopped answering
 * and it was moved (packages/sandbox-client/src/routing.ts).
 */
export function lostKernelText(
  run: Pick<CellRun, 'previous' | 'workerUptimeMs'> & { kernel?: KernelInfo },
  before: KernelInfo | null = null
): string {
  // why: the surest sign of all is a kernel that answered on another instance
  // than the one the earlier cells ran on.
  const was = before?.instance;
  const now = run.kernel?.instance;
  if (was && now && was !== now) {
    return `This notebook’s cells are now answered by a different sandbox instance (${now}; the earlier cells ran on ${was}), so a new kernel was started. ${GONE}`;
  }
  if (run.previous === 'idle') {
    return `The kernel was ended after half an hour unused, and a new one was started. ${GONE}`;
  }
  if (run.previous === 'ended') {
    return `The kernel had ended (it crashed, or was closed elsewhere), and a new one was started. ${GONE}`;
  }
  if (run.workerUptimeMs < 60 * 60_000) {
    return `The sandbox restarted ${ago(run.workerUptimeMs)} ago, which ended the kernel, and a new one was started. ${GONE}`;
  }
  return `This space is now served by a different sandbox instance (up ${ago(run.workerUptimeMs)}) than the one that ran the earlier cells, so a new kernel was started. ${GONE}`;
}

/** example: "NameError: name 'x' is not defined", from the last error in the outputs. */
export function raisedIn(outputs: unknown[]): string | null {
  for (let index = outputs.length - 1; index >= 0; index -= 1) {
    const output = outputs[index];
    if (isRecord(output) && output.output_type === 'error') {
      const ename = isString(output.ename) && output.ename ? output.ename : 'Error';
      const evalue = isString(output.evalue) ? output.evalue.split('\n')[0] : '';
      return evalue ? `${ename}: ${evalue}` : ename;
    }
  }
  return null;
}

function printedIn(outputs: unknown[]): string {
  return outputs
    .map((output) => {
      if (!isRecord(output)) return '';
      if (output.output_type === 'stream') {
        return Array.isArray(output.text)
          ? output.text.filter(isString).join('')
          : isString(output.text)
            ? output.text
            : '';
      }
      if (output.output_type === 'error') return `${raisedIn([output]) ?? ''}\n`;
      return '';
    })
    .join('')
    .trim();
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export function notebookViewReducer(
  state: NotebookViewState,
  action: NotebookViewAction
): NotebookViewState {
  switch (action.type) {
    case 'modeChosen':
      return { ...state, mode: action.mode, editing: null };
    case 'kernelKnown':
      // why: what a run said since is newer than what the page asked before
      // it.
      return state.running !== null ? state : { ...state, kernel: action.kernel };
    case 'runAsked': {
      const cells = action.cells.filter(
        (cell) => cell !== state.running && !state.queue.includes(cell)
      );
      if (cells.length === 0 || state.packages.installing || state.restarting) return state;
      if (state.running !== null) {
        return state.stopping ? state : { ...state, queue: [...state.queue, ...cells] };
      }
      return {
        ...state,
        running: cells[0] ?? null,
        queue: cells.slice(1),
        ran: 0,
        stopping: false,
        failed: null,
        notice: null,
        lostAt: null,
      };
    }
    case 'cellFinished': {
      if (action.index !== state.running) return state;
      const { run } = action;
      const lost = run.started && state.kernel !== null;
      // invariant: the first cell of this run to land in the new kernel is
      // where state was lost.
      const lostAt = lost ? (state.lostAt ?? action.index) : state.lostAt;
      const lostNotice: Notice | null = lost
        ? { tone: 'info', text: lostKernelText(run, state.kernel) }
        : null;
      const ran = state.ran + 1;
      if (!run.succeeded) {
        const skipped = state.queue.length;
        const why = state.stopping
          ? 'Stopped.'
          : run.timedOut
            ? 'The cell ran past its ten minutes and was interrupted.'
            : `The cell raised ${raisedIn(run.outputs) ?? 'an error'}.`;
        return {
          ...state,
          kernel: run.kernel,
          running: null,
          queue: [],
          ran: 0,
          stopping: false,
          failed: state.stopping ? null : action.index,
          lostAt,
          notice: {
            tone: state.stopping ? 'info' : 'bad',
            text: `${why}${skipped > 0 ? ` ${plural(skipped, 'cell')} after it ${skipped === 1 ? 'was' : 'were'} not run.` : ''}${lostNotice ? ` ${lostNotice.text}` : ''}`,
          },
        };
      }
      const next = state.queue[0];
      if (next !== undefined) {
        return {
          ...state,
          kernel: run.kernel,
          running: next,
          queue: state.queue.slice(1),
          ran,
          lostAt,
          notice: lostNotice ?? state.notice,
        };
      }
      return {
        ...state,
        kernel: run.kernel,
        running: null,
        queue: [],
        ran: 0,
        stopping: false,
        lostAt,
        // why: a run that lost the kernel on the way keeps saying so. That
        // matters more than a count.
        notice:
          lostNotice ??
          (lostAt !== null
            ? state.notice
            : ran > 1
              ? {
                  tone: 'good',
                  text: `Ran ${plural(ran, 'cell')}. The outputs are unsaved until you save the notebook.`,
                }
              : state.notice),
      };
    }
    case 'runRefused':
      if (action.index !== state.running) return state;
      return {
        ...state,
        kernel: action.kernelGone ? null : state.kernel,
        running: null,
        queue: [],
        ran: 0,
        stopping: false,
        notice: { tone: 'bad', text: action.error },
      };
    case 'stopAsked':
      return state.running === null ? state : { ...state, stopping: true, queue: [] };
    case 'restartAsked':
      return state.running !== null || state.packages.installing
        ? state
        : { ...state, restarting: true, notice: null };
    case 'restarted':
      return {
        ...state,
        restarting: false,
        kernel: null,
        failed: null,
        lostAt: null,
        notice: {
          tone: 'info',
          text: 'The kernel was restarted: nothing is defined until cells are run again. Installed packages are kept.',
        },
      };
    case 'restartRefused':
      return { ...state, restarting: false, notice: { tone: 'bad', text: action.error } };
    case 'noticeDismissed':
      return { ...state, notice: null, lostAt: null };
    case 'cellInserted':
      if (structureLocked(state)) return state;
      return {
        ...state,
        failed: null,
        lostAt: null,
        // why: new text opens ready to type; a code cell is always ready.
        editing: action.cell === 'markdown' ? action.index : null,
      };
    case 'cellRemoved':
    case 'cellMoved':
      return structureLocked(state)
        ? state
        : { ...state, failed: null, lostAt: null, editing: null };
    case 'editStarted':
      return { ...state, editing: action.index };
    case 'editEnded':
      return { ...state, editing: null };
    case 'packagesToggled':
      return state.packages.installing
        ? state
        : { ...state, packages: { ...state.packages, open: !state.packages.open } };
    case 'packagesTyped':
      return { ...state, packages: { ...state.packages, text: action.text } };
    case 'installStarted':
      return state.running !== null || installCommand(state.packages.text) === null
        ? state
        : {
            ...state,
            packages: { ...state.packages, installing: true, log: null, succeeded: null },
          };
    case 'installFinished':
      if (!state.packages.installing) return state;
      return {
        ...state,
        kernel: action.run.kernel,
        packages: {
          ...state.packages,
          installing: false,
          text: action.run.succeeded ? '' : state.packages.text,
          log: printedIn(action.run.outputs) || null,
          succeeded: action.run.succeeded,
        },
      };
    case 'installRefused':
      return {
        ...state,
        packages: { ...state.packages, installing: false, log: action.error, succeeded: false },
      };
  }
}

export function structureLocked(state: NotebookViewState): boolean {
  return state.running !== null || state.queue.length > 0;
}

export function cellStatus(
  state: NotebookViewState,
  index: number
): 'running' | 'queued' | 'failed' | 'idle' {
  if (state.running === index) return 'running';
  if (state.queue.includes(index)) return 'queued';
  if (state.failed === index) return 'failed';
  return 'idle';
}

export interface NotebookContext {
  /**
   * invariant: the person may change the checkout: the chat's owner or an
   * editor, and not in read-only mode.
   */
  canEdit: boolean;
  /** invariant: the file is read from a checkout, not from the git host before a clone. */
  fromCheckout: boolean;
  /** invariant: the file is whole and writable here: not cut short, not too long. */
  editable: boolean;
  /** invariant: the text parses as a notebook. */
  valid: boolean;
}

export function editBlocker(context: NotebookContext): string | null {
  if (!context.valid) return 'This file cannot be read as a notebook.';
  if (!context.fromCheckout) {
    return 'Nothing is cloned yet: send a message so a chat clones the repository, then edit and run.';
  }
  if (!context.canEdit) return 'Only the chat’s owner edits and runs notebooks here.';
  if (!context.editable) return 'The notebook is too long to edit or run from here.';
  return null;
}

export function runBlocker(state: NotebookViewState, context: NotebookContext): string | null {
  const edit = editBlocker(context);
  if (edit) return edit;
  if (state.restarting) return 'The kernel is restarting.';
  if (state.packages.installing) return 'Packages are being installed.';
  if (state.stopping) return 'The running cell is being stopped.';
  return null;
}

export function cellsToRun(
  cells: readonly { type: string; index: number; source: string }[]
): number[] {
  return cells
    .filter((cell) => cell.type === 'code' && cell.source.trim() !== '')
    .map((cell) => cell.index);
}

/**
 * why: empty when the cell that found the kernel gone is the first there is,
 * as nothing above it is there to bring back.
 */
export function cellsToRecover(
  state: NotebookViewState,
  cells: readonly { type: string; index: number; source: string }[]
): number[] {
  const lostAt = state.lostAt;
  if (lostAt === null) return [];
  const upTo = cellsToRun(cells).filter((index) => index <= lostAt);
  return upTo.length > 1 ? upTo : [];
}

export function kernelLabel(state: NotebookViewState): string {
  if (state.restarting) return 'Restarting the kernel…';
  if (state.running !== null) {
    const waiting = state.queue.length;
    return state.stopping ? 'Stopping…' : `Running${waiting > 0 ? ` · ${waiting} waiting` : ''}…`;
  }
  if (state.packages.installing) return 'Installing packages…';
  if (!state.kernel) return 'No kernel yet · starts on the first run';
  const python = state.kernel.python ? `Python ${state.kernel.python}` : 'Python';
  return `${python} · ${state.kernel.engine === 'kernel' ? 'Jupyter kernel' : 'built-in kernel'} · idle`;
}

/**
 * security: names, versions and the few flags pip takes, on one line, so what
 * was typed can only ever be one command.
 */
const PACKAGE_SPEC = /^[A-Za-z0-9_.\-[\],<>=!~@:/+ ]+$/;

export function installCommand(text: string): string | null {
  const typed = text.trim();
  // security: a line break is refused, not folded away. What was typed is one
  // command or nothing.
  if (/[\r\n]/.test(typed)) return null;
  const spec = typed.replace(/\s+/g, ' ');
  if (!spec || !PACKAGE_SPEC.test(spec)) return null;
  return `%pip install ${spec}`;
}

export function installBlocker(state: NotebookViewState): string | null {
  if (state.packages.installing) return 'Installing…';
  if (state.running !== null) return 'Wait for the running cells, or stop them.';
  if (!state.packages.text.trim()) return 'Name the packages to install.';
  if (installCommand(state.packages.text) === null) {
    return 'Use package names as pip takes them, such as pandas or requests==2.32.';
  }
  return null;
}

export function readRunAnswer(
  status: number,
  body: unknown
): { ok: true; run: CellRun } | { ok: false; error: string; kernelGone: boolean } {
  const record = isRecord(body) ? body : {};
  const run = isRecord(record.run) ? record.run : null;
  const kernel = run && isRecord(run.kernel) ? run.kernel : null;
  if (status >= 200 && status < 300 && run && kernel && Array.isArray(run.outputs)) {
    return {
      ok: true,
      run: {
        outputs: run.outputs,
        executionCount: typeof run.executionCount === 'number' ? run.executionCount : null,
        succeeded: run.succeeded === true,
        started: run.started === true,
        previous: run.previous === 'idle' || run.previous === 'ended' ? run.previous : null,
        workerUptimeMs: typeof run.workerUptimeMs === 'number' ? run.workerUptimeMs : 0,
        timedOut: run.timedOut === true,
        kernel: {
          engine: kernel.engine === 'kernel' ? 'kernel' : 'builtin',
          python: isString(kernel.python) ? kernel.python : '',
          instance: isString(kernel.instance) ? kernel.instance : '',
        },
      },
    };
  }
  return {
    ok: false,
    error: isString(record.error) && record.error ? record.error : 'The cell could not be run.',
    // why: 410 means the kernel ended under the cell. A run's answer is begun
    // before the cell ends, so its refusal carries the status in its body.
    kernelGone: (typeof record.status === 'number' ? record.status : status) === 410,
  };
}

export function readKernelAnswer(body: unknown): KernelInfo | null {
  const kernel = isRecord(body) && isRecord(body.kernel) ? body.kernel : null;
  if (!kernel) return null;
  return {
    engine: kernel.engine === 'kernel' ? 'kernel' : 'builtin',
    python: isString(kernel.python) ? kernel.python : '',
    instance: isString(kernel.instance) ? kernel.instance : '',
  };
}
