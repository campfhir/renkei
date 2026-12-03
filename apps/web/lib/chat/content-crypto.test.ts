/**
 * The ciphers over the envelopes, strictly: a chat's cipher seals `renc2`
 * under its key and opens only rows under that key — a row under another
 * key, under the retired deployment key, or in plaintext is a marker,
 * never bytes and never a throw; a person's cipher does the same over
 * `uenc1`; an unavailable cipher refuses to seal and names why it cannot
 * open.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { DecryptionError, encryptContent, isSealedFile } from '@renkei/crypto';
import {
  openBlocks,
  openText,
  resourceCipher,
  sealBlocks,
  sealText,
  unavailableCipher,
} from './content-crypto';

const chatKey = { id: randomUUID(), key: randomBytes(32) };
const otherKey = { id: randomUUID(), key: randomBytes(32) };

async function* cut(bytes: Uint8Array, size: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.byteLength; at += size) yield bytes.subarray(at, at + size);
}

async function collect(source: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const part of source) parts.push(part);
  return Buffer.concat(parts);
}

describe('resourceCipher', () => {
  const cipher = resourceCipher(chatKey);

  it('seals renc2 under the chat key and opens it', () => {
    const sealed = sealText('hello', cipher);
    expect(sealed.ok && sealed.val.startsWith(`renc2:${chatKey.id}:`)).toBe(true);
    if (!sealed.ok) return;
    expect(openText(sealed.val, cipher)).toBe('hello');
    expect(cipher.keyId).toBe(chatKey.id);
    expect(cipher.unavailable).toBeNull();
  });

  it('does not open the retired deployment-key envelope, or plaintext', () => {
    expect(openText(encryptContent('older', randomBytes(32)), cipher)).toContain('retired');
    expect(openText('plain text', cipher)).toContain('content unavailable');
    expect(openText('plain text', cipher)).not.toContain('plain text');
  });

  it('names a row sealed under another key, and never returns its bytes', () => {
    const foreign = sealText('theirs', resourceCipher(otherKey));
    if (!foreign.ok) throw new Error('seal');
    const shown = openText(foreign.val, cipher);
    expect(shown).toContain('content unavailable');
    expect(shown).toContain('another key');
    expect(shown).not.toContain('theirs');
    // Same id, wrong bytes: an opaque failure.
    const forged = sealText('x', resourceCipher({ id: chatKey.id, key: randomBytes(32) }));
    if (!forged.ok) throw new Error('seal');
    expect(openText(forged.val, cipher)).toBe('[content unavailable: decryption failed]');
  });

  it('round-trips blocks', () => {
    const blocks = [
      { type: 'text' as const, text: 'a' },
      { type: 'tool_use' as const, id: 't1', name: 'jira_get_issue', input: { key: 'OPS-1' } },
    ];
    const sealed = sealBlocks(blocks, cipher);
    if (!sealed.ok) throw new Error('seal');
    expect(openBlocks(sealed.val, cipher)).toEqual(blocks);
    // A marker reads back as one text block, so a thread still renders.
    expect(openBlocks('plain', cipher)).toEqual([
      { type: 'text', text: expect.stringContaining('content unavailable') },
    ]);
  });

  it('seals a file as it passes and opens it to the same bytes', async () => {
    const file = randomBytes(3_000_000);
    const sealing = cipher.sealStream(cut(file, 70_001));
    if (!sealing.ok) throw new Error('seal');
    const sealed = await collect(sealing.val);
    expect(isSealedFile(sealed)).toBe(true);
    const opening = cipher.openStream(cut(sealed, 50_003));
    if (!opening.ok) throw new Error('open');
    expect((await collect(opening.val)).equals(file)).toBe(true);
  });

  it('does not open a file sealed under another key, and says which it wants', async () => {
    const sealing = resourceCipher(otherKey).sealStream(cut(Buffer.from('theirs'), 3));
    if (!sealing.ok) throw new Error('seal');
    const sealed = await collect(sealing.val);
    const opening = cipher.openStream(cut(sealed, 16));
    if (!opening.ok) throw new Error('open');
    await expect(collect(opening.val)).rejects.toThrow(DecryptionError);
    const again = cipher.openStream(cut(sealed, 16));
    if (!again.ok) throw new Error('open');
    await expect(collect(again.val)).rejects.toThrow(otherKey.id);
  });
});

describe('unavailableCipher', () => {
  it('refuses to seal and says why it cannot open', () => {
    const locked = unavailableCipher('delegation');
    expect(locked.unavailable).toBe('delegation');
    const sealed = sealText('x', locked);
    expect(!sealed.ok && sealed.err.type).toBe('CONTENT_KEY');
    expect(openText('anything', locked)).toContain('not connected');
    expect(openText('anything', locked)).toContain('sign in again');
    // A file is refused before any of it is read.
    const sealing = locked.sealStream(cut(Buffer.from('x'), 1));
    expect(!sealing.ok && sealing.err.type).toBe('CONTENT_KEY');
    const opening = locked.openStream(cut(Buffer.from('x'), 1));
    expect(!opening.ok && opening.err.type).toBe('CONTENT_KEY');
    const missing = unavailableCipher('no-key');
    expect(openText('anything', missing)).toContain('no key');
    expect(openBlocks('anything', missing)).toEqual([
      { type: 'text', text: expect.stringContaining('no key') },
    ]);
  });
});
