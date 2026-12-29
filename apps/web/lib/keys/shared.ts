/**
 * What the key status looks like on both sides of the wire
 * (docs/delegate-key-design.md): the shape GET /api/keys
 * serves and the KeyGuard and the preferences section read, plus the
 * automation-window choices. Nothing server-only is imported here, so a
 * client component can import this file without dragging the database
 * driver into the browser bundle.
 */

/** The automation window a person may choose, in days; the default is the most (decision 4). */
export const AUTOMATION_WINDOW_DAYS = [7, 14, 30] as const;
export const AUTOMATION_WINDOW_DEFAULT_DAYS = 30;

export interface KeyStatusView {
  enrolled: boolean;
  /** A key row from before held keys: the browser enrolls on this sign-in. */
  legacy: boolean;
  /** That older row is passphrase-derived: enrollment needs the passphrase to move its rows. */
  legacyNeedsPassphrase: boolean;
  publicKey: string | null;
  wrappedPrivateKey: string | null;
  wrappedAutomationKey: string | null;
  version: number;
  enrolledAt: string | null;
  /** The live delegate instances and their public keys: what to seal to. */
  instances: { id: string; publicKey: string }[];
  /**
   * The deployment's delegate signing key (raw Ed25519, base64) and its
   * signature over `instances`, for a browser deciding whether to seal to
   * an instance it has not seen before; both null when the delegate has no
   * signing key, in which case the browser asks the person.
   */
  instanceSigningKey: string | null;
  instancesSignature: string | null;
  /** Every live instance holds this session's delegation: nothing to do. */
  sessionDelegated: boolean;
  /** Some live instance lacks this session's delegation (a restart, a new instance): seal again. */
  instancesMissingSession: string[];
  /** Live instances holding the person's automation delegation, and until when. */
  automationInstances: string[];
  automationUntil: string | null;
  /** The window the person chose for their agents, in days. */
  automationDays: number;
  /**
   * Devices asking for the key, for an enrolled device to approve by typing
   * the code the asking device shows; the code itself is never listed.
   */
  pendingDevices: { id: string; createdAt: string; userAgent: string | null }[];
  /** The delegate could not be reached; the browser retries. */
  unavailable: boolean;
}

/**
 * A user agent as a person would say it — "Chrome on Windows", "Safari on
 * iPhone" — for the approver judging whose request this is. Honest about
 * what it cannot tell: an unknown string reads as "an unknown browser".
 */
export function describeUserAgent(userAgent: string | null): string {
  if (!userAgent) return 'an unknown browser';
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /OPR\//.test(userAgent)
      ? 'Opera'
      : /Firefox\//.test(userAgent)
        ? 'Firefox'
        : /Chrome\//.test(userAgent)
          ? 'Chrome'
          : /Safari\//.test(userAgent)
            ? 'Safari'
            : 'an unknown browser';
  const platform = /iPhone|iPad/.test(userAgent)
    ? 'iPhone or iPad'
    : /Android/.test(userAgent)
      ? 'Android'
      : /Windows/.test(userAgent)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(userAgent)
          ? 'a Mac'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : null;
  return platform ? `${browser} on ${platform}` : browser;
}

/** When an ask was made, for the approver: a local time. */
export function askedAtText(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? ''
    : at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** How old a sign-in may be for "I lost my key" to go ahead (the identity provider change asks the same). */
export const LOST_KEY_SIGN_IN_MS = 15 * 60_000;

/** Whether a session that began at `createdAt` is no older than `withinMs` at `now`; one with no start is not. */
export function signedInWithin(
  createdAt: Date | undefined,
  now: number,
  withinMs: number
): boolean {
  return createdAt !== undefined && now - createdAt.getTime() <= withinMs;
}

/** The query the app comes back with after the fresh sign-in "I lost my key" asks for. */
export const LOST_KEY_PARAM = 'lost-key';

/**
 * Where "Sign in again" goes when starting over needs a fresh sign-in: the
 * sign-in route, told to ask the identity provider for the person's
 * credentials again, and to come back with the lost-key step open.
 */
export function lostKeySignInHref(): string {
  const params = new URLSearchParams({ redirect: `/?${LOST_KEY_PARAM}=1`, fresh: '1' });
  return `/api/auth/oidc/login?${params.toString()}`;
}

/**
 * The recovery key as a file to keep: the key on a line of its own, whose
 * account it is and when it was saved. `savedOn` is a day (YYYY-MM-DD),
 * passed in so this stays pure.
 */
export function recoveryKeyFile(input: { key: string; account: string | null; savedOn: string }): {
  name: string;
  text: string;
} {
  const lines = [
    'Renkei recovery key',
    '',
    input.key,
    '',
    ...(input.account ? [`Account: ${input.account}`] : []),
    `Saved: ${input.savedOn}`,
    '',
    'Type this key on a new device to open your chats and connections there.',
    'Anyone who has it and can sign in as you can read them. Keep it somewhere safe.',
    '',
  ];
  return { name: `renkei-recovery-key-${input.savedOn}.txt`, text: lines.join('\n') };
}
