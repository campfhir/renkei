export interface CliBuild {
  file: string;
  os: 'macos' | 'linux' | 'windows';
  arch: 'arm64' | 'amd64';
  label: string;
}

export interface Machine {
  /** vendor: `navigator.userAgent`. */
  userAgent: string;
  /**
   * vendor: `navigator.userAgentData.architecture` where the browser gives
   * it: "arm" or "x86".
   */
  architecture?: string;
}

function osOf(userAgent: string): CliBuild['os'] | null {
  if (/Windows/.test(userAgent)) return 'windows';
  // vendor: an iPhone's user agent says "like Mac OS X"; there is no CLI for
  // it.
  if (/iPhone|iPad|Android/.test(userAgent)) return null;
  if (/Mac OS X|Macintosh/.test(userAgent)) return 'macos';
  if (/Linux|X11/.test(userAgent)) return 'linux';
  return null;
}

/**
 * vendor: a Mac's browser claims Intel whatever is inside, and Macs sold
 * today are Apple silicon, so that is the guess there; elsewhere it is
 * x86-64.
 *
 * invariant: null when nothing fits (a phone, or a server with no builds).
 */
export function suggestedBuild(builds: readonly CliBuild[], machine: Machine): CliBuild | null {
  const os = osOf(machine.userAgent);
  const mine = builds.filter((build) => build.os === os);
  const said =
    machine.architecture === 'arm' ? 'arm64' : machine.architecture === 'x86' ? 'amd64' : null;
  const arch = said ?? (os === 'macos' ? 'arm64' : 'amd64');
  return mine.find((build) => build.arch === arch) ?? mine[0] ?? null;
}

export function downloadPath(build: CliBuild): string {
  return `/api/cli/downloads/${build.file}`;
}

export function installLines(build: CliBuild, origin: string): string {
  const from = `${origin}${downloadPath(build)}`;
  if (build.os === 'windows') {
    return [`curl.exe -fL -o renkei.exe ${from}`, `.\\renkei.exe login --server ${origin}`].join(
      '\n'
    );
  }
  return [
    `curl -fL -o renkei ${from}`,
    'chmod +x renkei && sudo mv renkei /usr/local/bin/',
    `renkei login --server ${origin}`,
  ].join('\n');
}

export interface CliDialogState {
  open: boolean;
  /**
   * invariant: the file of the build the dialog is on; null when there is
   * none to be on.
   */
  chosen: string | null;
}

export type CliDialogAction =
  | { type: 'opened'; builds: readonly CliBuild[]; machine: Machine }
  | { type: 'chosen'; file: string }
  | { type: 'closed' };

export const closedCliDialog: CliDialogState = { open: false, chosen: null };

export function cliDialogReducer(state: CliDialogState, action: CliDialogAction): CliDialogState {
  switch (action.type) {
    case 'opened': {
      // invariant: a build the person picked before stays picked; else the
      // one that fits their machine.
      const kept = action.builds.find((build) => build.file === state.chosen);
      const first = kept ?? suggestedBuild(action.builds, action.machine) ?? action.builds[0];
      return { open: true, chosen: first?.file ?? null };
    }
    case 'chosen':
      return { ...state, chosen: action.file };
    case 'closed':
      return { ...state, open: false };
  }
}

export function chosenBuild(builds: readonly CliBuild[], state: CliDialogState): CliBuild | null {
  return builds.find((build) => build.file === state.chosen) ?? null;
}

export function fitsThisMachine(
  builds: readonly CliBuild[],
  machine: Machine,
  state: CliDialogState
): boolean {
  return state.chosen !== null && suggestedBuild(builds, machine)?.file === state.chosen;
}
