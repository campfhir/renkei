/**
 * Organization › Sign-in's "Sign-in providers" (sign-in-providers.tsx): the
 * organization's registration with Microsoft, Google and GitHub, a row
 * each, under its own provider. What a row's Save sends, when it may be pressed, and what a save,
 * a refusal and a removal leave on the row. The component makes the
 * calls; this is tested in sign-in-providers.model.test.ts. What the
 * server accepts is app/api/admin/sign-in-providers/route.db.test.ts's.
 */

export interface ListedProvider {
  provider: string;
  label: string;
  /** The address the organization registers with the provider. */
  callbackUrl: string;
  registered: boolean;
  clientId: string;
  enabled: boolean;
}

export interface ProviderRow extends ListedProvider {
  /** Typed here, sent once, never shown again. */
  clientSecret: string;
  busy: boolean;
  error: string | null;
  /** The row is as the server has it. */
  saved: boolean;
}

export type ProvidersState = ProviderRow[];

export type ProvidersAction =
  | { type: 'clientIdChanged'; provider: string; clientId: string }
  | { type: 'clientSecretChanged'; provider: string; clientSecret: string }
  | { type: 'switched'; provider: string; enabled: boolean }
  | { type: 'sent'; provider: string }
  | { type: 'saved'; provider: string }
  | { type: 'removed'; provider: string }
  | { type: 'failed'; provider: string; error: string };

export function init(listed: ListedProvider[]): ProvidersState {
  return listed.map((row) => ({ ...row, clientSecret: '', busy: false, error: null, saved: true }));
}

function changeRow(
  state: ProvidersState,
  provider: string,
  change: (row: ProviderRow) => ProviderRow
): ProvidersState {
  return state.map((row) => (row.provider === provider ? change(row) : row));
}

export function reducer(state: ProvidersState, action: ProvidersAction): ProvidersState {
  switch (action.type) {
    case 'clientIdChanged':
      return changeRow(state, action.provider, (row) => ({
        ...row,
        clientId: action.clientId,
        saved: false,
      }));
    case 'clientSecretChanged':
      return changeRow(state, action.provider, (row) => ({
        ...row,
        clientSecret: action.clientSecret,
        saved: false,
      }));
    case 'switched':
      return changeRow(state, action.provider, (row) => ({
        ...row,
        enabled: action.enabled,
        saved: false,
      }));
    case 'sent':
      return changeRow(state, action.provider, (row) => ({ ...row, busy: true, error: null }));
    case 'saved':
      return changeRow(state, action.provider, (row) => ({
        ...row,
        clientId: row.clientId.trim(),
        clientSecret: '',
        registered: true,
        busy: false,
        saved: true,
      }));
    case 'removed':
      return changeRow(state, action.provider, (row) => ({
        ...row,
        clientId: '',
        clientSecret: '',
        enabled: false,
        registered: false,
        busy: false,
        saved: true,
      }));
    case 'failed':
      return changeRow(state, action.provider, (row) => ({
        ...row,
        busy: false,
        error: action.error,
      }));
  }
}

/** Save is for a changed row with a client id, and a secret the first time. */
export function canSave(row: ProviderRow): boolean {
  if (row.busy || row.saved) return false;
  if (!row.clientId.trim()) return false;
  return row.registered || row.clientSecret.length > 0;
}

/** What Save sends: the secret only when one was typed, so the stored one is kept otherwise. */
export function saveBody(row: ProviderRow): {
  provider: string;
  clientId: string;
  clientSecret?: string;
  enabled: boolean;
} {
  return {
    provider: row.provider,
    clientId: row.clientId.trim(),
    ...(row.clientSecret ? { clientSecret: row.clientSecret } : {}),
    enabled: row.enabled,
  };
}
