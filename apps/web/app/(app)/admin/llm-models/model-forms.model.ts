/**
 * security: the API key is write-only. The list shows presence, the edit form
 * ships blank and a blank submit keeps the stored key.
 */

import { parseTokenCount } from '@/lib/format-tokens';

export interface ModelRow {
  id: string;
  label: string;
  provider: string;
  model: string;
  baseUrl: string | null;
  settings: {
    maxOutputTokens?: number;
    contextWindow?: number;
    temperature?: number;
    apiVersion?: string;
    reasoningEffort?: string;
    toolSearch?: string;
    apiSurface?: string;
    dataResidency?: string;
    providerRetention?: string;
    baaCovered?: boolean;
    notes?: string;
  } | null;
  enabled: boolean;
  isDefault: boolean;
  hasApiKey: boolean;
}

export interface ModelDraft {
  label: string;
  provider: string;
  model: string;
  baseUrl: string;
  maxOutputTokens: string;
  contextWindow: string;
  temperature: string;
  apiVersion: string;
  reasoningEffort: string;
  /**
   * invariant: Claude only. '' is automatic (on for a model id that takes
   * deferred tools, on Anthropic's API or Azure); 'on' and 'off' say it
   * outright, which a Foundry deployment with its own name needs. See
   * deferToolsOf in @renkei/agent-llm.
   */
  toolSearch: string;
  /**
   * invariant: '' is chat-completions (the default) and 'responses' the
   * Responses API. 'images' is the OpenAI Images API and 'flux' is Black Forest
   * Labs FLUX on Azure AI Foundry: image generation models, not chat ones.
   */
  apiSurface: string;
  /**
   * invariant: the operator's statement on data handling, stored on the row's
   * settings and read by the roster badge and the PHI-connector gate (org
   * setting "Require a BAA-covered model for PHI connectors").
   */
  dataResidency: string;
  /** invariant: '' is unknown (the stored default); else one of PROVIDER_RETENTIONS. */
  providerRetention: string;
  baaCovered: boolean;
  notes: string;
  apiKey: string;
  /** invariant: '' is type or keep a key; a config id reuses that config's stored key. */
  apiKeyFromId: string;
  enabled: boolean;
  isDefault: boolean;
}

export interface AvailableModelRow {
  id: string;
  displayName: string | null;
}

export interface ModelFormsState {
  /**
   * invariant: null until the first load answers, so the empty state does not
   * flash before then.
   */
  models: ModelRow[] | null;
  loadError: string | null;
  /**
   * invariant: the row the form edits, 'new' for a model being added, null with
   * the form closed.
   */
  editingId: string | 'new' | null;
  draft: ModelDraft;
  saving: boolean;
  formError: string | null;
  /*
    invariant: cleared whenever the credentials it was fetched with change (a
    freshly typed key, a sibling config's, or the stored key of the row being
    edited). A list from the old key is not a smaller inconvenience than no
    list, it is wrong with confidence.
  */
  available: AvailableModelRow[] | null;
  listing: boolean;
  listError: string | null;
  /*
    invariant: the test is a real chat completion, so its result goes stale on
    anything that changes what would be sent: the credential fields that
    invalidate the model list, plus the model id and reasoning effort, which the
    list does not depend on.
  */
  testing: boolean;
  testError: string | null;
  testReply: string | null;
  /** invariant: null with its dialog closed. */
  removing: ModelRemoval | null;
}

export interface ModelUsage {
  people: number;
  /** invariant: at most three of them by name; the rest are only counted. */
  names: string[];
  /** invariant: people whose preferred chat model it is. */
  preferences: number;
  /** invariant: people whose preferred code space model it is. */
  codePreferences: number;
  spaces: number;
  chats: number;
  agents: number;
}

export interface ModelRemoval {
  row: ModelRow;
  /** invariant: null until the server says who is on the model. */
  usage: ModelUsage | null;
  /** invariant: '' is none, which reads as the organization default. */
  replacementId: string;
  sending: boolean;
  error: string | null;
}

