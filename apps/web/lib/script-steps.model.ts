/**
 * A tool script's steps as its card shows them (lib/chat/execute-tools.ts):
 * the steps the program named with `run.step`, each as it stands, and the
 * one line that says where it is. A script that names no steps has none
 * to list, and its card says only how many calls it has made.
 */

export interface ScriptStep {
  name: string;
  state: 'working' | 'done' | 'failed' | 'kept';
  calls: number;
  error?: string;
}

export interface ScriptStepRow {
  name: string;
  state: ScriptStep['state'];
  /** What is said beside the name. */
  says: string;
  /** Why it failed, when it did. */
  error: string | null;
}

export interface ScriptStepsView {
  rows: ScriptStepRow[];
  /** Steps the program named past the ones listed. */
  more: string | null;
  /** Where the script is, for the card's line: the step it is in, and how many are done. */
  line: string | null;
}

const STATES: readonly ScriptStep['state'][] = ['working', 'done', 'failed', 'kept'];

/** Steps as they were kept with a call (a bot's turn, a chat's run), read; none for anything else. */
export function scriptStepsOf(value: unknown): ScriptStep[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown): ScriptStep[] => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { name, state, calls, error }: Record<string, unknown> = { ...entry };
    const known = STATES.find((one) => one === state);
    if (typeof name !== 'string' || !known) return [];
    return [
      {
        name,
        state: known,
        calls: typeof calls === 'number' ? calls : 0,
        ...(typeof error === 'string' ? { error } : {}),
      },
    ];
  });
}

const calls = (n: number) => `${n} call${n === 1 ? '' : 's'}`;

function says(step: ScriptStep, running: boolean): string {
  const made = step.calls > 0 ? ` · ${calls(step.calls)}` : '';
  if (step.state === 'kept') return 'Done earlier';
  if (step.state === 'done') return `Done${made}`;
  if (step.state === 'failed') return `Did not finish${made}`;
  // A step still open when the script has ended was cut off.
  return running ? `Working${made}` : `Not finished${made}`;
}

/**
 * The steps and the card's line. `running` is whether the script is
 * still going: a step left open by one that has ended was cut off.
 */
export function scriptStepsView(
  script: { steps: ScriptStep[]; unlisted: number } | null | undefined,
  running: boolean
): ScriptStepsView {
  const steps = script?.steps ?? [];
  if (steps.length === 0) return { rows: [], more: null, line: null };
  const unlisted = script?.unlisted ?? 0;
  const total = steps.length + unlisted;
  const finished = steps.filter((step) => step.state === 'done' || step.state === 'kept').length;
  // Several may be open at once; the latest named is the one to say.
  const current = running ? [...steps].reverse().find((step) => step.state === 'working') : null;
  const count = `${finished} of ${total} step${total === 1 ? '' : 's'} done`;
  return {
    rows: steps.map((step) => ({
      name: step.name,
      state: step.state,
      says: says(step, running),
      error: step.error ?? null,
    })),
    more: unlisted > 0 ? `and ${unlisted} more` : null,
    line: current ? `${current.name} · ${count}` : count,
  };
}
