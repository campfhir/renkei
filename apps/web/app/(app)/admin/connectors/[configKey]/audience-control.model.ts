/**
 * Who a connector is for (audience-control.tsx), with no network or React:
 * which choice is shown, what each change saves (choosing Everyone with
 * roles named saves an empty list; picking "only these roles" saves
 * nothing until a role is added), and what a save leaves on screen.
 * Tested in audience-control.model.test.ts.
 */

import { recordOrNull } from '@renkei/guards';

export type AudienceMode = 'everyone' | 'roles';

export interface AudienceState {
  mode: AudienceMode;
  /** The ids of the roles named. */
  values: string[];
  busy: boolean;
  notice: string | null;
  error: string | null;
}

export type AudienceAction =
  | { type: 'choose'; mode: AudienceMode }
  | { type: 'values'; values: string[] }
  | { type: 'saving' }
  | { type: 'saved'; notice: string }
  | { type: 'save-failed'; error: string };

/** A rule already on file opens on "only these roles"; none, on Everyone. */
export function initialAudience(values: string[]): AudienceState {
  return {
    mode: values.length > 0 ? 'roles' : 'everyone',
    values,
    busy: false,
    notice: null,
    error: null,
  };
}

export function audienceReducer(state: AudienceState, action: AudienceAction): AudienceState {
  switch (action.type) {
    case 'choose':
      // Everyone means no roles: the list empties with the choice.
      return action.mode === 'everyone'
        ? { ...state, mode: 'everyone', values: [] }
        : { ...state, mode: 'roles' };
    case 'values':
      return { ...state, values: action.values };
    case 'saving':
      return { ...state, busy: true, notice: null, error: null };
    case 'saved':
      return { ...state, busy: false, notice: action.notice };
    case 'save-failed':
      return { ...state, busy: false, error: action.error };
  }
}

/**
 * The list a change saves, or null when it saves nothing: choosing
 * Everyone saves an empty list only when roles were named, and choosing
 * roles saves nothing until one is added; every edit of the list saves it.
 */
export function savesOnChoose(state: AudienceState, mode: AudienceMode): string[] | null {
  if (mode === 'everyone' && state.values.length > 0) return [];
  return null;
}

/** A role as the control knows it. */
export interface AudienceRole {
  id: string;
  name: string;
  /** It holds the permission to use connectors at all. */
  connectors: boolean;
}

/**
 * The roles whose holders are offered the connector as things stand: the
 * roles named, or every role when none is, and of those only the ones
 * that may use connectors at all.
 */
export function rolesWithAccess(
  values: readonly string[],
  roles: readonly AudienceRole[]
): AudienceRole[] {
  return roles.filter(
    (role) => role.connectors && (values.length === 0 || values.includes(role.id))
  );
}

/** What Save sends. */
export function saveBody(values: readonly string[]): { roleIds: string[] } {
  return { roleIds: [...values] };
}

/** What a good save says. */
export function savedNotice(values: readonly string[], label: string): string {
  if (values.length === 0) return 'Saved. Offered to everyone again.';
  const roles = values.length === 1 ? '1 role' : `${values.length} roles`;
  return `Saved. Only people with ${roles} are offered ${label}.`;
}

/** What a refused save says: the route's error, or a plain fallback. */
export function failedSave(body: unknown): string {
  const record = recordOrNull(body);
  return record && 'error' in record ? String(record.error) : 'Could not save';
}
