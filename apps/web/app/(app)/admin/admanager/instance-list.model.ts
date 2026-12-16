import { parseBaseUrl } from '@renkei/connector-admanager/pure';

export interface InstanceDraft {
  name: string;
  environment: string;
  baseUrl: string;
  tlsVerify: boolean;
  /** invariant: empty keeps what is stored on edit and stores nothing on create. */
  caPem: string;
  clearCa: boolean;
  hasCustomCa: boolean;
  allowInsecureHttp: boolean;
  /**
   * invariant: the ADManager Plus template the reset-password tool applies;
   * empty means none.
   */
  resetPasswordTemplateName: string;
  enabled: boolean;
}

/** why: a new instance is labelled production, the safe default. */
export function emptyDraft(): InstanceDraft {
  return {
    name: '',
    environment: 'prod',
    baseUrl: '',
    tlsVerify: true,
    caPem: '',
    clearCa: false,
    hasCustomCa: false,
    allowInsecureHttp: false,
    resetPasswordTemplateName: '',
    enabled: true,
  };
}

export function draftPayload(draft: InstanceDraft): Record<string, unknown> {
  return {
    name: draft.name,
    environment: draft.environment,
    baseUrl: draft.baseUrl,
    tlsVerify: draft.tlsVerify,
    // invariant: absent keeps the stored CA; null clears it; text replaces
    // it.
    ...(draft.clearCa ? { caPem: null } : draft.caPem.trim() ? { caPem: draft.caPem } : {}),
    allowInsecureHttp: draft.allowInsecureHttp,
    // why: blank is sent as null so an edit can clear a stored template.
    resetPasswordTemplateName: draft.resetPasswordTemplateName.trim() || null,
    enabled: draft.enabled,
  };
}

/**
 * invariant: pasting a CA un-ticks "remove the stored CA", and ticking it
 * empties the pasted one: the two never both apply.
 */
export function editDraft(draft: InstanceDraft, patch: Partial<InstanceDraft>): InstanceDraft {
  const next = { ...draft, ...patch };
  if ('caPem' in patch) next.clearCa = false;
  if ('clearCa' in patch) next.caPem = '';
  return next;
}

export function caPlaceholder(draft: InstanceDraft): string {
  return draft.hasCustomCa && !draft.clearCa
    ? 'A CA certificate is stored — paste a new one to replace it'
    : '-----BEGIN CERTIFICATE-----';
}

/** invariant: the preview is the normalization the server will apply to the URL. */
export function urlPreview(draft: InstanceDraft): { text: string; error: boolean } {
  if (!draft.baseUrl.trim())
    return { text: 'The REST API is reached at <server URL>/api/v1 and /api/v2.', error: false };
  const parsed = parseBaseUrl(draft.baseUrl, draft.allowInsecureHttp);
  if (!parsed) {
    return {
      text: draft.allowInsecureHttp
        ? 'Not a usable URL (no credentials, query or fragment).'
        : 'Must be an https URL — or allow insecure HTTP below for a plaintext lab server.',
      error: true,
    };
  }
  return { text: `REST API at ${parsed}/api/v1 and ${parsed}/api/v2`, error: false };
}

export interface ProbeResponse {
  ok: boolean;
  status?: number;
  error?: string;
}

export function probeBody(draft: InstanceDraft): Record<string, unknown> {
  return {
    baseUrl: draft.baseUrl,
    tlsVerify: draft.tlsVerify,
    caPem: draft.caPem || undefined,
    allowInsecureHttp: draft.allowInsecureHttp,
  };
}

/** vendor: a 401 is the healthy answer: a REST API wants a token. */
export function probeText(probe: ProbeResponse): string {
  if (!probe.ok) return probe.error ?? 'The server could not be reached.';
  if (probe.status === 401)
    return 'Reachable — an ADManager Plus REST API is listening (it asked for a token, as expected).';
  return `Reachable — the server answered ${probe.status}.`;
}

export interface InstanceRow {
  id: string;
  name: string;
  environment: string;
  baseUrl: string;
  tlsVerify: boolean;
  enabled: boolean;
}

export interface InstanceListState {
  instances: InstanceRow[];
  /** invariant: null while the new-instance form is closed. */
  draft: InstanceDraft | null;
  busy: boolean;
  error: string | null;
  probe: string | null;
}

export const initialInstanceList: InstanceListState = {
  instances: [],
  draft: null,
  busy: false,
  error: null,
  probe: null,
};

export type InstanceListAction =
  | { type: 'loaded'; instances: InstanceRow[] }
  | { type: 'load-failed'; error: string }
  | { type: 'new' }
  | { type: 'edit'; patch: Partial<InstanceDraft> }
  | { type: 'cancel' }
  | { type: 'testing' }
  | { type: 'tested'; probe: ProbeResponse }
  | { type: 'test-failed'; error: string }
  | { type: 'creating' }
  | { type: 'created' }
  | { type: 'create-failed'; error: string };

export function instanceListReducer(
  state: InstanceListState,
  action: InstanceListAction
): InstanceListState {
  switch (action.type) {
    case 'loaded':
      return { ...state, instances: action.instances };
    case 'load-failed':
      return { ...state, error: action.error };
    case 'new':
      return { ...state, draft: emptyDraft() };
    case 'edit':
      return state.draft ? { ...state, draft: editDraft(state.draft, action.patch) } : state;
    case 'cancel':
      return { ...state, draft: null, probe: null };
    case 'testing':
      return { ...state, busy: true, probe: null, error: null };
    case 'tested':
      return { ...state, busy: false, probe: probeText(action.probe) };
    case 'test-failed':
      return { ...state, busy: false, error: action.error };
    case 'creating':
      return { ...state, busy: true, error: null };
    case 'created':
      // why: the row is not added here; the list's next load shows it.
      return { ...state, busy: false, draft: null, probe: null };
    case 'create-failed':
      return { ...state, busy: false, error: action.error };
  }
}

export function showsEmpty(state: InstanceListState): boolean {
  return state.instances.length === 0 && !state.draft;
}

export function canCreate(state: InstanceListState): boolean {
  return Boolean(
    state.draft && !state.busy && state.draft.name.trim() && state.draft.baseUrl.trim()
  );
}

export function canTest(state: InstanceListState): boolean {
  return Boolean(state.draft && !state.busy && state.draft.baseUrl.trim());
}
