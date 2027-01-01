/**
 * A passkey authenticator in software, for tests: it makes a P-256 key
 * and answers registration and sign-in challenges the way a browser
 * hands them back (attestation "none"). Nothing in the app uses it.
 */

import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'crypto';

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
// WebAuthn's own hashes (of the relying party's host and of the client
// data), which the standard fixes as SHA-256. No password comes here, and
// only tests use this file.
const sha256 = (bytes: Uint8Array | string) =>
  // codeql[js/insufficient-password-hash]
  createHash('sha256').update(bytes).digest();

// ── Just enough CBOR ──
function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  return Buffer.from([(major << 5) | 25, n >> 8, n & 0xff]);
}
const int = (n: number) => (n >= 0 ? head(0, n) : head(1, -1 - n));
const bytes = (value: Uint8Array) => Buffer.concat([head(2, value.length), value]);
const text = (value: string) =>
  Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
const map = (entries: [Buffer, Buffer][]) =>
  Buffer.concat([head(5, entries.length), ...entries.flat()]);

export interface SoftAuthenticator {
  credentialId: string;
  /** What a browser sends back after making the passkey. */
  register(challenge: string, origin: string): unknown;
  /** What a browser sends back after the passkey was used. */
  authenticate(challenge: string, origin: string): unknown;
}

export function softAuthenticator(): SoftAuthenticator {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const id = randomBytes(16);
  let counter = 0;

  const clientData = (type: string, challenge: string, origin: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const authData = (origin: string, flags: number, attested: Buffer = Buffer.alloc(0)) => {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(counter);
    return Buffer.concat([sha256(new URL(origin).hostname), Buffer.from([flags]), count, attested]);
  };
  const coseKey = (key: KeyObject) => {
    const jwk = key.export({ format: 'jwk' });
    return map([
      [int(1), int(2)],
      [int(3), int(-7)],
      [int(-1), int(1)],
      [int(-2), bytes(Buffer.from(jwk.x ?? '', 'base64url'))],
      [int(-3), bytes(Buffer.from(jwk.y ?? '', 'base64url'))],
    ]);
  };
  const envelope = (response: Record<string, unknown>) => ({
    id: b64(id),
    rawId: b64(id),
    type: 'public-key',
    clientExtensionResults: {},
    response,
  });

  return {
    credentialId: b64(id),
    register(challenge, origin) {
      const length = Buffer.alloc(2);
      length.writeUInt16BE(id.length);
      const attested = Buffer.concat([Buffer.alloc(16), length, id, coseKey(publicKey)]);
      const attestationObject = map([
        [text('fmt'), text('none')],
        [text('attStmt'), map([])],
        [text('authData'), bytes(authData(origin, 0x45, attested))],
      ]);
      return envelope({
        clientDataJSON: b64(clientData('webauthn.create', challenge, origin)),
        attestationObject: b64(attestationObject),
        transports: ['internal'],
      });
    },
    authenticate(challenge, origin) {
      counter += 1;
      const data = authData(origin, 0x05);
      const client = clientData('webauthn.get', challenge, origin);
      return envelope({
        clientDataJSON: b64(client),
        authenticatorData: b64(data),
        signature: b64(sign('sha256', Buffer.concat([data, sha256(client)]), privateKey)),
      });
    },
  };
}
