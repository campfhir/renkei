/**
 * The organization's message service: an HTTP API that sends an email on
 * the app's behalf, for the mail no person sends — a code that proves an
 * address, an invite's link (mail.ts).
 *
 * The app is a client of it. It signs a short-lived assertion with its
 * own private key, exchanges that for an access token
 * (`POST /api/auth/token`, the jwt-bearer grant), and sends with the
 * token (`POST /api/message`). The token is kept until shortly before
 * it ends; a 401 on a send fetches a new one and tries once more. The
 * service answers 202: accepted, not delivered.
 *
 * Configured by the deployment (`messageServiceConfig`); with nothing
 * set there is no service, and the app sends no mail of its own.
 */

import { importPKCS8, SignJWT } from 'jose';
import { isRecord, isString } from '@renkei/guards';

export interface MessageServiceConfig {
  /** The service's origin, with no trailing slash. */
  url: string;
  clientId: string;
  /** PKCS#8 PEM. Its public half is registered with the service. */
  privateKey: string;
  /** What the key signs with, as registered: RS256 unless said otherwise. */
  algorithm: string;
  /** The `kid` of the key, for a client registered by a JWKS URL. */
  keyId: string | null;
  /** The sender, where it is not the service's own default. */
  from: string | null;
}

type Env = Record<string, string | undefined>;

/** The deployment's configuration, or null when any of the three it needs is missing. */
export function messageServiceConfig(env: Env = process.env): MessageServiceConfig | null {
  const url = env.MESSAGE_SERVICE_URL?.trim().replace(/\/+$/, '');
  const clientId = env.MESSAGE_SERVICE_CLIENT_ID?.trim();
  // A PEM kept on one line in an environment file has its line ends spelled out.
  const privateKey = env.MESSAGE_SERVICE_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  if (!url || !clientId || !privateKey) return null;
  return {
    url,
    clientId,
    privateKey,
    algorithm: env.MESSAGE_SERVICE_ALGORITHM?.trim() || 'RS256',
    keyId: env.MESSAGE_SERVICE_KEY_ID?.trim() || null,
    from: env.MESSAGE_SERVICE_FROM?.trim() || null,
  };
}

export interface EmailToSend {
  to: string;
  /** A template too: `{{{name}}}` is filled from `data` as it is, which is right for a subject. */
  subject: string;
  /** HTML with `{{name}}` placeholders, which the service fills from `data`, escaped. */
  template: string;
  data: Record<string, string>;
  /** Holds a secret (a code, a link that signs someone in): the service keeps it from its own staff. */
  sensitive?: boolean;
}

export type Sent = { ok: true; messageId: string | null } | { ok: false; reason: string };

export interface MessageService {
  /** Never throws: a failure is `ok: false`, with why for the log. */
  sendEmail(email: EmailToSend): Promise<Sent>;
}

const ASSERTION_SECONDS = 300;
/** A token is replaced this long before it ends. */
const EARLY_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;

type Fetcher = typeof fetch;

export function messageService(
  config: MessageServiceConfig,
  fetcher: Fetcher = fetch,
  now: () => number = Date.now
): MessageService {
  const tokenUrl = `${config.url}/api/auth/token`;
  let token: { value: string; until: number } | null = null;

  async function newToken(): Promise<string> {
    const key = await importPKCS8(config.privateKey, config.algorithm);
    const seconds = Math.floor(now() / 1000);
    const assertion = await new SignJWT({})
      .setProtectedHeader({ alg: config.algorithm, ...(config.keyId ? { kid: config.keyId } : {}) })
      .setIssuer(config.clientId)
      .setSubject(config.clientId)
      .setAudience(tokenUrl)
      .setIssuedAt(seconds)
      .setExpirationTime(seconds + ASSERTION_SECONDS)
      .sign(key);
    const response = await fetcher(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok || !isRecord(body) || !isString(body.access_token)) {
      const why = isRecord(body) && isString(body.error) ? body.error : 'no token';
      throw new Error(`the token request was answered ${response.status} (${why})`);
    }
    const lasts = typeof body.expires_in === 'number' ? body.expires_in * 1000 : 0;
    token = { value: body.access_token, until: now() + lasts - EARLY_MS };
    return token.value;
  }

  const currentToken = async (): Promise<string> =>
    token && token.until > now() ? token.value : newToken();

  const post = (email: EmailToSend, bearer: string): Promise<Response> =>
    fetcher(`${config.url}/api/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
      body: JSON.stringify({
        type: 'email',
        to: email.to,
        subject: email.subject,
        template: email.template,
        data: email.data,
        isHtml: true,
        ...(config.from ? { from: config.from } : {}),
        ...(email.sensitive ? { sensitive: true } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

  return {
    async sendEmail(email) {
      try {
        let response = await post(email, await currentToken());
        if (response.status === 401) {
          token = null;
          response = await post(email, await newToken());
        }
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok || !isRecord(body) || body.success !== true) {
          const why = isRecord(body) && isString(body.error) ? body.error : 'no reason given';
          return { ok: false, reason: `the send was answered ${response.status} (${why})` };
        }
        return { ok: true, messageId: isString(body.messageId) ? body.messageId : null };
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

let configured: MessageService | null | undefined;

/** The deployment's message service, made once; null when none is configured. */
export function configuredMessageService(): MessageService | null {
  if (configured === undefined) {
    const config = messageServiceConfig();
    configured = config ? messageService(config) : null;
  }
  return configured;
}
