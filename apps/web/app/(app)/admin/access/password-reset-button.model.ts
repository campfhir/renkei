/**
 * Access › Password reset link: an administrator makes a link with which
 * someone who forgot their password chooses a new one. The link is shown
 * once, to copy and hand over.
 */

export interface ResetLinkState {
  busy: boolean;
  /** The link just made, while its dialog is open. */
  link: string | null;
  copied: boolean;
  error: string | null;
}

export type ResetLinkAction =
  | { type: 'sent' }
  | { type: 'made'; link: string }
  | { type: 'copied' }
  | { type: 'closed' }
  | { type: 'refused'; error: string };

export const init = (): ResetLinkState => ({ busy: false, link: null, copied: false, error: null });

export function reducer(state: ResetLinkState, action: ResetLinkAction): ResetLinkState {
  switch (action.type) {
    case 'sent':
      return { busy: true, link: null, copied: false, error: null };
    case 'made':
      return { busy: false, link: action.link, copied: false, error: null };
    case 'copied':
      return state.link ? { ...state, copied: true } : state;
    case 'closed':
      return init();
    case 'refused':
      return { busy: false, link: null, copied: false, error: action.error };
  }
}

export const resetLinkUrl = (subject: string): string =>
  `/api/admin/access/${encodeURIComponent(subject)}/password-reset`;
