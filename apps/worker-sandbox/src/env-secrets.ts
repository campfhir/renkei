/**
 * security: a value the person typed reaches the environment of their
 * commands and nowhere else: never a tool result, never a prompt, never a
 * log. The key and the scrub enforce it here.
 *
 * security: values are sealed under SANDBOX_ENV_SECRETS_KEY, a key this
 * worker holds and the web app does not have to, so a value goes through
 * the web app exactly once (the UI's POST) and only this process can ever
 * open it again. Falling back to TOKEN_ENCRYPTION_KEY keeps a one-key
 * deployment working; a dedicated key is what DEPLOYMENT.md recommends.
 * Neither set means the feature is closed: the set/list/delete verbs
 * answer 503 and nothing is stored in the clear.
 *
 * security: every text this worker returns for a workspace (a command's
 * output, a file's contents, a grep match, a diff) passes through
 * `scrubSecretValues` with the caller's current values, so a command that
 * prints its environment, or writes a token into a file a later read picks
 * up, still answers with the mask. What a process does with a value it was
 * given (sends it to the service it is for) is the point.
 *
 * security: the envelope is @renkei/crypto's secretbox with an `env1.`
 * prefix, so a row can never be mistaken for a grant token or a browser
 * secret and opened with the wrong key.
 */

import { decrypt, encrypt, parseKeyring } from '@renkei/crypto';
import { scrubSecretValues } from '@renkei/connector-sandbox';
import { listSealedEnv, touchEnvSecretsUsed, type EnvTarget } from './env-secrets-store';

const PREFIX = 'env1.';

let cachedKey: Buffer | null | undefined;

/**
 * invariant: resolved once: SANDBOX_ENV_SECRETS_KEY, else
 * TOKEN_ENCRYPTION_KEY, else none.
 *
 * why: each is read as a keyring (the `..._KEYS` form, current first and
 * previous behind it, while a rotation is under way; @renkei/crypto's
 * secretbox.ts), so a value sealed under the previous key still opens.
 */
export function envSecretsKey(): Buffer | null {
  if (cachedKey !== undefined) return cachedKey;
  const raw = (
    process.env.SANDBOX_ENV_SECRETS_KEYS ||
    process.env.SANDBOX_ENV_SECRETS_KEY ||
    process.env.TOKEN_ENCRYPTION_KEYS ||
    process.env.TOKEN_ENCRYPTION_KEY ||
    ''
  ).trim();
  const parsed = raw ? parseKeyring(raw) : null;
  cachedKey = parsed && parsed.ok ? parsed.val : null;
  return cachedKey;
}

/** why: test-only: forgets the resolved key so a test can set the environment. */
export function resetEnvSecretsKeyForTests(): void {
  cachedKey = undefined;
}

export function envSecretsEnabled(): boolean {
  return envSecretsKey() !== null;
}

export function sealEnvValue(value: string, key: Buffer): string {
  return `${PREFIX}${encrypt(value, key)}`;
}

export function openEnvValue(sealed: string, key: Buffer): string | null {
  if (!sealed.startsWith(PREFIX)) return null;
  const opened = decrypt(sealed.slice(PREFIX.length), key);
  return opened.ok ? opened.val : null;
}

export interface OpenedEnv {
  values: Record<string, string>;
  /** invariant: names whose sealed value did not open (a rotated key); reported, never silently dropped. */
  unreadable: string[];
  /** invariant: the rows that opened, for `markEnvUsed`. */
  usedIds: string[];
}

export const EMPTY_ENV: OpenedEnv = { values: {}, unreadable: [], usedIds: [] };

export async function openCallerEnv(target: EnvTarget): Promise<OpenedEnv> {
  const key = envSecretsKey();
  const rows = key ? await listSealedEnv(target) : [];
  const values: Record<string, string> = {};
  const unreadable: string[] = [];
  const usedIds: string[] = [];
  for (const row of rows) {
    const value = key ? openEnvValue(row.sealed, key) : null;
    if (value === null) {
      unreadable.push(row.name);
      continue;
    }
    values[row.name] = value;
    usedIds.push(row.id);
  }
  return { values, unreadable, usedIds };
}

export async function markEnvUsed(opened: OpenedEnv): Promise<void> {
  await touchEnvSecretsUsed(opened.usedIds);
}

/** security: the mask applied to everything a workspace answers: every value, in every spelling the browser scrub knows. */
export function scrubEnv(text: string, opened: OpenedEnv): string {
  return scrubSecretValues(text, Object.values(opened.values));
}
