/**
 * One home for each shared look (./index.ts). The web app once spelled its
 * primary button a dozen ways in 134 files and defined `inputClass` 32
 * times; this scans its components for a class string that is exactly one
 * of this package's looks, written out by hand again. Use the helper
 * (`buttonClass()`, `cardClass()`, `fieldClass()`, `badgeClass()`,
 * `iconButtonClass()`, `menuClass()`…) or the component.
 *
 * Only exact copies fail: the same classes in any order, give or take
 * `disabled:opacity-50`. A look that differs on purpose is not a copy.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import {
  badgeClass,
  buttonClass,
  cardClass,
  chipClass,
  dialogClass,
  fieldClass,
  iconButtonClass,
  insetClass,
  menuClass,
  menuItemClass,
} from './index';

const WEB = join(__dirname, '..', '..', '..', 'apps', 'web');

const key = (classes: string) =>
  classes
    .split(/\s+/)
    .filter((name) => name && name !== 'disabled:opacity-50')
    .sort()
    .join(' ');

/** Each look, by its sorted class set → the call that makes it. */
const LOOKS = new Map<string, string>();
for (const variant of ['primary', 'secondary', 'danger', 'dangerSolid'] as const) {
  for (const size of ['sm', 'md', 'lg'] as const) {
    LOOKS.set(key(buttonClass(variant, size)), `buttonClass('${variant}', '${size}')`);
  }
}
LOOKS.set(key(cardClass()), 'cardClass()');
LOOKS.set(key(cardClass('none')), "cardClass('none')");
for (const size of ['xs', 'sm', 'md'] as const) {
  LOOKS.set(key(fieldClass(size)), `fieldClass('${size}')`);
  LOOKS.set(key(fieldClass(size, true)), `fieldClass('${size}', true)`);
}

for (const size of ['sm', 'md'] as const) {
  LOOKS.set(key(iconButtonClass(size)), `iconButtonClass('${size}')`);
}
LOOKS.set(key(menuClass()), 'menuClass()');
LOOKS.set(key(menuItemClass()), 'menuItemClass()');
LOOKS.set(key(dialogClass()), 'dialogClass()');
LOOKS.set(key(insetClass()), 'insetClass()');
LOOKS.set(key(chipClass()), 'chipClass()');
for (const tone of [
  'neutral',
  'green',
  'blue',
  'amber',
  'red',
  'purple',
  'indigo',
  'orange',
  'teal',
] as const) {
  LOOKS.set(key(badgeClass(tone)), `badgeClass('${tone}')`);
  LOOKS.set(key(badgeClass(tone, 'outline')), `badgeClass('${tone}', 'outline')`);
}

function components(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') return [];
    const child = join(dir, entry.name);
    if (entry.isDirectory()) return components(child);
    return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [child] : [];
  });
}

const scanned = ['app', 'components'].flatMap((folder) => components(join(WEB, folder)));

/** A class string written out whole: a static className, or a quoted constant. */
const WRITTEN = /className="([^"{}]+)"|=\s*\n?\s*'([^'\n]+)';/g;

describe('the shared looks have one home', () => {
  it('scans the web app', () => {
    expect(scanned.length).toBeGreaterThan(300);
  });

  it('no component spells a shared look out again', () => {
    const copies: string[] = [];
    for (const path of scanned) {
      const text = readFileSync(path, 'utf8');
      for (const match of text.matchAll(WRITTEN)) {
        const call = LOOKS.get(key(match[1] ?? match[2]));
        if (call) {
          const line = text.slice(0, match.index).split('\n').length;
          copies.push(`${relative(WEB, path).split(sep).join('/')}:${line} — use ${call}`);
        }
      }
    }
    expect(copies).toEqual([]);
  });

  it('a day or a time is a DateInput or a TimeInput, never a bare field', () => {
    const bare = scanned.filter((path) =>
      /type=["'{]+(date|time|datetime-local)["'}]/.test(readFileSync(path, 'utf8'))
    );
    expect(bare.map((path) => relative(WEB, path).split(sep).join('/'))).toEqual([]);
  });
});
