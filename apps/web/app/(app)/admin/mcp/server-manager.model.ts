/**
 * invariant: a server is reached one of three ways. `oauth`: each person signs
 * in at the server. `org`: everybody uses one credential the organization holds
 * (a token, an API key in a named header, a sign-in an admin completes for
 * everybody, or the client ID and secret the server issued for Renkei, with
 * nobody signing in). `none`: nobody signs in at all. The organization's
 * sign-in is not in the form: it is a link on the saved server's row.
 *
 * security: the organization's token, key or client secret is typed here and
 * never comes back. The form only knows whether one is stored.
 *
 * why: a server that lists no tools gives a chat nothing to find, so a check
 * says that as a problem.
 *
 * invariant: a server's picture is a reference to one kept elsewhere, an
 * uploaded file, or both (the upload shows where the reference does not load).
 * The file itself stays with the component; the model knows its name and size.
 */

export type Transport = 'streamable_http' | 'sse';
export type AuthMode = 'oauth' | 'org' | 'none';
export type OrgAuthKind = 'bearer' | 'header' | 'oauth' | 'client';

/** invariant: the same limit as MAX_ICON_BYTES in @renkei/connector-mcp. */
export const MAX_ICON_BYTES = 256 * 1024;

/** invariant: a server as GET /api/admin/mcp-servers lists it. */
export interface ServerRow {
  id: string;
  slug: string;
  name: string;
  url: string;
  transport: Transport;
  authMode: AuthMode;
  context: string;
  scopes: string | null;
  clientId: string | null;
  hasClientSecret: boolean;
  enabled: boolean;
  iconUrl: string | null;
  hasIcon: boolean;
  iconSources: string[];
  orgAuthKind: OrgAuthKind | null;
  orgAuthHeader: string | null;
  hasOrgCredential: boolean;
  /** invariant: whether people are offered it as set up. */
  ready: boolean;
  discovered: boolean;
  issuer: string | null;
  supportsRegistration: boolean;
}

export interface Draft {
  id: string | null;
  name: string;
  slug: string;
  url: string;
  transport: Transport;
  authMode: AuthMode;
  context: string;
  scopes: string;
  clientId: string;
  clientSecret: string;
  clearClientSecret: boolean;
  hasClientSecret: boolean;
  enabled: boolean;
  iconUrl: string;

  hasIcon: boolean;
  /** invariant: a file picked to upload on save; null for none. */
  pickedIcon: { name: string; size: number } | null;
  /** invariant: true takes the uploaded picture off on save. */
  removeIcon: boolean;
  orgAuthKind: OrgAuthKind;
  orgAuthHeader: string;
  /** invariant: a new token or key; empty leaves the stored one. */
  orgSecret: string;
  clearOrgCredential: boolean;
  /** invariant: null when no credential is stored for the organization. */
  storedOrgKind: OrgAuthKind | null;
}

export interface CheckResponse {
  ok: boolean;
  open?: boolean;
  problem?: string;
  message?: string;
  server: ServerRow;
  /**
   * invariant: what the server lists with the credential people would use; null
   * when it was not asked.
   */
  tools?: { count: number; names: string[] } | null;

  toolsProblem?: string | null;
}

export interface ServerManagerState {
  servers: ServerRow[];
  /** invariant: null while the form is closed. */
  draft: Draft | null;
  busy: boolean;
  error: string | null;
  /** invariant: what the last check of each server said, by server id. */
  notes: Record<string, string>;
}

export type ServerManagerAction =
  | { type: 'serversLoaded'; servers: ServerRow[] }
  | { type: 'failed'; error: string }
  | { type: 'addPressed' }
  | { type: 'editPressed'; server: ServerRow }
  | { type: 'draftChanged'; patch: Partial<Draft> }
  | { type: 'iconPicked'; name: string; size: number }
  | { type: 'iconUnpicked' }
  | { type: 'cancelled' }
  | { type: 'saveStarted' }
  | { type: 'saved' }
  | { type: 'saveFailed'; error: string }
  | { type: 'checkStarted'; id: string }
  | { type: 'checkAnswered'; id: string; text: string };

export function init(): ServerManagerState {
  return { servers: [], draft: null, busy: false, error: null, notes: {} };
}

function emptyDraft(): Draft {
  return {
    id: null,
    name: '',
    slug: '',
    url: '',
    transport: 'streamable_http',
    authMode: 'oauth',
    context: '',
    scopes: '',
    clientId: '',
    clientSecret: '',
    clearClientSecret: false,
    hasClientSecret: false,
    enabled: true,
    iconUrl: '',
    hasIcon: false,
    pickedIcon: null,
    removeIcon: false,
    orgAuthKind: 'bearer',
    orgAuthHeader: '',
    orgSecret: '',
    clearOrgCredential: false,
    storedOrgKind: null,
  };
}

