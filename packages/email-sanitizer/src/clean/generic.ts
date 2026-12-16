/**
 * why: this file used to hold the heuristic chain too: quoted-chain
 * truncation, the RFC signature delimiter, legal-footer anchors, gateway
 * banner phrases. Those were opinions about what counts as noise, maintained
 * here for every organization at once. An organization now writes its own as
 * sandboxed cleaner scripts, which it can read, test and change without
 * waiting for a release.
 *
 * why: link decoding stayed because a safelinks envelope is an encoding of a
 * URL, and unwrapping it preserves information in a way that dropping a
 * signature block never does. It also cannot reasonably move into a script:
 * the sandbox has a 250ms budget and no URL parser, and every tenant would
 * reimplement percent-decoding and nested-gateway peeling against the same
 * four vendors.
 */

import { collapseWhitespace } from '../normalize';

const SAFE_LINKS_HOST = /^https:\/\/[a-z0-9.-]*\.safelinks\.protection\.outlook\.com\//i;

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'mc_eid',
  'mc_cid',
  '_hsenc',
  '_hsmi',
  'fbclid',
  'gclid',
]);

/**
 * why: a wrapped link is a few hundred characters of opaque token where a
 * readable URL used to be, and mail and invites are full of links. A body
 * left wrapped is largely gibberish by volume, which wastes the chunk budget
 * and drags the embedding toward nothing in particular.
 *
 * vendor: wrappers nest. A message relayed through two gateways arrives as
 * safelinks wrapping urldefense, and unwrapping once leaves the inner wrapper,
 * so the loop below runs until the URL stops changing.
 */
const PROOFPOINT_V3 = /^https:\/\/urldefense\.com\/v3\/__(.+?)__;/i;
const PROOFPOINT_V2 = /^https:\/\/urldefense\.proofpoint\.com\/v2\/url\?/i;
const BARRACUDA = /^https:\/\/linkprotect\.cudasvc\.com\/url\?/i;
const MIMECAST = /^https:\/\/protect[a-z0-9-]*\.mimecast\.com\//i;

function fromParam(url: string, parameter: string): string | null {
  try {
    const inner = new URL(url).searchParams.get(parameter);
    return inner || null;
  } catch {
    return null;
  }
}

function unwrapOnce(url: string): string {
  if (SAFE_LINKS_HOST.test(url)) return fromParam(url, 'url') ?? url;

  // vendor: Proofpoint v3 embeds the target between __ markers rather than in a
  // query parameter.
  const v3 = PROOFPOINT_V3.exec(url);
  if (v3?.[1]) {
    // vendor: v3 substitutes `*` for some characters and describes them in the
    // trailing token. The token is not recoverable here, so the asterisks are
    // dropped: a very slightly lossy URL beats 300 characters of wrapper.
    return v3[1].replace(/\*+/g, '');
  }

  if (PROOFPOINT_V2.test(url)) {
    const encoded = fromParam(url, 'u');
    // vendor: v2's own encoding is `-` for `%` and `_` for `/`, then percent-decoding.
    if (encoded) {
      const restored = encoded.replace(/-/g, '%').replace(/_/g, '/');
      try {
        return decodeURIComponent(restored);
      } catch {
        return restored;
      }
    }
  }

  if (BARRACUDA.test(url)) return fromParam(url, 'a') ?? url;

  // vendor: Mimecast tokens are not reversible, the original lives only in
  // their service. The domain hint it carries is still far better than the token.
  if (MIMECAST.test(url)) {
    const domain = fromParam(url, 'domain');
    return domain ? `https://${domain.replace(/^https?:\/\//i, '')}` : url;
  }

  return url;
}

function unwrapRedirects(url: string): string {
  let current = url;
  // why: bounded, because wrappers nest two deep in practice and a cycle must not spin.
  for (let layer = 0; layer < 4; layer += 1) {
    const next = unwrapOnce(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

function stripTrackingParams(url: string): string {
  try {
    const parsed = new URL(url);
    let changed = false;
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
        changed = true;
      }
    }
    if (!changed) return url;
    const result = parsed.toString();
    return result.endsWith('?') ? result.slice(0, -1) : result;
  } catch {
    return url;
  }
}

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/gi;

export function defluffUrls(text: string): string {
  return text.replace(URL_PATTERN, (match) => stripTrackingParams(unwrapRedirects(match)));
}

/**
 * why: deliberately thin: unwrap the links, tidy the whitespace, stop.
 * Anything more opinionated is a script's job, and a script that receives
 * text this lightly touched can still see the structure it needs. A quoted
 * chain it might want to cut is still recognisably a quoted chain.
 */
export function decodeBody(text: string): string {
  return collapseWhitespace(defluffUrls(text));
}
