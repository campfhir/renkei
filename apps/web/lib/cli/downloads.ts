/**
 * The renkei command, as the web app hands it out: one executable per
 * platform, built by apps/cli/build.sh (which writes the same names) and
 * put beside the app by the image build. The Connectors page lists the
 * ones that are there; a server started without them — a dev server —
 * lists none and says how to build them.
 *
 * The files are served to anybody who asks: they are the same for every
 * organization and hold nothing of this one, and an install line pasted
 * into a terminal has no session to show.
 */

import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export interface CliDownload {
  /** The file's name, here and in the download's address. */
  file: string;
  os: 'macos' | 'linux' | 'windows';
  arch: 'arm64' | 'amd64';
  /** As a person would say it. */
  label: string;
}

export const CLI_DOWNLOADS: readonly CliDownload[] = [
  { file: 'renkei-darwin-arm64', os: 'macos', arch: 'arm64', label: 'macOS (Apple silicon)' },
  { file: 'renkei-darwin-amd64', os: 'macos', arch: 'amd64', label: 'macOS (Intel)' },
  { file: 'renkei-linux-amd64', os: 'linux', arch: 'amd64', label: 'Linux (x86-64)' },
  { file: 'renkei-linux-arm64', os: 'linux', arch: 'arm64', label: 'Linux (ARM64)' },
  { file: 'renkei-windows-amd64.exe', os: 'windows', arch: 'amd64', label: 'Windows (x86-64)' },
  { file: 'renkei-windows-arm64.exe', os: 'windows', arch: 'arm64', label: 'Windows (ARM64)' },
];

/** Where the executables are: RENKEI_CLI_DIST, else `cli-dist` beside the web app. */
export function cliDistDir(): string {
  return process.env.RENKEI_CLI_DIST || path.join(process.cwd(), 'cli-dist');
}

/** The path of a download by its file name, or null for a name that is not one of them. */
export function cliDownloadPath(file: string): string | null {
  return CLI_DOWNLOADS.some((download) => download.file === file)
    ? path.join(cliDistDir(), file)
    : null;
}

/** The downloads this server has to give. */
export async function availableCliDownloads(): Promise<CliDownload[]> {
  const found = await Promise.all(
    CLI_DOWNLOADS.map(async (download) => {
      const there = await stat(path.join(cliDistDir(), download.file)).catch(() => null);
      return there?.isFile() ? download : null;
    })
  );
  return found.filter((download) => download !== null);
}

/** What a running command is told about the builds here (`GET /api/cli/version`). */
export interface CliRelease {
  /** The version the builds are, as build.sh was given it; null with no builds here. */
  version: string | null;
  /** Each build's SHA-256, hex, by its file name: `renkei update` checks it before replacing itself. */
  sha256: Record<string, string>;
}

/**
 * Reads `version` and `SHA256SUMS`, which build.sh writes beside the
 * builds. Lines naming a file that is not one of the downloads are left
 * out.
 */
export function parseCliRelease(version: string | null, sums: string | null): CliRelease {
  const sha256: Record<string, string> = {};
  for (const line of (sums ?? '').split('\n')) {
    const match = /^([0-9a-f]{64}) [ *]?(\S+)$/.exec(line.trim());
    if (match && CLI_DOWNLOADS.some((download) => download.file === match[2])) {
      sha256[match[2]] = match[1];
    }
  }
  return { version: version?.trim() || null, sha256 };
}

export async function cliRelease(): Promise<CliRelease> {
  const read = (name: string) => readFile(path.join(cliDistDir(), name), 'utf8').catch(() => null);
  const [version, sums] = await Promise.all([read('version'), read('SHA256SUMS')]);
  return parseCliRelease(version, sums);
}
