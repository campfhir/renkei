/**
 * How the organization's own sign-in is shown on the sign-in page, with
 * nothing of the server in it: the words on its button, and a logo above
 * it for a light page and, where it differs, for a dark one.
 */

import { isRecord, isString } from '@renkei/guards';
import { PROVIDER_LABELS } from './providers';

export type LogoTheme = 'light' | 'dark';
export const LOGO_THEMES: readonly LogoTheme[] = ['light', 'dark'];

export interface SignInBranding {
  /** What the organization's button says; empty for the app's own words. */
  buttonText: string;
  /** Where each logo is served from, or null where there is none. */
  logos: Record<LogoTheme, string | null>;
}

export const NO_BRANDING: SignInBranding = { buttonText: '', logos: { light: null, dark: null } };

export const BUTTON_TEXT_MAX = 60;
export const LOGO_MAX_BYTES = 200 * 1024;
export const LOGO_TYPES = ['image/svg+xml', 'image/png', 'image/jpeg', 'image/webp'] as const;
/** What the file picker is told to offer. */
export const LOGO_ACCEPT = LOGO_TYPES.join(',');

export const isLogoTheme = (value: unknown): value is LogoTheme =>
  value === 'light' || value === 'dark';

/** The stored setting's words, whatever was stored. */
export function parseButtonText(value: unknown): string {
  const text = isRecord(value) && isString(value.buttonText) ? value.buttonText : '';
  return text.trim().slice(0, BUTTON_TEXT_MAX);
}

/** What the organization's button says. */
export function buttonLabel(buttonText: string): string {
  return buttonText.trim() || PROVIDER_LABELS.organization;
}

/**
 * The logo each page draws: its own, or the other's where it has none.
 * Null when there is no logo at all.
 */
export function logoFor(logos: SignInBranding['logos']): Record<LogoTheme, string> | null {
  const light = logos.light ?? logos.dark;
  const dark = logos.dark ?? logos.light;
  return light && dark ? { light, dark } : null;
}

/** Why a picked file cannot be a logo, before it is sent; null when it can. */
export function logoFileProblem(file: { type: string; size: number }): string | null {
  if (!LOGO_TYPES.some((type) => type === file.type)) return 'Use an SVG, PNG, JPEG or WebP.';
  if (file.size === 0) return 'That file is empty.';
  if (file.size > LOGO_MAX_BYTES) return 'Use a file under 200 KB.';
  return null;
}

const startsWith = (bytes: Uint8Array, start: number[], at = 0): boolean =>
  start.every((byte, index) => bytes[at + index] === byte);

/**
 * Whether text begins as an SVG does: the `<svg` tag, after at most a
 * byte-order mark, an XML declaration, comments and a doctype. Read
 * left to right with no pattern that can try a comment's end twice.
 */
export function startsAsSvg(text: string): boolean {
  let rest = text.replace(/^\uFEFF/, '').trimStart();
  /** Drop one leading piece that opens with `open` and runs to `close`; false when there is none. */
  const skip = (open: string, close: string): boolean => {
    if (!rest.slice(0, open.length).toLowerCase().startsWith(open)) return false;
    const end = rest.indexOf(close, open.length);
    if (end === -1) return false;
    rest = rest.slice(end + close.length).trimStart();
    return true;
  };
  skip('<?xml', '?>');
  while (skip('<!--', '-->'));
  if (skip('<!doctype', '>')) while (skip('<!--', '-->'));
  return /^<svg[\s>]/i.test(rest);
}

/**
 * What kind of picture the bytes are, by their own beginning and not by
 * what the upload called them; null when they are none the app serves.
 */
export function logoTypeOf(bytes: Uint8Array): (typeof LOGO_TYPES)[number] | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8))
    return 'image/webp';
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 2048));
  return startsAsSvg(head) ? 'image/svg+xml' : null;
}

const logoAddress = (value: unknown): string | null => (isString(value) ? value : null);

/** The branding a route answered with, or null when the answer is something else. */
export function parseBranding(value: unknown): SignInBranding | null {
  if (!isRecord(value) || !isString(value.buttonText) || !isRecord(value.logos)) return null;
  return {
    buttonText: value.buttonText,
    logos: { light: logoAddress(value.logos.light), dark: logoAddress(value.logos.dark) },
  };
}
