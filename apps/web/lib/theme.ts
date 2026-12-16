/**
 * invariant: `<html data-theme>` is what everything renders against (the
 * `@custom-variant dark` and the `[data-theme='dark']` blocks in
 * globals.css), and this module never leaves it as 'auto'. That would ask
 * every one of those rules to re-implement system-preference resolution, so
 * it is done once, here, and the DOM only ever sees a concrete 'light' or
 * 'dark'.
 */

import type { ThemeMode } from '@renkei/user-prefs/prefs';

export function themeStorageKey(): string {
  return `renkei:theme`;
}

/**
 * vendor: the browser's own `storage` event only ever reaches other tabs of
 * the same origin, never the one that wrote.
 *
 * why: so setStoredThemeMode tells these listeners itself, and the shell's
 * ThemeSync in this tab hears a pick made in the Appearance form. Without it,
 * the tab where somebody picked Dark would keep following the system until
 * they reloaded it. Module state rather than a DOM event: the form and the
 * shell share this one module instance.
 */
const localListeners = new Set<(mode: ThemeMode) => void>();

function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'auto' || value === 'light' || value === 'dark';
}

/** invariant: null if nothing valid is cached. */
export function getStoredThemeMode(): ThemeMode | null {
  try {
    const stored = window.localStorage.getItem(themeStorageKey());
    return isThemeMode(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function setStoredThemeMode(mode: ThemeMode): void {
  try {
    window.localStorage.setItem(themeStorageKey(), mode);
  } catch {
    // why: the preference just won't stick in this browser.
  }
  // why: told separately from the write: a browser that refuses localStorage
  // should still render the pick for the rest of this visit.
  for (const listener of localListeners) listener(mode);
}

/**
 * invariant: the cached mode moves on a pick in this tab (setStoredThemeMode
 * above) or a pick or save in another tab of the same browser (the `storage`
 * event).
 */
export function subscribeStoredThemeMode(onChange: (mode: ThemeMode) => void): () => void {
  const key = themeStorageKey();
  const onLocal = (mode: ThemeMode) => onChange(mode);
  const onStorage = (event: StorageEvent) => {
    // vendor: a null key is `localStorage.clear()`, which took this key with
    // it.
    if (event.key !== null && event.key !== key) return;
    onChange(getStoredThemeMode() ?? 'auto');
  };
  localListeners.add(onLocal);
  window.addEventListener('storage', onStorage);
  return () => {
    localListeners.delete(onLocal);
    window.removeEventListener('storage', onStorage);
  };
}

export function resolveThemeMode(mode: ThemeMode): 'light' | 'dark' {
  if (mode !== 'auto') return mode;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/**
 * vendor: a same-value setAttribute is still a mutation to the browser: a
 * style recalculation, and every MutationObserver watching the attribute (the
 * code editor has one).
 *
 * why: so it is skipped when the attribute already says so. ThemeSync calls
 * this on every wake-up of an 'auto' tab.
 */
export function applyThemeMode(mode: ThemeMode): void {
  const resolved = resolveThemeMode(mode);
  const root = document.documentElement;
  if (root.getAttribute('data-theme') !== resolved) root.setAttribute('data-theme', resolved);
}