export type DraftEdit = {
  [K in keyof ModelDraft]: { type: 'edited'; field: K; value: ModelDraft[K] };
}[keyof ModelDraft];

export type ModelFormsAction =
  | { type: 'loaded'; models: ModelRow[] }
  | { type: 'loadFailed'; error: string | null | undefined }
  | { type: 'startCreate' }
  | { type: 'startEdit'; row: ModelRow }
  | { type: 'closeForm' }
  | DraftEdit
  | { type: 'picked'; model: string }
  | { type: 'listSent' }
  | { type: 'listed'; models: AvailableModelRow[] }
  | { type: 'listFailed'; error: string | null | undefined }
  | { type: 'testSent' }
  | { type: 'tested'; reply: string }
  | { type: 'testFailed'; error: string | null | undefined }
  | { type: 'saveSent' }
  | { type: 'saved' }
  /** invariant: refused by the form's own check or by the server; the draft stays as typed. */
  | { type: 'saveFailed'; error: string }
  | { type: 'removeAsked'; row: ModelRow }
  | { type: 'usageLoaded'; usage: ModelUsage }
  | { type: 'replacementPicked'; value: string }
  | { type: 'removeCancelled' }
  | { type: 'removeSent' }
  | { type: 'removed' }
  /**
   * invariant: the usage could not be read, or the removal was refused; the
   * dialog stays and says why.
   */
  | { type: 'removeFailed'; error: string };

export const emptyDraft: ModelDraft = {
  label: '',
  provider: 'anthropic',
  model: '',
  baseUrl: '',
  maxOutputTokens: '',
  contextWindow: '',
  temperature: '',
  apiVersion: '',
  reasoningEffort: '',
  toolSearch: '',
  apiSurface: '',
  dataResidency: '',
  providerRetention: '',
  baaCovered: false,
  notes: '',
  apiKey: '',
  apiKeyFromId: '',
  enabled: true,
  isDefault: false,
};

export const initialModelForms: ModelFormsState = {
  models: null,
  loadError: null,
  editingId: null,
  draft: emptyDraft,
  saving: false,
  formError: null,
  available: null,
  listing: false,
  listError: null,
  testing: false,
  testError: null,
  testReply: null,
  removing: null,
};

/** invariant: suggestions only; any id is accepted. */
export const MODEL_SUGGESTIONS: Record<string, string[]> = {
  anthropic: ['claude-fable-5', 'claude-opus-5', 'claude-sonnet-5', 'claude-haiku-4-5-20251001'],
  openai: ['gpt-5', 'gpt-5-mini', 'gpt-4.1', 'gpt-4o'],
};

/** why: the key opens blank, and a blank key keeps the stored one. */
export function draftOf(row: ModelRow): ModelDraft {
  const settings = row.settings;
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const count = (value: unknown) => (typeof value === 'number' ? String(value) : '');
  return {
    label: row.label,
    provider: row.provider,
    model: row.model,
    baseUrl: row.baseUrl ?? '',
    maxOutputTokens: count(settings?.maxOutputTokens),
    contextWindow: count(settings?.contextWindow),
    temperature: count(settings?.temperature),
    apiVersion: text(settings?.apiVersion),
    reasoningEffort: text(settings?.reasoningEffort),
    toolSearch: text(settings?.toolSearch),
    apiSurface: text(settings?.apiSurface),
    dataResidency: text(settings?.dataResidency),
    providerRetention: text(settings?.providerRetention),
    baaCovered: settings?.baaCovered === true,
    notes: text(settings?.notes),
    apiKey: '',
    apiKeyFromId: '',
    enabled: row.enabled,
    isDefault: row.isDefault,
  };
}

/** invariant: the Images API and FLUX draw pictures; every other surface chats. */
export function isImageSurface(apiSurface: string | undefined): boolean {
  return apiSurface === 'images' || apiSurface === 'flux';
}

/**
 * invariant: a change to one of these makes a fetched model list (and so a
 * test) answer for the wrong connection.
 */
