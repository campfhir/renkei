/**
 * The mail setup's rules, with nothing of the server in them: the
 * settings screen's model and the route that saves both go by these.
 */

import { isRecord, isString } from '@renkei/guards';

const MAX_LENGTH = 512;

export interface MessageServiceSettings {
  /** The service's origin, with no trailing slash; empty while none is set. */
  url: string;
  /** The client the service registered for this deployment. */
  clientId: string;
  /** The sender, where it is not the service's own default. */
  from: string;
}

export const NO_MESSAGE_SERVICE: MessageServiceSettings = { url: '', clientId: '', from: '' };

export function parseMessageServiceSettings(stored: unknown): MessageServiceSettings {
  if (!isRecord(stored)) return NO_MESSAGE_SERVICE;
  const text = (value: unknown) => (isString(value) ? value : '');
  return { url: text(stored.url), clientId: text(stored.clientId), from: text(stored.from) };
}

/** Settings as they are kept: trimmed, the address with no trailing slash. */
export function tidied(settings: MessageServiceSettings): MessageServiceSettings {
  return {
    url: settings.url.trim().replace(/\/+$/, ''),
    clientId: settings.clientId.trim(),
    from: settings.from.trim(),
  };
}

/** What is wrong with settings someone typed, or null. Both empty is "no service". */
export function settingsProblem(typed: MessageServiceSettings): string | null {
  const { url, clientId, from } = tidied(typed);
  if ([url, clientId, from].some((value) => value.length > MAX_LENGTH)) return 'That is too long.';
  if (!url && !clientId) return null;
  if (!url) return 'Enter the service address.';
  if (!clientId) return 'Enter the client ID.';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'The service address is not a URL.';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return 'The service address must start with https://.';
  }
  return null;
}

/** Whether there is enough to send with. */
export const configured = (settings: MessageServiceSettings): boolean =>
  settings.url !== '' && settings.clientId !== '';

export interface MailSetup {
  settings: MessageServiceSettings;
  /** Where the message service reads the app's public keys. */
  keySetUrl: string;
  /** Each key that has not expired; times as ISO text. */
  keys: { kid: string; createdAt: string; signsFrom: string; expiresAt: string; signs: boolean }[];
}
