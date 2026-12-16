/**
 * security: nothing here reads a value: sealing and opening are
 * env-secrets.ts's (this worker's own key). Every read and write is scoped
 * by subject.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type SandboxEnvSecretRecord } from '@renkei/db';

export interface EnvTarget {
  subject: string;
}

/** security: a listing shows the name and when, never the value. */
export type EnvSecretSummary = SandboxEnvSecretRecord;

const envSecrets = () => getDataStore().sandboxEnvSecrets;

export async function upsertEnvSecret(
  input: EnvTarget & { name: string; sealed: string }
): Promise<EnvSecretSummary> {
  return envSecrets().upsert({
    id: randomUUID(),
    subject: input.subject,
    name: input.name,
    sealed: input.sealed,
    updatedAt: new Date(),
  });
}

export async function listEnvSecrets(target: EnvTarget): Promise<EnvSecretSummary[]> {
  return envSecrets().list(target.subject);
}

export async function countEnvSecrets(target: EnvTarget): Promise<number> {
  return envSecrets().count(target.subject);
}

export async function hasEnvSecret(target: EnvTarget, name: string): Promise<boolean> {
  return envSecrets().has(target.subject, name);
}

/** security: the one read of `sealed`, for the worker to open at exec time. */
export async function listSealedEnv(
  target: EnvTarget
): Promise<Array<{ id: string; name: string; sealed: string }>> {
  return envSecrets().listSealed(target.subject);
}

export async function touchEnvSecretsUsed(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await envSecrets().touchUsed(ids, new Date());
}

export async function deleteEnvSecret(
  target: EnvTarget,
  name: string
): Promise<{ id: string; name: string } | undefined> {
  return (await envSecrets().delete(target.subject, name)) ?? undefined;
}