const CREDENTIAL_FIELDS: readonly (keyof ModelDraft)[] = [
  'provider',
  'baseUrl',
  'apiSurface',
  'apiKey',
  'apiKeyFromId',
  'apiVersion',
];

/**
 * invariant: a change to one of these makes only the test result stale: they
 * change what a completion sends.
 */
const TEST_FIELDS: readonly (keyof ModelDraft)[] = ['model', 'reasoningEffort'];

const noChecks = {
  available: null,
  listError: null,
  testError: null,
  testReply: null,
} satisfies Partial<ModelFormsState>;

const noTest = { testError: null, testReply: null } satisfies Partial<ModelFormsState>;

function editDraft(draft: ModelDraft, edit: DraftEdit): ModelDraft {
  const next = { ...draft, [edit.field]: edit.value };
  switch (edit.field) {
    case 'provider':
      // why: the API surface is an OpenAI-dialect setting; switching away drops
      // it.
      return { ...next, apiSurface: edit.value === 'openai' ? draft.apiSurface : '' };
    case 'apiSurface':
      // why: an image model cannot answer chat, so it can never be the default.
      return { ...next, isDefault: isImageSurface(edit.value) ? false : draft.isDefault };
    case 'apiKeyFromId':
      // why: a borrowed key replaces whatever was typed.
      return { ...next, apiKey: '' };
    case 'isDefault':
      return { ...next, isDefault: edit.value && !isImageSurface(draft.apiSurface) };
    default:
      return next;
  }
}

function fallback(error: string | null | undefined, otherwise: string): string {
  return error || otherwise;
}

export function modelFormsReducer(
  state: ModelFormsState,
  action: ModelFormsAction
): ModelFormsState {
  switch (action.type) {
    case 'loaded':
      return { ...state, models: action.models, loadError: null };
    case 'loadFailed':
      return { ...state, loadError: fallback(action.error, 'Could not load models') };
    case 'startCreate':
      return {
        ...state,
        ...noChecks,
        // why: the first model is the organization default: agents cannot run
        // without one.
        draft: { ...emptyDraft, isDefault: (state.models ?? []).length === 0 },
        editingId: 'new',
        formError: null,
      };
    case 'startEdit':
      return {
        ...state,
        ...noChecks,
        draft: draftOf(action.row),
        editingId: action.row.id,
        formError: null,
      };
    case 'closeForm':
      return { ...state, editingId: null, draft: emptyDraft, formError: null };
    case 'edited': {
      const draft = editDraft(state.draft, action);
      if (CREDENTIAL_FIELDS.includes(action.field)) return { ...state, ...noChecks, draft };
      if (TEST_FIELDS.includes(action.field)) return { ...state, ...noTest, draft };
      return { ...state, draft };
    }
    case 'picked':
      if (action.model === state.draft.model) return state;
      return { ...state, ...noTest, draft: { ...state.draft, model: action.model } };
    case 'listSent':
      return { ...state, listing: true, listError: null };
    case 'listed':
      return { ...state, listing: false, available: action.models };
    case 'listFailed':
      return {
        ...state,
        listing: false,
        available: null,
        listError: fallback(action.error, 'Could not list models'),
      };
    case 'testSent':
      return { ...state, ...noTest, testing: true };
    case 'tested':
      return { ...state, testing: false, testReply: action.reply || '(no text in the reply)' };
    case 'testFailed':
      return {
        ...state,
        testing: false,
        testReply: null,
        testError: fallback(action.error, 'Could not reach the provider'),
      };
    case 'saveSent':
      return { ...state, saving: true, formError: null };
    case 'saved':
      return { ...state, saving: false, editingId: null, draft: emptyDraft };
    case 'saveFailed':
      return { ...state, saving: false, formError: action.error };
    case 'removeAsked':
      return {
        ...state,
        removing: { row: action.row, usage: null, replacementId: '', sending: false, error: null },
      };
    case 'usageLoaded':
      return state.removing
        ? { ...state, removing: { ...state.removing, usage: action.usage } }
        : state;
    case 'replacementPicked':
      return state.removing
        ? { ...state, removing: { ...state.removing, replacementId: action.value, error: null } }
        : state;
    case 'removeCancelled':
      // why: a removal on its way cannot be called back.
      return state.removing?.sending ? state : { ...state, removing: null };
    case 'removeSent':
      return state.removing
        ? { ...state, removing: { ...state.removing, sending: true, error: null } }
        : state;
    case 'removed':
      return { ...state, removing: null };
    case 'removeFailed':
      return state.removing
        ? { ...state, removing: { ...state.removing, sending: false, error: action.error } }
        : { ...state, loadError: action.error };
  }
}