function draftOf(row: ServerRow): Draft {
  return {
    ...emptyDraft(),
    id: row.id,
    name: row.name,
    slug: row.slug,
    url: row.url,
    transport: row.transport,
    authMode: row.authMode,
    context: row.context,
    scopes: row.scopes ?? '',
    clientId: row.clientId ?? '',
    hasClientSecret: row.hasClientSecret,
    enabled: row.enabled,
    iconUrl: row.iconUrl ?? '',
    hasIcon: row.hasIcon,
    orgAuthKind: row.orgAuthKind ?? 'bearer',
    orgAuthHeader: row.orgAuthHeader ?? '',
    storedOrgKind: row.hasOrgCredential ? row.orgAuthKind : null,
  };
}

export function reducer(
  state: ServerManagerState,
  action: ServerManagerAction
): ServerManagerState {
  const draft = state.draft;
  switch (action.type) {
    case 'serversLoaded':
      return { ...state, servers: action.servers };
    case 'failed':
      return { ...state, error: action.error };
    case 'addPressed':
      return { ...state, draft: emptyDraft(), error: null };
    case 'editPressed':
      return { ...state, draft: draftOf(action.server), error: null };
    case 'draftChanged':
      return draft ? { ...state, draft: { ...draft, ...action.patch } } : state;
    case 'iconPicked':
      // why: a picked file replaces the uploaded one, so there is nothing left
      // to remove.
      return draft
        ? {
            ...state,
            draft: {
              ...draft,
              pickedIcon: { name: action.name, size: action.size },
              removeIcon: false,
            },
          }
        : state;
    case 'iconUnpicked':
      return draft ? { ...state, draft: { ...draft, pickedIcon: null } } : state;
    case 'cancelled':
      return { ...state, draft: null, error: null };
    case 'saveStarted':
      return { ...state, busy: true, error: null };
    case 'saved':
      return { ...state, busy: false, draft: null };
    case 'saveFailed':
      return { ...state, busy: false, error: action.error };
    case 'checkStarted':
      return { ...state, notes: { ...state.notes, [action.id]: CHECKING } };
    case 'checkAnswered':
      return { ...state, notes: { ...state.notes, [action.id]: action.text } };
  }
}

function orgSecretMissing(draft: Draft): boolean {
  if (draft.authMode !== 'org') return false;
  if (draft.orgAuthKind === 'oauth' || draft.orgAuthKind === 'client') return false;
  if (draft.orgSecret.trim()) return false;
  if (draft.clearOrgCredential) return false;
  return draft.storedOrgKind !== draft.orgAuthKind;
}

/** invariant: client credentials are a client ID and its secret: both, typed or already stored. */
function clientMissing(draft: Draft): boolean {
  if (draft.authMode !== 'org' || draft.orgAuthKind !== 'client') return false;
  const secret = draft.clientSecret.trim() || (draft.hasClientSecret && !draft.clearClientSecret);
  return !draft.clientId.trim() || !secret;
}

export function iconProblem(draft: Draft): string | null {
  if (!draft.pickedIcon) return null;
  return draft.pickedIcon.size > MAX_ICON_BYTES
    ? 'The picture is too large: 256 KB at most.'
    : null;
}

export function canSave(state: ServerManagerState): boolean {
  const draft = state.draft;
  if (!draft || state.busy) return false;
  if (!draft.name.trim() || !draft.url.trim()) return false;
  if (draft.authMode === 'org' && draft.orgAuthKind === 'header' && !draft.orgAuthHeader.trim()) {
    return false;
  }
  return !orgSecretMissing(draft) && !clientMissing(draft) && iconProblem(draft) === null;
}

/**
 * invariant: `required`: the client fields are the credential itself (client
 * credentials) and sit in the open. `advanced`: somebody signs in, a person or
 * an admin, and Renkei usually registers its own client, so they are tucked
 * away. `hidden`: no OAuth at all.
 */
export function clientSettings(draft: Draft): 'required' | 'advanced' | 'hidden' {
  if (draft.authMode === 'oauth') return 'advanced';
  if (draft.authMode !== 'org') return 'hidden';
  if (draft.orgAuthKind === 'client') return 'required';
  return draft.orgAuthKind === 'oauth' ? 'advanced' : 'hidden';
}

export function orgSecretLabel(draft: Draft): string {
  const what = draft.orgAuthKind === 'header' ? 'API key' : 'Token';
  return draft.storedOrgKind === draft.orgAuthKind ? `${what} (stored — type to replace)` : what;
}

