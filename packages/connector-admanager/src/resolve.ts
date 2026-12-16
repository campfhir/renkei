/**
 * security: every uncertain outcome denies. "No such instance" and "not
 * connected" are distinguished here but collapsed by the tools before a
 * model sees them (ids must not become an existence oracle).
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { AdManagerCredentials } from './credentials';
import { openCredentialsForSubject } from './user-credentials';
import { getInstance, readConnectionCiphertext, type InstanceRow } from './store';

export interface ResolvedTarget {
  instance: InstanceRow;
  credentials: AdManagerCredentials;
}

export type ResolveError = 'no_instance' | 'not_connected' | 'bad_credentials' | 'store';

export interface SubjectTarget {
  instanceId: string;
  subject: string;
}

/** why: the instance alone is for probes that carry their own credential. */
export async function resolveInstance(
  instanceId: string
): Promise<Result<InstanceRow, 'no_instance' | 'store'>> {
  const instance = await getInstance(instanceId);
  if (!instance.ok) return err('store' as const);
  if (!instance.val || !instance.val.summary.enabled) return err('no_instance' as const);
  return ok(instance.val);
}

/**
 * invariant: `provided` is the credential the DELEGATE opened and attached
 * to the request (docs/delegate-key-design.md). Null answers
 * `not_connected`.
 */
export async function resolveTarget(
  target: SubjectTarget,
  provided?: AdManagerCredentials | null
): Promise<Result<ResolvedTarget, ResolveError>> {
  const instance = await resolveInstance(target.instanceId);
  if (!instance.ok) return instance;
  if (provided) return ok({ instance: instance.val, credentials: provided });
  if (provided === null) return err('not_connected' as const);

  const ciphertext = await readConnectionCiphertext(target.instanceId, target.subject);
  if (!ciphertext.ok) return err('store' as const);
  if (ciphertext.val === null) return err('not_connected' as const);

  const credentials = await openCredentialsForSubject(target.subject, ciphertext.val);
  if (!credentials.ok) return err('bad_credentials' as const);
  return ok({ instance: instance.val, credentials: credentials.val });
}