export function isLoading(state: ModelFormsState): boolean {
  return state.models === null && !state.loadError;
}

export function showsEmpty(state: ModelFormsState): boolean {
  return (state.models ?? []).length === 0 && state.editingId === null;
}

function editingRow(state: ModelFormsState): ModelRow | undefined {
  return state.editingId !== 'new'
    ? (state.models ?? []).find((row) => row.id === state.editingId)
    : undefined;
}

/**
 * why: the row being edited is a config to borrow from too. Its stored key is
 * what a blank field means on save, so it is what the list should answer for.
 */
export function borrowFromId(state: ModelFormsState): string {
  const row = editingRow(state);
  return state.draft.apiKeyFromId || (row?.hasApiKey ? row.id : '');
}

export function keyedSiblings(state: ModelFormsState): ModelRow[] {
  return (state.models ?? []).filter((row) => row.hasApiKey && row.id !== state.editingId);
}

/** why: listing needs a key to ask with: typed, borrowed, or stored on this row. */
export function canList(state: ModelFormsState): boolean {
  return Boolean(state.draft.apiKey || borrowFromId(state));
}

/**
 * why: the test sends a chat completion, so it needs a key, a model id, and a
 * surface that is not an image one.
 */
export function canTest(state: ModelFormsState): boolean {
  return (
    canList(state) && Boolean(state.draft.model.trim()) && !isImageSurface(state.draft.apiSurface)
  );
}

export interface FormView {
  /** invariant: only the OpenAI dialect has an API surface to pick. */
  showsApiSurface: boolean;
  /** invariant: null on a chat surface. */
  imageSurface: 'images' | 'flux' | null;
  /** invariant: an OpenAI chat surface only. */
  showsResponsesHint: boolean;
  /** invariant: Claude's output_config.effort, or the GPT reasoning models'. */
  reasoningHint: 'anthropic' | 'openai';
  reasoningSuggestions: string[];
  /** invariant: a Claude model row only. */
  showsToolSearch: boolean;
  /** invariant: the provider's live answer once fetched, else the usual ids. */
  modelSuggestions: string[];
  /**
   * invariant: the key field shows unless a stored key is being reused; a new
   * model must have one.
   */
  showsKeyInput: boolean;
  keyRequired: boolean;
  /**
   * invariant: true only when "List available models" or "Test connection" is
   * off for a missing input.
   */
  listMissing: boolean;
  testMissing: boolean;
  defaultBox: { checked: boolean; disabled: boolean };
}

export function formView(state: ModelFormsState): FormView {
  const { draft } = state;
  const image = isImageSurface(draft.apiSurface);
  const openai = draft.provider === 'openai';
  const anthropic = draft.provider === 'anthropic';
  return {
    showsApiSurface: openai,
    imageSurface: openai && image ? (draft.apiSurface === 'flux' ? 'flux' : 'images') : null,
    showsResponsesHint: openai && !image,
    reasoningHint: anthropic ? 'anthropic' : 'openai',
    showsToolSearch: anthropic,
    // vendor: Claude takes output_config.effort, which has no "none" or
    // "minimal".
    reasoningSuggestions: [
      ...(anthropic ? [] : ['none', 'minimal']),
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ],
    modelSuggestions: state.available
      ? state.available.map((entry) => entry.id)
      : (MODEL_SUGGESTIONS[draft.provider] ?? []),
    showsKeyInput: draft.apiKeyFromId === '',
    keyRequired: state.editingId === 'new' && draft.apiKeyFromId === '',
    listMissing: !canList(state),
    testMissing: !canTest(state) && !image,
    defaultBox: { checked: draft.isDefault && !image, disabled: image },
  };
}

