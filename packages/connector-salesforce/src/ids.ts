/**
 * vendor: a Salesforce record id is 15 characters, case-sensitive, or 18
 * characters, case-insensitive, with a three-letter checksum. An id's first
 * three characters (its key prefix) name its object, so any id resolves to an
 * object through describe-global.
 *
 * invariant: tools accept either form and answer with 18.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';

export function isSalesforceId(value: string): boolean {
  return /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/.test(value);
}

/**
 * vendor: each 5-character chunk of the 15-character id contributes one
 * checksum character: bit i set when character i is an uppercase letter.
 */
export function to18(id: string): string {
  if (!isSalesforceId(id)) return id;
  if (id.length === 18) return id;
  let suffix = '';
  for (let chunk = 0; chunk < 3; chunk += 1) {
    let bits = 0;
    for (let i = 0; i < 5; i += 1) {
      const ch = id.charAt(chunk * 5 + i);
      if (ch >= 'A' && ch <= 'Z') bits |= 1 << i;
    }
    suffix += ALPHABET.charAt(bits);
  }
  return id + suffix;
}

export function sameId(a: string, b: string): boolean {
  return to18(a).toLowerCase() === to18(b).toLowerCase() && a.slice(0, 15) === b.slice(0, 15);
}

export function keyPrefix(id: string): string {
  return id.slice(0, 3);
}
