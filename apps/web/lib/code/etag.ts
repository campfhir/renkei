/**
 * invariant: a hash of the text as read, the same text the code pane edits,
 * never of disk bytes, so both sides of the save's `If-Match` comparison see
 * the file the same way.
 */

import { createHash } from 'node:crypto';

export function etagOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32);
}
