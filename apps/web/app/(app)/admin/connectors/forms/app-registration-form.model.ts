import { optionWithin, scopesOfOptions, type ScopeOption } from '@/lib/scope-catalog';

/** invariant: what GET /api/admin/connectors/<connector> answers, as far as these forms read it. */
export interface AppRegistrationConfig {
  configured: boolean;
  enabled: boolean;
  clientId: string | null;
  scopes: string | null;
  hasClientSecret: boolean;
  /** invariant: Atlassian apps only: an override of the OAuth callback. */
  redirectUri?: string | null;
  /** invariant: Entra Developer only: the directory the app authorizes against. */
  directoryTenantId?: string | null;
}

export interface AppRegistrationSpec {
  options: readonly ScopeOption[];
  /**
   * invariant: scopes added to every save, never offered as a box
   * (offline_access, `account`, openid…).
   */
  alwaysScopes: readonly string[];
  /** invariant: Entra Developer: a required Directory (tenant) ID. */
  directory?: boolean;
  /** invariant: Atlassian: an optional redirect URI override. */
  redirectUri?: boolean;
}

export interface AppRegistrationFields {
  clientId: string;
  clientSecret: string;
  directoryTenantId: string;
  redirectUri: string;
  enabled: boolean;
  /** invariant: the ticked capability boxes, by option id. */
  checkedIds: ReadonlySet<string>;
}

export interface AppRegistrationState {
  fields: AppRegistrationFields;
  busy: boolean;
  notice: string | null;
  error: string | null;
}

export type AppRegistrationAction =
  /** invariant: the stored registration arrived, or arrived again after a save. */
  | { type: 'loaded'; config: AppRegistrationConfig }
  | {
      type: 'edit';
      patch: Partial<Omit<AppRegistrationFields, 'checkedIds'>>;
    }
  | { type: 'toggle'; optionId: string; on: boolean }
  | { type: 'saving' }
  | { type: 'saved' }
  | { type: 'save-failed'; error: string };

export function initialAppRegistration(spec: AppRegistrationSpec): AppRegistrationState {
  return {
    fields: {
      clientId: '',
      clientSecret: '',
      directoryTenantId: '',
      redirectUri: '',
      enabled: true,
      checkedIds: new Set(
        spec.options.filter((option) => option.defaultChecked).map((option) => option.id)
      ),
    },
    busy: false,
    notice: null,
    error: null,
  };
}

/**
 * invariant: an option is ticked when the ceiling covers its whole bundle.
 *
 * why: a ceiling that matches no option (one saved before the granular
 * migration) leaves the current boxes as they are, so re-saving lands on sane
 * scopes.
 */
export function checkedFromCeiling(
  options: readonly ScopeOption[],
  scopes: string | null,
  current: ReadonlySet<string>
): ReadonlySet<string> {
  if (!scopes) return current;
  const stored = new Set(scopes.split(/\s+/));
  const matching = options.filter((option) => optionWithin(option, stored));
  return matching.length > 0 ? new Set(matching.map((option) => option.id)) : current;
}

export function appRegistrationReducer(
  spec: AppRegistrationSpec
): (state: AppRegistrationState, action: AppRegistrationAction) => AppRegistrationState {
  return (state, action) => {
    switch (action.type) {
      case 'loaded': {
        const { config } = action;
        return {
          ...state,
          fields: {
            ...state.fields,
            clientId: config.clientId ?? '',
            directoryTenantId: config.directoryTenantId ?? '',
            redirectUri: config.redirectUri ?? '',
            checkedIds: config.configured
              ? checkedFromCeiling(spec.options, config.scopes, state.fields.checkedIds)
              : state.fields.checkedIds,
            // why: a registration never saved starts enabled: saving it is
            // turning it on.
            enabled: config.configured ? config.enabled : true,
          },
        };
      }
      case 'edit':
        return { ...state, fields: { ...state.fields, ...action.patch } };
      case 'toggle': {
        const checkedIds = new Set(state.fields.checkedIds);
        if (action.on) checkedIds.add(action.optionId);
        else checkedIds.delete(action.optionId);
        return { ...state, fields: { ...state.fields, checkedIds } };
      }
      case 'saving':
        return { ...state, busy: true, notice: null, error: null };
      case 'saved':
        // why: the secret typed is stored now; the field goes blank, meaning
        // "keep".
        return {
          ...state,
          busy: false,
          notice: 'Saved',
          fields: { ...state.fields, clientSecret: '' },
        };
      case 'save-failed':
        return { ...state, busy: false, error: action.error };
    }
  };
}

export function ceilingScopes(spec: AppRegistrationSpec, checkedIds: ReadonlySet<string>): string {
  return [...new Set([...scopesOfOptions(spec.options, checkedIds), ...spec.alwaysScopes])].join(
    ' '
  );
}

export function saveBody(
  spec: AppRegistrationSpec,
  fields: AppRegistrationFields
): Record<string, unknown> {
  const clientSecret = fields.clientSecret.trim();
  const redirectUri = fields.redirectUri.trim();
  return {
    clientId: fields.clientId.trim(),
    ...(spec.directory ? { directoryTenantId: fields.directoryTenantId.trim() } : {}),
    // why: blank means keep the stored secret, so it is left out of the
    // payload.
    ...(clientSecret ? { clientSecret } : {}),
    enabled: fields.enabled,
    scopes: ceilingScopes(spec, fields.checkedIds),
    ...(spec.redirectUri && redirectUri ? { redirectUri } : {}),
  };
}

export const STORED_SECRET_PLACEHOLDER = 'Stored — leave blank to keep';

export function secretField(stored: boolean): {
  required: boolean;
  placeholder: string;
  storedHint: boolean;
} {
  return stored
    ? { required: false, placeholder: STORED_SECRET_PLACEHOLDER, storedHint: true }
    : { required: true, placeholder: '', storedHint: false };
}