function connection(state: ModelFormsState) {
  const { draft } = state;
  return {
    provider: draft.provider,
    baseUrl: draft.baseUrl || null,
    ...(draft.apiVersion.trim() ? { apiVersion: draft.apiVersion.trim() } : {}),
  };
}

function keySource(state: ModelFormsState): { apiKey: string } | { modelConfigId: string } {
  // security: a typed key wins, being what a save would store. Otherwise the
  // server lends the borrowed config's stored key without it ever reaching the
  // page.
  return state.draft.apiKey
    ? { apiKey: state.draft.apiKey }
    : { modelConfigId: borrowFromId(state) };
}

export function listRequest(state: ModelFormsState): Record<string, unknown> {
  return { ...connection(state), ...keySource(state) };
}

export function testRequest(state: ModelFormsState): Record<string, unknown> {
  const { draft } = state;
  return {
    ...connection(state),
    model: draft.model,
    ...(draft.reasoningEffort ? { reasoningEffort: draft.reasoningEffort } : {}),
    ...(draft.apiSurface ? { apiSurface: draft.apiSurface } : {}),
    ...keySource(state),
  };
}

export type SaveRequest =
  | { ok: false; error: string }
  | { ok: true; method: 'POST' | 'PUT'; path: string; body: Record<string, unknown> };

export function saveRequest(state: ModelFormsState): SaveRequest {
  const { draft, editingId } = state;
  const contextWindow = draft.contextWindow.trim() ? parseTokenCount(draft.contextWindow) : null;
  if (draft.contextWindow.trim() && contextWindow === null) {
    return { ok: false, error: 'Context window must be a token count, such as 200k or 1m.' };
  }
  const maxOutputTokens = draft.maxOutputTokens.trim()
    ? parseTokenCount(draft.maxOutputTokens)
    : null;
  if (draft.maxOutputTokens.trim() && maxOutputTokens === null) {
    return { ok: false, error: 'Max output tokens must be a token count, such as 4k or 8000.' };
  }
  const body = {
    label: draft.label,
    provider: draft.provider,
    model: draft.model,
    baseUrl: draft.baseUrl || null,
    ...(maxOutputTokens !== null ? { maxOutputTokens } : {}),
    ...(contextWindow !== null ? { contextWindow } : {}),
    ...(draft.temperature ? { temperature: Number(draft.temperature) } : {}),
    ...(draft.apiVersion.trim() ? { apiVersion: draft.apiVersion.trim() } : {}),
    ...(draft.reasoningEffort ? { reasoningEffort: draft.reasoningEffort } : {}),
    // why: left out for the OpenAI dialect, so a row switched over does not
    // carry it.
    ...(draft.provider === 'anthropic' && (draft.toolSearch === 'on' || draft.toolSearch === 'off')
      ? { toolSearch: draft.toolSearch }
      : {}),
    ...(draft.apiSurface ? { apiSurface: draft.apiSurface } : {}),
    ...(draft.dataResidency.trim() ? { dataResidency: draft.dataResidency.trim() } : {}),
    ...(draft.providerRetention ? { providerRetention: draft.providerRetention } : {}),
    baaCovered: draft.baaCovered,
    ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
    ...(draft.apiKey ? { apiKey: draft.apiKey } : {}),
    ...(draft.apiKeyFromId && !draft.apiKey ? { apiKeyFromId: draft.apiKeyFromId } : {}),
    enabled: draft.enabled,
    // invariant: an image model is never the default, whatever the draft held.
    isDefault: draft.isDefault && !isImageSurface(draft.apiSurface),
  };
  return editingId === 'new' || editingId === null
    ? { ok: true, method: 'POST', path: '/api/admin/llm-models', body }
    : { ok: true, method: 'PUT', path: `/api/admin/llm-models/${editingId}`, body };
}

