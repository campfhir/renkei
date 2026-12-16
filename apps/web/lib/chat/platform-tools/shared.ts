import { getPublicBaseUrl } from '@renkei/settings';
import { ROLE_OPERATOR } from '@/lib/access';
import type { LocalToolContext } from '../local-tools';

/** invariant: the "connector" find_tools lists the deferred platform tools under. */
export const PLATFORM_CONNECTOR = 'renkei';

export const PLATFORM_LABEL = 'Renkei itself';

export function isOperator(context: Pick<LocalToolContext, 'roles'>): boolean {
  return (context.roles ?? []).includes(ROLE_OPERATOR);
}

/**
 * why: the app stands behind a proxy, so the address is the one the person's
 * own request arrived at (LocalToolContext.origin), never this process's host.
 * A turn with no request behind it falls back to the deployment's declared
 * address, and with neither the path stands alone.
 */
export function linkTo(context: Pick<LocalToolContext, 'origin'>, path: string): string {
  const origin = (context.origin ?? getPublicBaseUrl() ?? '').replace(/\/+$/, '');
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
}

/** example: `[label](link)`, the form a reply should hand a link over in. */
export function markdownLink(
  context: Pick<LocalToolContext, 'origin'>,
  label: string,
  path: string
): string {
  return `[${label.replace(/[[\]]/g, '')}](${linkTo(context, path)})`;
}
