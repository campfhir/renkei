/**
 * A link that opens one file in a desktop app. Word, Excel and PowerPoint
 * open a file from an address they fetch themselves, without the
 * browser's sign-in, so the address carries its own proof: who asked,
 * for which file, and until when, signed with a key only the deployment
 * holds. It is good for a few minutes — long enough for the app to start
 * and read the file — and for that file alone; whether the person may
 * still read the file is asked again when the app fetches it.
 *
 * The route that makes a link and the one that answers it share this;
 * which app opens which file, and the address it is handed, is office-app.ts.
 */

import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

/** How long a link opens the file for. */
export const OPEN_LINK_TTL_MS = 5 * 60 * 1000;

/** The key links are signed with, from the deployment's encryption key. */
export function openLinkKey(tokenEncryptionKey: Buffer): Buffer {
  return Buffer.from(
    hkdfSync('sha256', tokenEncryptionKey, Buffer.alloc(0), 'renkei-file-open-link-v1', 32)
  );
}

const sign = (key: Buffer, body: string): string =>
  createHmac('sha256', key).update(body).digest('base64url');

/** `<base64url subject>.<artifact id>.<expiry ms>.<signature>` */
export function sealOpenLink(
  key: Buffer,
  claim: { subject: string; artifactId: string; expiresAt: number }
): string {
  const subject = Buffer.from(claim.subject, 'utf8').toString('base64url');
  const body = `${subject}.${claim.artifactId}.${claim.expiresAt}`;
  return `${body}.${sign(key, body)}`;
}

/** Who a link speaks for and which file it opens; null when it is not ours or has run out. */
export function openOpenLink(
  key: Buffer,
  token: string,
  now: number
): { subject: string; artifactId: string } | null {
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [subject, artifactId, expiry, signature] = parts;
  const expected = Buffer.from(sign(key, `${subject}.${artifactId}.${expiry}`));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const expiresAt = Number(expiry);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return null;
  return { subject: Buffer.from(subject, 'base64url').toString('utf8'), artifactId };
}
