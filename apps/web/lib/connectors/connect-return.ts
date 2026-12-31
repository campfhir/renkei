/**
 * Where a person goes back to once they have connected something.
 *
 * A connect leaves the app for the vendor's sign-in and comes back through
 * one callback. A person sent to Connectors from somewhere (Home, a chat)
 * is returned there, told it worked: the page they started on names itself
 * in the link (`?back=`), the Connectors page keeps that in a cookie for
 * the ten minutes a sign-in may take, and the callback reads it
 * (connected-redirect.ts). Someone who opened Connectors themselves stays
 * on it.
 *
 * Only a path inside the app is ever gone back to: anything else is
 * Connectors. Pure, and safe in the browser.
 */

export const CONNECT_RETURN_COOKIE = 'renkei_connect_return';
/** How long a sign-in at the vendor may take before the return is forgotten. */
export const CONNECT_RETURN_SECONDS = 600;
/** The address's name for where to go back to, and for what was connected. */
export const BACK_PARAM = 'back';
export const CONNECTED_PARAM = 'connected';

const CONNECTORS = '/preferences/connectors';

/**
 * The path to go back to, from what a link or a cookie carried: a path of
 * this app's pages, or Connectors. Another site's address, a
 * protocol-relative one (`//host`), an API route and anything overlong
 * are not places to send a person.
 */
export function returnPath(value: string | null | undefined): string {
  if (!value || value.length > 512) return CONNECTORS;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return CONNECTORS;
  let url: URL;
  try {
    url = new URL(value, 'http://renkei.invalid');
  } catch {
    return CONNECTORS;
  }
  if (url.host !== 'renkei.invalid' || url.pathname.startsWith('/api/')) return CONNECTORS;
  return `${url.pathname}${url.search}`;
}

/** A link to Connectors (or to a connector on it) that comes back to `from` once something is connected. */
export function withBack(href: string, from: string): string {
  const [rest, hash] = href.split('#');
  const [path, query] = rest.split('?');
  const search = new URLSearchParams(query ?? '');
  search.set(BACK_PARAM, from);
  return `${path}?${search.toString()}${hash ? `#${hash}` : ''}`;
}

/** The address's name for what a chat's card offered when the person left to connect it. */
export const OFFERED_PARAM = 'offered';

const CHAT_PATH = /^\/chat\/([0-9a-f-]{36})$/;

/**
 * Where a chat's connector card comes back to: the chat, naming what the
 * card offered, so the end of the connect can switch it on there
 * (connected-redirect.ts).
 */
export function chatReturn(chatId: string, offered: readonly string[]): string {
  return `/chat/${chatId}?${OFFERED_PARAM}=${encodeURIComponent(offered.join(','))}`;
}

/**
 * A return path read back: the path to go to with the card's note taken
 * off, and, when it is a chat's, the chat and what its card offered.
 */
export function offeredReturn(back: string | null | undefined): {
  back: string;
  chatId: string | null;
  offered: string[];
} {
  const url = new URL(returnPath(back), 'http://renkei.invalid');
  const offered = (url.searchParams.get(OFFERED_PARAM) ?? '').split(',').filter(Boolean);
  url.searchParams.delete(OFFERED_PARAM);
  const chatId = CHAT_PATH.exec(url.pathname)?.[1] ?? null;
  return {
    back: `${url.pathname}${url.search}`,
    chatId,
    offered: chatId === null ? [] : offered,
  };
}

/** Where the callback sends a person: the path to go back to, saying what was connected. */
export function connectedPath(back: string | null | undefined, connected: string): string {
  const url = new URL(returnPath(back), 'http://renkei.invalid');
  url.searchParams.set(CONNECTED_PARAM, connected);
  return `${url.pathname}${url.search}`;
}

/** The same address with the note of what was connected taken off, once it has been said. */
export function withoutConnected(pathAndSearch: string): string {
  const url = new URL(pathAndSearch, 'http://renkei.invalid');
  url.searchParams.delete(CONNECTED_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The cookie the Connectors page sets for a `?back=` it was opened with. */
export function returnCookie(back: string): string {
  return `${CONNECT_RETURN_COOKIE}=${encodeURIComponent(returnPath(back))}; Path=/; Max-Age=${CONNECT_RETURN_SECONDS}; SameSite=Lax`;
}

/** The cookie that forgets it: Connectors opened with no `?back=`. */
export function forgetCookie(): string {
  return `${CONNECT_RETURN_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}

/** What Home, or any page, says once the person is back: "Outlook is connected." */
export function connectedWords(label: string | null): string {
  return label ? `${label} is connected.` : 'It is connected.';
}
