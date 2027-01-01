/**
 * The "Invited" card on a project's People tab (invites-panel.tsx): the
 * open invites of people from outside the organization, the dialog a
 * project manager makes one in, and the link an invite is passed on by.
 * What Invite sends, when it may be pressed, and what a made, renewed,
 * ended or refused invite leaves on the screen. The component makes the
 * calls; this is tested in invites-panel.model.test.ts. What the server
 * accepts is lib/invites/invites.db.test.ts's.
 */

export type InviteRole = 'contributor' | 'stakeholder' | 'follower';

/** The roles someone from outside may hold, in the order the dialog offers them. */
export const INVITE_ROLE_OPTIONS: { role: InviteRole; label: string }[] = [
  { role: 'contributor', label: 'Contributor' },
  { role: 'stakeholder', label: 'Stakeholder' },
  { role: 'follower', label: 'Follower' },
];

export interface Invite {
  id: string;
  email: string;
  role: InviteRole;
  expiresAt: string;
  expired: boolean;
}

/** The link of an invite just made or renewed: shown once, to copy. */
export interface InviteLink {
  email: string;
  link: string;
  expiresAt: string;
  /** Whether the app sent it itself; when not, the inviter passes it on. */
  delivered: boolean;
  copied: boolean;
}

export interface InviteForm {
  email: string;
  role: InviteRole;
  busy: boolean;
  error: string | null;
}

export interface InvitesState {
  invites: Invite[];
  form: InviteForm | null;
  link: InviteLink | null;
  /** The invite a new link or an ending is on its way for. */
  busyId: string | null;
  error: string | null;
}

export type InvitesAction =
  | { type: 'loaded'; invites: Invite[] }
  | { type: 'formOpened' }
  | { type: 'formClosed' }
  | { type: 'emailChanged'; email: string }
  | { type: 'roleChosen'; role: InviteRole }
  | { type: 'formSent' }
  | { type: 'formFailed'; error: string }
  | { type: 'rowSent'; id: string }
  | { type: 'rowFailed'; error: string }
  /** An invite was made, or an open one given a new link. */
  | { type: 'linkMade'; invite: Invite; link: string; delivered: boolean }
  | { type: 'ended'; id: string }
  | { type: 'copied' }
  | { type: 'linkClosed' };

export const initInvites = (): InvitesState => ({
  invites: [],
  form: null,
  link: null,
  busyId: null,
  error: null,
});

const inForm = (state: InvitesState, change: Partial<InviteForm>): InvitesState =>
  state.form ? { ...state, form: { ...state.form, ...change } } : state;

export function invitesReducer(state: InvitesState, action: InvitesAction): InvitesState {
  switch (action.type) {
    case 'loaded':
      return { ...state, invites: action.invites };
    case 'formOpened':
      return {
        ...state,
        error: null,
        form: { email: '', role: 'contributor', busy: false, error: null },
      };
    case 'formClosed':
      return { ...state, form: null };
    case 'emailChanged':
      return inForm(state, { email: action.email, error: null });
    case 'roleChosen':
      return inForm(state, { role: action.role, error: null });
    case 'formSent':
      return inForm(state, { busy: true, error: null });
    case 'formFailed':
      return inForm(state, { busy: false, error: action.error });
    case 'rowSent':
      return { ...state, busyId: action.id, error: null };
    case 'rowFailed':
      return { ...state, busyId: null, error: action.error };
    case 'linkMade': {
      const { invite } = action;
      // Newest first, as the server lists them; a renewed one keeps its place.
      const known = state.invites.some((listed) => listed.id === invite.id);
      return {
        invites: known
          ? state.invites.map((listed) => (listed.id === invite.id ? invite : listed))
          : [invite, ...state.invites],
        form: null,
        busyId: null,
        error: null,
        link: {
          email: invite.email,
          link: action.link,
          expiresAt: invite.expiresAt,
          delivered: action.delivered,
          copied: false,
        },
      };
    }
    case 'ended':
      return {
        ...state,
        busyId: null,
        error: null,
        invites: state.invites.filter((invite) => invite.id !== action.id),
      };
    case 'copied':
      return state.link ? { ...state, link: { ...state.link, copied: true } } : state;
    case 'linkClosed':
      return { ...state, link: null };
  }
}

/** An address has something either side of an @ and a dot after it; the server has the last word. */
const looksLikeEmail = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim());

export function canInvite(state: InvitesState): boolean {
  return state.form !== null && !state.form.busy && looksLikeEmail(state.form.email);
}

/** What Invite sends. */
export function inviteBody(form: InviteForm): { email: string; role: InviteRole } {
  return { email: form.email.trim(), role: form.role };
}

/** An invite past its date can only be given a new link or ended; nothing is offered twice at once. */
export function rowOffers(
  state: InvitesState,
  invite: Invite
): { newLink: boolean; revoke: boolean } {
  const free = state.busyId === null;
  return { newLink: free, revoke: free && state.busyId !== invite.id };
}
