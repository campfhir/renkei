/**
 * The "Invited" card (invites-panel.tsx), on a project's People tab and
 * on Organization › Invites: the open invites of people from outside
 * the organization, the dialog one is made in by whoever may invite
 * people, and the link an invite is passed on by. On Organization ›
 * Invites the dialog also asks which project. Someone who may not
 * invite is shown no card at all.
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
  /** The organization's roles whoever takes it up is given, by id. */
  roleIds: string[];
  /** The project it is for, where the list is of every project's. */
  projectName?: string;
  expiresAt: string;
  expired: boolean;
}

/** Something to choose in the dialog: a role to give, a project to invite onto. */
export interface Choice {
  id: string;
  name: string;
}

/** What the server says when the card is opened. */
export interface InvitesLoaded {
  mayInvite: boolean;
  roles: Choice[];
  /** Every project there is to invite onto; absent on a project's own card. */
  projects?: Choice[];
  invites: Invite[];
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
  /** The organization's roles to give; none leaves the person their sign-in's default. */
  roleIds: string[];
  /** The project chosen, where there is one to choose; '' until then. */
  projectId: string;
  busy: boolean;
  error: string | null;
}

export interface InvitesState {
  /** Whether the person looking may invite: until the server says so, no. */
  allowed: boolean;
  roles: Choice[];
  /** The projects to choose from; null on a project's own card. */
  projects: Choice[] | null;
  invites: Invite[];
  form: InviteForm | null;
  link: InviteLink | null;
  /** The invite a new link or an ending is on its way for. */
  busyId: string | null;
  error: string | null;
}

export type InvitesAction =
  | ({ type: 'loaded' } & InvitesLoaded)
  | { type: 'formOpened' }
  | { type: 'formClosed' }
  | { type: 'emailChanged'; email: string }
  | { type: 'roleChosen'; role: InviteRole }
  | { type: 'rolesChosen'; roleIds: string[] }
  | { type: 'projectChosen'; projectId: string }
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
  allowed: false,
  roles: [],
  projects: null,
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
      return {
        ...state,
        allowed: action.mayInvite,
        roles: action.roles,
        projects: action.projects ?? null,
        invites: action.invites,
      };
    case 'formOpened':
      return {
        ...state,
        error: null,
        form: {
          email: '',
          role: 'contributor',
          roleIds: [],
          projectId: '',
          busy: false,
          error: null,
        },
      };
    case 'formClosed':
      return { ...state, form: null };
    case 'emailChanged':
      return inForm(state, { email: action.email, error: null });
    case 'roleChosen':
      return inForm(state, { role: action.role, error: null });
    case 'rolesChosen':
      return inForm(state, { roleIds: action.roleIds, error: null });
    case 'projectChosen':
      return inForm(state, { projectId: action.projectId, error: null });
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
        ...state,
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

/** Invite is for an address, and a project where there is one to choose. */
export function canInvite(state: InvitesState): boolean {
  const { form } = state;
  if (form === null || form.busy || !looksLikeEmail(form.email)) return false;
  return state.projects === null || form.projectId !== '';
}

/** What Invite sends: the project only where one was chosen. */
export function inviteBody(form: InviteForm): {
  email: string;
  role: InviteRole;
  roleIds: string[];
  projectId?: string;
} {
  return {
    email: form.email.trim(),
    role: form.role,
    roleIds: form.roleIds,
    ...(form.projectId ? { projectId: form.projectId } : {}),
  };
}

/** The names of the roles an invite gives, in the roles' own order; one that is gone is left out. */
export const roleNames = (invite: Invite, roles: readonly Choice[]): string[] =>
  roles.filter((role) => invite.roleIds.includes(role.id)).map((role) => role.name);

/** An invite past its date can only be given a new link or ended; nothing is offered twice at once. */
export function rowOffers(
  state: InvitesState,
  invite: Invite
): { newLink: boolean; revoke: boolean } {
  const free = state.busyId === null;
  return { newLink: free, revoke: free && state.busyId !== invite.id };
}
