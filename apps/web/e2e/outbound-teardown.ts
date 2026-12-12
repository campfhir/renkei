/**
 * Fails the run when an app server tried to reach the internet: every
 * request e2e/outbound-guard.mjs refused is a line in its log, and each one
 * is a vendor call that still needs a base-URL variable pointed at the
 * sandbox stub (e2e/server-env.ts) and an answer there
 * (e2e/sandbox-stub.mjs). The specs that made them may have passed on the
 * refusal; the run does not.
 *
 * Playwright empties test-results/ as a run starts, so the log holds this
 * run's requests only.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

const LOG = path.join(import.meta.dirname, '..', 'test-results', 'outbound-requests.log');

export default async function outboundTeardown(): Promise<void> {
  const text = await readFile(LOG, 'utf8').catch(() => '');
  const refused = [...new Set(text.split('\n').filter(Boolean))];
  if (refused.length === 0) return;
  throw new Error(
    `The app servers made ${refused.length === 1 ? 'a request' : `${refused.length} requests`} ` +
      'to hosts off this machine, refused by e2e/outbound-guard.mjs. Point each vendor at e2e/sandbox-stub.mjs ' +
      '(a base-URL variable in e2e/server-env.ts) and answer it there:\n' +
      refused.map((line) => `  ${line}`).join('\n')
  );
}
