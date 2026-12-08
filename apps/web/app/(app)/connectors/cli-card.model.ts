/**
 * The Renkei CLI card on the Connectors page: which build is offered
 * first to the person looking, and the lines they paste to install it.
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

/** The builds besides the suggested one, in the order given. */
export function otherBuilds(builds: readonly CliBuild[], suggested: CliBuild | null): CliBuild[] {
  return builds.filter((build) => build !== suggested);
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
