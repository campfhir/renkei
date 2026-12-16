import { SALESFORCE_ADMIN_KIND, type SalesforceKind } from '@/lib/salesforce-kinds';
import { optionWithin, scopesOfOptions } from '@/lib/scope-catalog';

export interface SalesforceConnectorRow {
  key: string;
  name: string;
  myDomain: string;
  sandbox: boolean;
  enabled: boolean;
  clientId: string;
  scopes: string;
  excludedObjects: string[];
  excludedFields: string[];
  hideRestricted: boolean;
  /** invariant: the tools switched off for this org, by name. */
  disabledTools: string[];
  hasClientSecret: boolean;
}

export interface SalesforceConfig {
  configured: boolean;
  enabled: boolean;
  connectors: SalesforceConnectorRow[];
}

export const isAdminKind = (kind: SalesforceKind): boolean =>
  kind.key === SALESFORCE_ADMIN_KIND.key;

export function emptyListHint(kind: SalesforceKind): string {
  return isAdminKind(kind)
    ? 'Start with a sandbox to build in.'
    : 'Start with your production org.';
}

export function addButtonLabel(kind: SalesforceKind, count: number): string {
  if (count > 0) return 'Add a Salesforce org';
  return isAdminKind(kind) ? 'Add your first org' : 'Add your production org';
}

export function capabilityLabels(kind: SalesforceKind, scopes: string): string[] {
  const stored = new Set(scopes.split(/\s+/));
  return kind.scopeOptions
    .filter((option) => optionWithin(option, stored))
    .map((option) => option.label);
}

export function keptAway(
  connector: Pick<SalesforceConnectorRow, 'excludedObjects' | 'excludedFields' | 'hideRestricted'>
): string {
  const parts = [
    ...connector.excludedObjects.map((name) => `${name} (object)`),
    ...connector.excludedFields,
    ...(connector.hideRestricted ? ['fields classified Restricted or Mission Critical'] : []),
  ];
  return parts.join(', ') || 'nothing';
}

export interface EditorProps {
  kind: SalesforceKind;
  existing: SalesforceConnectorRow | null;
  /** invariant: the list is empty: this is the organization's first org of this type. */
  isFirst?: boolean;
}

export type TextField =
  'name' | 'myDomain' | 'clientId' | 'clientSecret' | 'excludedObjects' | 'excludedFields';
export type FlagField = 'sandbox' | 'enabled' | 'hideRestricted';

export interface EditorState {
  name: string;
  myDomain: string;
  sandbox: boolean;
  clientId: string;
  /** invariant: blank keeps the stored secret. */
  clientSecret: string;
  enabled: boolean;
  /** invariant: one API name per line, as typed. */
  excludedObjects: string;
  excludedFields: string;
  hideRestricted: boolean;
  checkedIds: ReadonlySet<string>;
  busy: boolean;
  notice: string | null;
  error: string | null;
  confirmingRemove: boolean;
}

export type EditorAction =
  | { type: 'text'; field: TextField; value: string }
  | { type: 'flag'; field: FlagField; value: boolean }
  | { type: 'toggleOption'; optionId: string; on: boolean }
  | { type: 'sent' }
  | { type: 'saved' }
  /** invariant: the draft stays as typed. */
  | { type: 'failed'; error: string }
  | { type: 'armRemove' }
  | { type: 'disarmRemove' };

export function initialChecked(kind: SalesforceKind, scopes: string | undefined): Set<string> {
  if (scopes) {
    const stored = new Set(scopes.split(/\s+/));
    const matching = kind.scopeOptions.filter((option) => optionWithin(option, stored));
    if (matching.length > 0) return new Set(matching.map((option) => option.id));
  }
  return new Set(kind.scopeOptions.filter((option) => option.defaultChecked).map((o) => o.id));
}

export function initEditor({ kind, existing, isFirst = false }: EditorProps): EditorState {
  // why: a CRM usually starts with production; building usually starts in a sandbox.
  const firstIsProduction = isFirst && !isAdminKind(kind);
  return {
    name: existing?.name ?? (firstIsProduction ? 'Production' : ''),
    myDomain: existing?.myDomain ?? '',
    sandbox: existing?.sandbox ?? !firstIsProduction,
    clientId: existing?.clientId ?? '',
    clientSecret: '',
    enabled: existing?.enabled ?? true,
    excludedObjects: (existing?.excludedObjects ?? []).join('\n'),
    excludedFields: (existing?.excludedFields ?? []).join('\n'),
    hideRestricted: existing?.hideRestricted ?? false,
    checkedIds: initialChecked(kind, existing?.scopes),
    busy: false,
    notice: null,
    error: null,
    confirmingRemove: false,
  };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'text':
      return { ...state, [action.field]: action.value };
    case 'flag':
      return { ...state, [action.field]: action.value };
    case 'toggleOption': {
      const checkedIds = new Set(state.checkedIds);
      if (action.on) checkedIds.add(action.optionId);
      else checkedIds.delete(action.optionId);
      return { ...state, checkedIds };
    }
    case 'sent':
      return { ...state, busy: true, notice: null, error: null };
    case 'saved':
      return { ...state, busy: false, clientSecret: '', notice: 'Saved' };
    case 'failed':
      return { ...state, busy: false, error: action.error };
    case 'armRemove':
      return { ...state, confirmingRemove: true };
    case 'disarmRemove':
      return { ...state, confirmingRemove: false };
  }
}

/**
 * invariant: the tools that are off are left out while the tools are not
 * read yet, which keeps the stored ones.
 */
export function saveBody(
  kind: SalesforceKind,
  existing: Pick<SalesforceConnectorRow, 'key'> | null,
  state: EditorState,
  disabledTools: readonly string[] | null = null
): Record<string, unknown> {
  const secret = state.clientSecret.trim();
  return {
    ...(existing ? { key: existing.key } : {}),
    name: state.name.trim(),
    myDomain: state.myDomain.trim(),
    sandbox: state.sandbox,
    clientId: state.clientId.trim(),
    ...(secret ? { clientSecret: secret } : {}),
    enabled: state.enabled,
    scopes: scopesOfOptions(kind.scopeOptions, state.checkedIds).join(' '),
    ...(disabledTools ? { disabledTools } : {}),
    ...(isAdminKind(kind)
      ? {}
      : {
          excludedObjects: state.excludedObjects,
          excludedFields: state.excludedFields,
          hideRestricted: state.hideRestricted,
        }),
  };
}

export function removeUrl(kind: SalesforceKind, key: string): string {
  return `${kind.adminApi}?key=${encodeURIComponent(key)}`;
}

export function secretField(existing: Pick<SalesforceConnectorRow, 'hasClientSecret'> | null): {
  required: boolean;
  placeholder: string;
} {
  const stored = existing?.hasClientSecret ?? false;
  return { required: !stored, placeholder: stored ? 'Stored — leave blank to keep' : '' };
}

export function editorSections(kind: SalesforceKind): { keptAway: boolean } {
  return { keptAway: !isAdminKind(kind) };
}

export function editorTitle(
  kind: SalesforceKind,
  existing: Pick<SalesforceConnectorRow, 'name'> | null
): string {
  return existing ? `${kind.label} · ${existing.name}` : `New ${kind.label} connector`;
}
