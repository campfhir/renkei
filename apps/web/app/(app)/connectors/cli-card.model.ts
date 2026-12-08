/**
 * The Renkei CLI card on the Connectors page and its download dialog:
 * which build is offered to the person looking, which one they have
 * chosen instead, and the lines they paste to install it.
 */

export interface CliBuild {
  file: string;
  os: 'macos' | 'linux' | 'windows';
  arch: 'arm64' | 'amd64';
  label: string;
}

/** What a browser says about the machine it runs on. */
export interface Machine {
  /** `navigator.userAgent`. */
  userAgent: string;
  /** `navigator.userAgentData.architecture` where the browser gives it: "arm" or "x86". */
  architecture?: string;
}

function osOf(userAgent: string): CliBuild['os'] | null {
  if (/Windows/.test(userAgent)) return 'windows';
  // An iPhone's user agent says "like Mac OS X": there is no CLI for it.
  if (/iPhone|iPad|Android/.test(userAgent)) return null;
  if (/Mac OS X|Macintosh/.test(userAgent)) return 'macos';
  if (/Linux|X11/.test(userAgent)) return 'linux';
  return null;
}

/**
 * The build for the person's machine, as far as the browser tells: their
 * system's, and their processor's when it says. A Mac's browser claims
 * Intel whatever is inside, and Macs sold today are Apple silicon, so
 * that is the guess there; elsewhere it is x86-64. Null when nothing fits
 * (a phone, or a server with no builds).
 */
export function suggestedBuild(builds: readonly CliBuild[], machine: Machine): CliBuild | null {
  const os = osOf(machine.userAgent);
  const mine = builds.filter((build) => build.os === os);
  const said =
    machine.architecture === 'arm' ? 'arm64' : machine.architecture === 'x86' ? 'amd64' : null;
  const arch = said ?? (os === 'macos' ? 'arm64' : 'amd64');
  return mine.find((build) => build.arch === arch) ?? mine[0] ?? null;
}

/** Where a build is downloaded from on this server. */
export function downloadPath(build: CliBuild): string {
  return `/api/cli/downloads/${build.file}`;
}

/**
 * What to paste into a terminal to install a build and sign in, given the
 * address the browser reached the server at.
 */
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

/** The download dialog: closed, or open on one build. */
export interface CliDialogState {
  open: boolean;
  /** The file of the build the dialog is on; null when there is none to be on. */
  chosen: string | null;
}

export type CliDialogAction =
  /** Download was pressed: the dialog opens on the build for the person's machine. */
  | { type: 'opened'; builds: readonly CliBuild[]; machine: Machine }
  /** Another build was picked from the list. */
  | { type: 'chosen'; file: string }
  | { type: 'closed' };

export const closedCliDialog: CliDialogState = { open: false, chosen: null };

export function cliDialogReducer(state: CliDialogState, action: CliDialogAction): CliDialogState {
  switch (action.type) {
    case 'opened': {
      // A build the person picked before stays picked; else the one that fits their machine.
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

/** The build the dialog is on. */
export function chosenBuild(builds: readonly CliBuild[], state: CliDialogState): CliBuild | null {
  return builds.find((build) => build.file === state.chosen) ?? null;
}

/** Whether the dialog's build is the one for the person's machine: said beside it. */
export function fitsThisMachine(
  builds: readonly CliBuild[],
  machine: Machine,
  state: CliDialogState
): boolean {
  return state.chosen !== null && suggestedBuild(builds, machine)?.file === state.chosen;
}
