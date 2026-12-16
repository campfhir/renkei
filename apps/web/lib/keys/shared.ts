/**
 * invariant: nothing server-only is imported here, so a client component
 * can import this file without dragging the database driver into the
 * browser bundle.
 */

/**
 * invariant: in days. The default is the most a person may choose
 * (docs/delegate-key-design.md, decision 4).
 */
export const AUTOMATION_WINDOW_DAYS = [7, 14, 30] as const;
export const AUTOMATION_WINDOW_DEFAULT_DAYS = 30;

export interface KeyStatusView {
  enrolled: boolean;
  /** invariant: a key row from before held keys; the browser enrolls on this sign-in. */
  legacy: boolean;
  legacyNeedsPassphrase: boolean;
  publicKey: string | null;
  wrappedPrivateKey: string | null;
  wrappedAutomationKey: string | null;
  version: number;
  enrolledAt: string | null;
  /** invariant: the live delegate instances only. */
  instances: { id: string; publicKey: string }[];
  /**
   * invariant: raw Ed25519, base64, and its signature over `instances`.
   * Both are null when the delegate has no signing key, in which case the
   * browser asks the person.
   */
  instanceSigningKey: string | null;
  instancesSignature: string | null;
  /** invariant: true when every live instance holds this session's delegation: nothing to do. */
  sessionDelegated: boolean;
  instancesMissingSession: string[];
  automationInstances: string[];
  automationUntil: string | null;
  automationDays: number;
  /**
   * security: devices asking for the key, for an enrolled device to approve
   * by typing the code the asking device shows. The code itself is never
   * listed.
   */
  pendingDevices: { id: string; createdAt: string; userAgent: string | null }[];
  unavailable: boolean;
}

/**
 * why: the approver judges whose request this is from it, so it is honest
 * about what it cannot tell: an unknown string reads as "an unknown
 * browser".
 *
 * example: "Chrome on Windows", "Safari on iPhone".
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

export function askedAtText(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? ''
    : at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
