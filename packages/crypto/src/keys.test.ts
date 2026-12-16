/**
 * invariant: a KEK is a function of (master, salt,
 * identity) and nothing else; a wrapped key opens only under the KEK it
 * was wrapped with; the two envelopes are recognizable and name their
 * keys.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import {
  deriveUserKek,
  generateDataKey,
  generateUserKeySalt,
  wrapKey,
  unwrapKey,
  encryptWithResourceKey,
  isResourceSealedBytes,
  openBytesWithResourceKey,
  parseResourceBytesEnvelope,
  sealBytesWithResourceKey,
  RESOURCE_BYTES_MAGIC,
  decryptWithResourceKey,
  parseResourceEnvelope,
  isResourceEncrypted,
  sealForUser,
  openForUser,
  isUserSealed,
  userKeyMaster,
  RESOURCE_ENVELOPE_PREFIX,
} from './keys';
import { isEncryptedContent } from './content';

const master = randomBytes(32);

describe('deriveUserKek', () => {
  it('is deterministic for one identity and distinct across people, tenants and salts', () => {
    const salt = generateUserKeySalt();
    const a = deriveUserKek(master, salt, 'tenant-1', 'alice');
    expect(a.byteLength).toBe(32);
    expect(deriveUserKek(master, salt, 'tenant-1', 'alice').equals(a)).toBe(true);
    expect(deriveUserKek(master, salt, 'tenant-1', 'bob').equals(a)).toBe(false);
    expect(deriveUserKek(master, salt, 'tenant-2', 'alice').equals(a)).toBe(false);
    expect(deriveUserKek(master, generateUserKeySalt(), 'tenant-1', 'alice').equals(a)).toBe(false);
    expect(deriveUserKek(randomBytes(32), salt, 'tenant-1', 'alice').equals(a)).toBe(false);
  });

  it('does not let a subject spill into the tenant field', () => {
    const salt = generateUserKeySalt();
    // security: the separator keeps ("ab", "c") and ("a", "bc") apart.
    expect(
      deriveUserKek(master, salt, 'ab', 'c').equals(deriveUserKek(master, salt, 'a', 'bc'))
    ).toBe(false);
  });
});

describe('wrapKey / unwrapKey', () => {
  it('round-trips under the right KEK and refuses the wrong one', () => {
    const kek = deriveUserKek(master, generateUserKeySalt(), 't', 'alice');
    const other = deriveUserKek(master, generateUserKeySalt(), 't', 'bob');
    const dek = generateDataKey();
    const wrapped = wrapKey(dek, kek);
    expect(wrapped).not.toContain(dek.toString('base64'));
    const opened = unwrapKey(wrapped, kek);
    expect(opened.ok && opened.val.equals(dek)).toBe(true);
    expect(unwrapKey(wrapped, other).ok).toBe(false);
  });

  it('rejects an unwrapped value of the wrong length', () => {
    const kek = randomBytes(32);
    const wrapped = wrapKey(randomBytes(16), kek);
    const opened = unwrapKey(wrapped, kek);
    expect(opened.ok).toBe(false);
  });
});

describe('renc2 resource envelope', () => {
  const keyId = randomUUID();
  const key = generateDataKey();

  it('seals, names its key, and opens', () => {
    const stored = encryptWithResourceKey('what was said', keyId, key);
    expect(stored.startsWith(RESOURCE_ENVELOPE_PREFIX)).toBe(true);
    expect(isResourceEncrypted(stored)).toBe(true);
    // invariant: never mistaken for the deployment-key envelope.
    expect(isEncryptedContent(stored)).toBe(false);
    expect(parseResourceEnvelope(stored)).toEqual({
      keyId,
      payload: expect.stringMatching(/^v1\./),
    });
    const opened = decryptWithResourceKey(stored, keyId, key);
    expect(opened.ok && opened.val).toBe('what was said');
  });

  it('says which key a row wants instead of an opaque failure', () => {
    const stored = encryptWithResourceKey('x', keyId, key);
    const wrong = decryptWithResourceKey(stored, randomUUID(), key);
    expect(!wrong.ok && wrong.err.type).toBe('WRONG_KEY');
    const badKey = decryptWithResourceKey(stored, keyId, generateDataKey());
    expect(!badKey.ok && badKey.err.type).toBe('DECRYPTION_ERROR');
    expect(decryptWithResourceKey('renc1:v1.a.b.c', keyId, key).ok).toBe(false);
  });

  it('parses defensively', () => {
    expect(parseResourceEnvelope('renc2:')).toBeNull();
    expect(parseResourceEnvelope('renc2::v1.a.b.c')).toBeNull();
    expect(parseResourceEnvelope('renc2:abc')).toBeNull();
    expect(parseResourceEnvelope('renc2:abc:')).toBeNull();
    expect(parseResourceEnvelope('plain')).toBeNull();
  });
});

describe('uenc1 user envelope', () => {
  it('round-trips under the KEK and is recognizable', () => {
    const kek = randomBytes(32);
    const stored = sealForUser('hunter2', kek);
    expect(isUserSealed(stored)).toBe(true);
    expect(isUserSealed('v1.a.b.c')).toBe(false);
    const opened = openForUser(stored, kek);
    expect(opened.ok && opened.val).toBe('hunter2');
    expect(openForUser(stored, randomBytes(32)).ok).toBe(false);
    expect(openForUser('v1.a.b.c', kek).ok).toBe(false);
  });
});

describe('userKeyMaster', () => {
  const saved = {
    user: process.env.USER_KEY_ENCRYPTION_KEY,
    content: process.env.CONTENT_ENCRYPTION_KEY,
    token: process.env.TOKEN_ENCRYPTION_KEY,
  };
  afterEach(() => {
    for (const [name, value] of [
      ['USER_KEY_ENCRYPTION_KEY', saved.user],
      ['CONTENT_ENCRYPTION_KEY', saved.content],
      ['TOKEN_ENCRYPTION_KEY', saved.token],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('reads USER_KEY_ENCRYPTION_KEY alone — never the other keys', () => {
    delete process.env.USER_KEY_ENCRYPTION_KEY;
    process.env.CONTENT_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    const missing = userKeyMaster();
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.err.type).toBe('MISSING_USER_KEY_MASTER');
    const dedicated = randomBytes(32);
    process.env.USER_KEY_ENCRYPTION_KEY = dedicated.toString('base64');
    const fromDedicated = userKeyMaster();
    expect(fromDedicated.ok && fromDedicated.val.equals(dedicated)).toBe(true);
  });
});

describe('own-key derivation', () => {
  it('derives from the passphrase alone, distinct from the managed key space', async () => {
    const { deriveOwnKek, deriveUnlockKey, kekVerifier, verifierMatches } = await import('./keys');
    const salt = generateUserKeySalt();
    const a = deriveOwnKek('correct horse battery staple', salt, 't', 'alice');
    expect(a.byteLength).toBe(32);
    expect(deriveOwnKek('correct horse battery staple', salt, 't', 'alice').equals(a)).toBe(true);
    expect(deriveOwnKek('correct horse battery stapl', salt, 't', 'alice').equals(a)).toBe(false);
    expect(deriveOwnKek('correct horse battery staple', salt, 't', 'bob').equals(a)).toBe(false);
    // invariant: NFKC makes the same passphrase typed in a different normalization form the same key.
    expect(
      deriveOwnKek('café', salt, 't', 'alice').equals(deriveOwnKek('café', salt, 't', 'alice'))
    ).toBe(true);
    // invariant: not the managed KEK, and not the unlock key either.
    expect(deriveUserKek(master, salt, 't', 'alice').equals(a)).toBe(false);
    expect(
      deriveUnlockKey(master, salt, 't', 'alice').equals(deriveUserKek(master, salt, 't', 'alice'))
    ).toBe(false);

    const verifier = kekVerifier(a);
    expect(verifier).toMatch(/^[0-9a-f]{64}$/);
    expect(verifierMatches(a, verifier)).toBe(true);
    expect(verifierMatches(randomBytes(32), verifier)).toBe(false);
    expect(verifierMatches(a, 'abc')).toBe(false);
  });
});

describe('renc2b sealed bytes', () => {
  const keyId = randomUUID();
  const key = generateDataKey();
  const bytes = Buffer.from('%PDF-1.7 the whole file, bytes and all \u0000\u00ff');

  it('seals a buffer, names its key, and opens it to the same bytes', () => {
    const sealed = sealBytesWithResourceKey(bytes, keyId, key);
    expect(isResourceSealedBytes(sealed)).toBe(true);
    expect(sealed.subarray(0, RESOURCE_BYTES_MAGIC.byteLength).equals(RESOURCE_BYTES_MAGIC)).toBe(
      true
    );
    expect(parseResourceBytesEnvelope(sealed)?.keyId).toBe(keyId);
    // security: the content itself is not in the clear anywhere in the envelope.
    expect(sealed.includes(Buffer.from('the whole file'))).toBe(false);
    const opened = openBytesWithResourceKey(sealed, keyId, key);
    expect(opened.ok && opened.val.equals(bytes)).toBe(true);
  });

  it('seals an empty buffer and a buffer from the middle of a larger one', () => {
    const empty = sealBytesWithResourceKey(new Uint8Array(0), keyId, key);
    const openedEmpty = openBytesWithResourceKey(empty, keyId, key);
    expect(openedEmpty.ok && openedEmpty.val.byteLength).toBe(0);
    const window = Buffer.from('xxHELLOxx').subarray(2, 7);
    const opened = openBytesWithResourceKey(
      sealBytesWithResourceKey(window, keyId, key),
      keyId,
      key
    );
    expect(opened.ok && opened.val.toString()).toBe('HELLO');
  });

  it('says which key the bytes want, and refuses a wrong key or a tampered body', () => {
    const sealed = sealBytesWithResourceKey(bytes, keyId, key);
    const wrong = openBytesWithResourceKey(sealed, randomUUID(), key);
    expect(!wrong.ok && wrong.err.type).toBe('WRONG_KEY');
    const badKey = openBytesWithResourceKey(sealed, keyId, generateDataKey());
    expect(!badKey.ok && badKey.err.type).toBe('DECRYPTION_ERROR');
    const tampered = Buffer.from(sealed);
    tampered[tampered.byteLength - 1] ^= 0x01;
    expect(openBytesWithResourceKey(tampered, keyId, key).ok).toBe(false);
  });

  it('is never mistaken for a plain file, and a plain file never for it', () => {
    expect(isResourceSealedBytes(bytes)).toBe(false);
    expect(isResourceSealedBytes(new Uint8Array(0))).toBe(false);
    expect(isResourceSealedBytes(RESOURCE_BYTES_MAGIC)).toBe(false);
    expect(
      parseResourceBytesEnvelope(Buffer.concat([RESOURCE_BYTES_MAGIC, Buffer.from([0])]))
    ).toBeNull();
    expect(
      parseResourceBytesEnvelope(Buffer.concat([RESOURCE_BYTES_MAGIC, Buffer.from([5, 1])]))
    ).toBeNull();
    const plain = openBytesWithResourceKey(bytes, keyId, key);
    expect(!plain.ok && plain.err.type).toBe('DECRYPTION_ERROR');
  });
});
