/**
 * invariant: the wording the Microsoft 365 cards share for a site or group is
 * never an id, whether or not the lookup could name it.
 */

import type { Names } from './card';
import { named, text } from './card';

/**
 * why: an id says nothing to anyone, so a site with neither a looked-up name
 * nor a pasted address to take the last piece of is ''.
 */
export function siteLabel(names: Names, site: unknown): string {
  const found = named(names, 'site', site);
  if (found) return found;
  const value = text(site);
  if (!/^https?:\/\//i.test(value)) return '';
  try {
    const url = new URL(value);
    const segments = url.pathname.split('/').filter(Boolean);
    const sites = segments.indexOf('sites');
    const last = sites === -1 ? '' : (segments[sites + 1] ?? '');
    return decodeURIComponent(last) || url.hostname;
  } catch {
    return '';
  }
}