/**
 * invariant: mirrors dataHandlingWarning in @renkei/agent-llm, which the
 * server-side gate reads. The wording here is what an operator sees on the row.
 */
export function dataHandlingWarningOf(row: ModelRow): string | null {
  if (row.settings?.baaCovered !== true) return 'Not BAA-covered';
  const retention = row.settings?.providerRetention;
  if (!retention || retention === 'unknown') return 'Retention unknown';
  return null;
}

export interface RowView {
  isDefault: boolean;
  imageGeneration: boolean;
  disabled: boolean;
  /** invariant: null when a BAA and a retention term are recorded. */
  warning: string | null;
  keyStored: boolean;
}

export function rowView(row: ModelRow): RowView {
  return {
    isDefault: row.isDefault,
    imageGeneration: isImageSurface(row.settings?.apiSurface),
    disabled: !row.enabled,
    warning: dataHandlingWarningOf(row),
    keyStored: row.hasApiKey,
  };
}

const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

const listOf = (parts: string[]) =>
  parts.length <= 1
    ? parts.join('')
    : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;

export interface RemovalView {
  title: string;
  /** invariant: null while the server is still counting. */
  summary: string | null;

  inUse: boolean;
  /** invariant: the organization default first, then every model that can answer a chat. */
  options: { value: string; label: string }[];
  confirmLabel: string;
  canConfirm: boolean;
}

export function removalView(state: ModelFormsState): RemovalView | null {
  const removing = state.removing;
  if (!removing) return null;
  const { row, usage } = removing;
  const others = (state.models ?? []).filter(
    (model) => model.id !== row.id && model.enabled && !isImageSurface(model.settings?.apiSurface)
  );
  const orgDefault = others.find((model) => model.isDefault);
  const inUse = (usage?.people ?? 0) > 0;
  const what = usage
    ? [
        usage.preferences > 0 ? counted(usage.preferences, 'preferred chat model') : null,
        usage.codePreferences > 0
          ? counted(usage.codePreferences, 'preferred code space model')
          : null,
        usage.spaces > 0 ? counted(usage.spaces, 'space') : null,
        usage.chats > 0 ? counted(usage.chats, 'chat') : null,
        usage.agents > 0 ? counted(usage.agents, 'bot') : null,
      ].filter((part) => part !== null)
    : [];
  const people = usage ? counted(usage.people, 'person').replace('persons', 'people') : '';

  const named = (usage?.names ?? []).slice(0, 3);
  const unnamed = (usage?.people ?? 0) - named.length;
  const who =
    named.length === 0
      ? people
      : listOf([...named, ...(unnamed > 0 ? [`${unnamed} other${unnamed === 1 ? '' : 's'}`] : [])]);
  return {
    title: `Remove “${row.label}”`,
    summary: !usage
      ? null
      : inUse
        ? `${who} ${usage.people === 1 ? 'is' : 'are'} on this model: ${listOf(what)}.`
        : 'Nobody is on this model.',
    inUse,
    options: [
      {
        value: '',
        label: orgDefault
          ? `Organization default (${orgDefault.label})`
          : 'No replacement — the organization default, once there is one',
      },
      ...others.map((model) => ({ value: model.id, label: `${model.label} · ${model.model}` })),
    ],
    confirmLabel: removing.sending ? 'Removing…' : inUse ? `Remove and notify ${people}` : 'Remove',
    canConfirm: usage !== null && !removing.sending,
  };
}

export function removeRequest(removing: ModelRemoval): { method: 'DELETE'; path: string } {
  const replacement = removing.replacementId
    ? `?replaceWith=${encodeURIComponent(removing.replacementId)}`
    : '';
  return { method: 'DELETE', path: `/api/admin/llm-models/${removing.row.id}${replacement}` };
}
