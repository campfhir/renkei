/**
 * The organization's sign-in as the sign-in page shows it: the words on
 * its button (the `sign_in_branding` setting) and its logos
 * (`sign_in_logos`), set on Organization › Sign-in.
 */

import { configCacheTtlMs, getDataStore } from '@renkei/db';
import {
  BUTTON_TEXT_MAX,
  LOGO_MAX_BYTES,
  NO_BRANDING,
  logoTypeOf,
  parseButtonText,
  type LogoTheme,
  type SignInBranding,
} from './branding-rules';

export * from './branding-rules';

const KEY = 'sign_in_branding';
const CACHE_TTL_MS = 60_000;
let cache: { value: SignInBranding; expiresAt: number } | null = null;

/** Where a logo is served from; the time it was saved makes a new one a new address. */
export const logoUrl = (theme: LogoTheme, updatedAt: Date): string =>
  `/api/auth/branding/logo/${theme}?v=${updatedAt.getTime()}`;

/** Never throws: a database that cannot answer reads as the app's own look. */
export async function getSignInBranding(
  options: { fresh?: boolean } = {}
): Promise<SignInBranding> {
  if (!options.fresh && cache && cache.expiresAt > Date.now()) return cache.value;
  try {
    const store = getDataStore();
    const [setting, logos] = await Promise.all([store.settings.get(KEY), store.signInLogos.list()]);
    const url = (theme: LogoTheme) => {
      const logo = logos.find((entry) => entry.theme === theme);
      return logo ? logoUrl(theme, logo.updatedAt) : null;
    };
    const value = {
      buttonText: parseButtonText(setting),
      logos: { light: url('light'), dark: url('dark') },
    };
    cache = { value, expiresAt: Date.now() + configCacheTtlMs(CACHE_TTL_MS) };
    return value;
  } catch {
    return NO_BRANDING;
  }
}

export async function saveButtonText(buttonText: string): Promise<void> {
  await getDataStore().settings.set(KEY, {
    buttonText: buttonText.trim().slice(0, BUTTON_TEXT_MAX),
  });
  cache = null;
}

/** Keep a logo. A string says why these bytes cannot be one; null when kept. */
export async function saveLogo(
  theme: LogoTheme,
  bytes: Uint8Array,
  now: Date
): Promise<string | null> {
  if (bytes.length === 0) return 'That file is empty.';
  if (bytes.length > LOGO_MAX_BYTES) return 'Use a file under 200 KB.';
  const contentType = logoTypeOf(bytes);
  if (!contentType) return 'Use an SVG, PNG, JPEG or WebP.';
  await getDataStore().signInLogos.set({
    theme,
    contentType,
    data: Buffer.from(bytes).toString('base64'),
    updatedAt: now,
  });
  cache = null;
  return null;
}

export async function removeLogo(theme: LogoTheme): Promise<boolean> {
  const removed = await getDataStore().signInLogos.remove(theme);
  cache = null;
  return removed;
}

/** A logo's bytes and kind, for the route that serves it. */
export async function readLogo(
  theme: LogoTheme
): Promise<{ contentType: string; bytes: Uint8Array } | null> {
  const logo = await getDataStore().signInLogos.get(theme);
  return logo ? { contentType: logo.contentType, bytes: Buffer.from(logo.data, 'base64') } : null;
}
