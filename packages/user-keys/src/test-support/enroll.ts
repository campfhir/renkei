/**
 * why: the browser's half of enrollment, done in node for tests and
 * seeding, so the delegate is handed the result exactly as the page would
 * hand it. A test also registers a vault here so the package has an
 * instance to open delegations for.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import {
  generateX25519KeyPair,
  sealToPublicKey,
  wrapKey,
  type X25519KeyPair,
} from '@renkei/crypto';
import { enroll, storeDelegations, type EnrollInput, type SealedDelegation } from '../enrollment';
import { createKeyVault, setKeyVault, type KeyVault } from '../vault';

export interface TestInstance {
  id: string;
  pair: X25519KeyPair;
  vault: KeyVault;
}

export async function registerTestInstance(): Promise<TestInstance> {
  const id = randomUUID();
  const pair = generateX25519KeyPair();
  await getDataStore().userKeys.registerInstance(id, pair.publicKey.toString('base64'));
  const vault = createKeyVault(id, pair);
  setKeyVault(vault);
  return { id, pair, vault };
}

export interface BrowserKeys {
  userKey: Buffer;
  automationKey: Buffer;
  pair: X25519KeyPair;
}

export function generateBrowserKeys(): BrowserKeys {
  return {
    userKey: randomBytes(32),
    automationKey: randomBytes(32),
    pair: generateX25519KeyPair(),
  };
}

export interface SealTargets {
  instances: { id: string; publicKey: Buffer }[];
}

export function sealDelegations(
  keys: BrowserKeys,
  targets: SealTargets
): { session: SealedDelegation[]; automation: SealedDelegation[] } {
  return {
    session: targets.instances.map((instance) => ({
      instanceId: instance.id,
      sealedKey: sealToPublicKey(instance.publicKey, keys.userKey),
    })),
    automation: targets.instances.map((instance) => ({
      instanceId: instance.id,
      sealedKey: sealToPublicKey(instance.publicKey, keys.automationKey),
    })),
  };
}

export interface EnrollTestInput {
  subject: string;
  /** invariant: a sessions row is created when none is given. */
  sessionId?: string;
  instances: { id: string; publicKey: Buffer }[];
  passphrase?: string;
  automationUntil?: Date | null;
  /** example: left out for a person who revoked the automation delegation. */
  withoutAutomation?: boolean;
}

export async function ensureSession(subject: string, wanted?: string): Promise<string> {
  const sessionId = wanted ?? randomUUID();
  const sessions = getDataStore().sessions;
  if (!(await sessions.find(sessionId))) {
    await sessions.create({
      id: sessionId,
      subject,
      roles: [],
      expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
    });
  }
  return sessionId;
}

export async function enrollTestPerson(
  input: EnrollTestInput
): Promise<{ keys: BrowserKeys; sessionId: string }> {
  const keys = generateBrowserKeys();
  const sessionId = await ensureSession(input.subject, input.sessionId);
  const sealed = sealDelegations(keys, { instances: input.instances });
  const request: EnrollInput = {
    subject: input.subject,
    sessionId,
    publicKey: keys.pair.publicKey.toString('base64'),
    wrappedPrivateKey: wrapKey(keys.pair.privateKey, keys.userKey),
    wrappedAutomationKey: wrapKey(keys.automationKey, keys.userKey),
    session: sealed.session,
    automation: input.withoutAutomation ? [] : sealed.automation,
    automationUntil: input.automationUntil ?? null,
    passphrase: input.passphrase,
  };
  const enrolled = await enroll(request);
  if (!enrolled.ok) throw new Error(`enrollment failed: ${enrolled.err.type}`);
  return { keys, sessionId };
}

export async function delegateTestSession(input: {
  subject: string;
  keys: BrowserKeys;
  instances: { id: string; publicKey: Buffer }[];
  sessionId?: string;
  automation?: boolean;
  automationUntil?: Date | null;
}): Promise<string> {
  const sessionId = await ensureSession(input.subject, input.sessionId);
  const sealed = sealDelegations(input.keys, { instances: input.instances });
  const stored = await storeDelegations({
    subject: input.subject,
    sessionId,
    session: sealed.session,
    automation: input.automation === false ? [] : sealed.automation,
    automationUntil: input.automationUntil ?? null,
  });
  if (!stored.ok) throw new Error(`delegation failed: ${stored.err.type}`);
  return sessionId;
}
