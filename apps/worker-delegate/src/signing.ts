/**
 * why: a browser seals a person's key to the instance public keys the web app
 * hands it (docs/delegate-key-design.md, "Which delegate am I sealing
 * to?"). To accept an instance it has never seen without asking the
 * person, it wants that list signed by a key it already trusts: one
 * Ed25519 keypair per deployment, made by the first delegate to boot.
 *
 * invariant: the public half is in `delegate_signing_keys` in the clear, the
 * private half sealed under TOKEN_ENCRYPTION_KEY (an org-level secret, as
 * the connector client secrets already are).
 *
 * security: TOKEN_ENCRYPTION_KEY is also on the web app, so a web app
 * compromised together with the database can sign a list of its own. The
 * signed list closes the plain "swap the public key in the response" case;
 * the browser's trust-on-first-use and its dialog on an unknown key stand
 * on their own.
 */

import { getDataStore } from '@renkei/db';
import {
  decrypt,
  deviceCodeOf,
  encrypt,
  generateEd25519KeyPair,
  instanceListMessage,
  signEd25519,
  type SignedInstance,
} from '@renkei/crypto';
import type { DelegateLogger } from './grants';

export interface InstanceSigner {
  /** invariant: raw Ed25519 public key, base64; what a browser pins. */
  publicKey: string;
  /** invariant: shortened the way the browser shows one; for the boot log. */
  fingerprint: string;
  /** invariant: base64, over `instanceListMessage(instances)`. */
  sign(instances: readonly SignedInstance[]): string;
}

export async function loadOrCreateSigningKey(
  encryptionKey: Buffer,
  logger: DelegateLogger
): Promise<InstanceSigner | null> {
  const keys = getDataStore().delegateSigningKeys;
  let row = await keys.find();
  if (!row) {
    const pair = generateEd25519KeyPair();
    // why: two instances booting at once: one row wins and both read it back.
    await keys.insertIfAbsent({
      publicKey: pair.publicKey.toString('base64'),
      sealedPrivateKey: encrypt(pair.privateKey.toString('base64'), encryptionKey),
    });
    row = await keys.find();
    if (!row) return null;
  }
  const opened = decrypt(row.sealedPrivateKey, encryptionKey);
  if (!opened.ok) {
    logger.error(
      'the delegate signing key does not open under TOKEN_ENCRYPTION_KEY: instance lists go unsigned until it is replaced',
      { component: 'worker-delegate/signing' }
    );
    return null;
  }
  const privateKey = Buffer.from(opened.val, 'base64');
  const publicKey = Buffer.from(row.publicKey, 'base64');
  if (privateKey.byteLength !== 32 || publicKey.byteLength !== 32) return null;
  const fingerprint = deviceCodeOf(new Uint8Array(publicKey));
  logger.info(
    'the delegate signing key with fingerprint {fingerprint} was loaded; instance lists are signed with it',
    {
      component: 'worker-delegate/signing',
      fingerprint,
    }
  );
  return {
    publicKey: row.publicKey,
    fingerprint,
    sign: (instances) =>
      signEd25519(privateKey, Buffer.from(instanceListMessage(instances), 'utf8')).toString(
        'base64'
      ),
  };
}