export function saveRequest(draft: Draft): {
  url: string;
  method: 'POST' | 'PATCH';
  body: Record<string, unknown>;
} {
  const org = draft.authMode === 'org';
  return {
    url: draft.id ? `/api/admin/mcp-servers/${draft.id}` : '/api/admin/mcp-servers',
    method: draft.id ? 'PATCH' : 'POST',
    body: {
      name: draft.name,
      // invariant: the tool prefix is fixed once the server exists.
      ...(draft.id ? {} : { slug: draft.slug }),
      url: draft.url,
      transport: draft.transport,
      authMode: draft.authMode,
      context: draft.context,
      scopes: draft.scopes,
      clientId: draft.clientId,
      ...(draft.clientSecret ? { clientSecret: draft.clientSecret } : {}),
      clearClientSecret: draft.clearClientSecret,
      enabled: draft.enabled,
      iconUrl: draft.iconUrl,
      ...(org ? { orgAuthKind: draft.orgAuthKind } : {}),
      ...(org && draft.orgAuthKind === 'header' ? { orgAuthHeader: draft.orgAuthHeader } : {}),
      ...(org &&
      (draft.orgAuthKind === 'bearer' || draft.orgAuthKind === 'header') &&
      draft.orgSecret.trim()
        ? { orgSecret: draft.orgSecret.trim() }
        : {}),
      ...(org && draft.clearOrgCredential ? { clearOrgCredential: true } : {}),
    },
  };
}

export function iconStep(draft: Draft): 'upload' | 'remove' | null {
  if (draft.pickedIcon) return 'upload';
  return draft.removeIcon && draft.hasIcon ? 'remove' : null;
}

export function rowBadges(row: ServerRow): { text: string; tone: 'neutral' | 'amber' | 'blue' }[] {
  const badges: { text: string; tone: 'neutral' | 'amber' | 'blue' }[] = [
    { text: row.transport === 'sse' ? 'SSE' : 'Streamable HTTP', tone: 'neutral' },
  ];
  if (row.authMode === 'none') badges.push({ text: 'no sign-in', tone: 'amber' });
  if (row.authMode === 'org') {
    badges.push(
      row.ready
        ? { text: 'organization account', tone: 'blue' }
        : { text: 'not ready yet', tone: 'amber' }
    );
  }
  if (!row.enabled) badges.push({ text: 'off', tone: 'neutral' });
  return badges;
}

export function orgSignIn(row: ServerRow): { href: string; label: string } | null {
  if (row.authMode !== 'org' || row.orgAuthKind !== 'oauth') return null;
  return {
    href: `/api/admin/mcp-servers/${row.id}/authorize`,
    label: row.hasOrgCredential ? 'Sign in again' : 'Sign in for the organization',
  };
}

const CHECKING = 'Checking…';

/**
 * why: a second check is not started beside one that is out: two at once would
 * each register Renkei at a server that has no client yet.
 */
export function isChecking(state: ServerManagerState, id: string): boolean {
  return state.notes[id] === CHECKING;
}

export function checkAfterSave(saved: ServerRow): string | null {
  return saved.enabled ? saved.id : null;
}

function toolsText(result: CheckResponse): string {
  if (result.toolsProblem) return ` Its tools could not be listed: ${result.toolsProblem}`;
  const tools = result.tools;
  if (!tools) return ' Connect it yourself on the Connectors page to see the tools it lists.';
  if (tools.count === 0) {
    return ' It lists no tools, so there is nothing for a chat to find or call: check the server, or what this credential may see there.';
  }
  const more = tools.count - tools.names.length;
  const names = tools.names.join(', ') + (more > 0 ? ` and ${more} more` : '');
  return ` It lists ${tools.count} ${tools.count === 1 ? 'tool' : 'tools'}: ${names}.`;
}

function reachedText(result: CheckResponse): string {
  if (result.open) return 'Reachable — this server asked for no sign-in, so anyone can use it.';
  const server = result.server;
  if (server.authMode === 'none') return 'Reachable — no sign-in is used for this server.';
  if (server.authMode === 'org' && server.orgAuthKind === 'client') {
    return `Reachable — Renkei gets its own token at ${server.issuer ?? 'the authorization server'} with the client ID and secret.`;
  }
  if (server.authMode === 'org' && server.orgAuthKind !== 'oauth') {
    return server.hasOrgCredential
      ? 'Reachable — everyone uses the credential the organization holds.'
      : 'Reachable — but no token or key is stored yet, so nobody is offered this server.';
  }
  const registration = server.clientId
    ? 'Renkei has a client registered there.'
    : server.supportsRegistration
      ? 'Renkei will register itself on first connect.'
      : 'It offers no automatic registration: enter the client ID it issued for Renkei.';
  const reached = `Reachable — signs in at ${server.issuer ?? 'its authorization server'}. ${registration}`;
  if (server.authMode !== 'org') return reached;
  return server.hasOrgCredential
    ? `${reached} An admin has signed in for the organization.`
    : `${reached} Nobody is offered this server until an admin signs in for the organization.`;
}

/** why: the tools are left out where there was no credential in place to ask with. */
export function checkText(result: CheckResponse): string {
  if (!result.ok) return result.message ?? 'The server could not be checked.';
  const reached = reachedText(result);
  const server = result.server;
  const nothingToAskWith = server.authMode === 'org' && !server.ready && !result.toolsProblem;
  return nothingToAskWith ? reached : reached + toolsText(result);
}
