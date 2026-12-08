/**
 * What this machine remembers between runs, in the person's own config
 * folder and nowhere in the project: which server it is signed in to and
 * on what session, and which local code project each folder belongs to.
 * The chats themselves are the server's; nothing of them is kept here.
 *
 * The session is as good as the person's sign-in. The file is written
 * readable by its owner only.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { asRecord, isString } from '@renkei/guards';

export interface Stored {
  server: string | null;
  session: string | null;
  /** The local code project of each folder, by the folder's absolute path. */
  projects: Record<string, string>;
  /** Folders whose "this runs on your machine" notice was accepted. */
  accepted: string[];
}

function configDir(): string {
  if (process.env.RENKEI_CONFIG_DIR) return process.env.RENKEI_CONFIG_DIR;
  if (process.platform === 'win32' && process.env.APPDATA)
    return join(process.env.APPDATA, 'renkei');
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'renkei');
}

const file = () => join(configDir(), 'cli.json');

export function readStore(): Stored {
  let fields: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(file(), 'utf8'));
    fields = asRecord(parsed);
  } catch {
    // No file yet, or one that does not parse: start empty.
  }
  const projects: Record<string, string> = {};
  for (const [folder, id] of Object.entries(asRecord(fields.projects))) {
    if (isString(id)) projects[folder] = id;
  }
  return {
    server: isString(fields.server) ? fields.server : null,
    session: isString(fields.session) ? fields.session : null,
    projects,
    accepted: Array.isArray(fields.accepted) ? fields.accepted.filter(isString) : [],
  };
}

export function writeStore(stored: Stored): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  writeFileSync(file(), `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 });
}
