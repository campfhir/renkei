/**
 * Admin › Briefings (briefing-admin-form.tsx): whether anyone gets a Home
 * briefing, and for each connector a briefing can read, whether it may and
 * what its digest is told to look for. What the page decides is here —
 * what a connector's box shows (the organization's words, or the built-in
 * ones until someone writes over them), when Save is allowed, that Save
 * sends only what changed, and what a refusal leaves on screen — and
 * tested in briefing-admin.model.test.ts. The server reads the same
 * request again on save (api/admin/briefing).
 */

import { recordOrNull } from '@renkei/guards';

/** The longest "what to look for" a connector may be given (@renkei/settings holds the server's copy). */
export const LOOK_FOR_MAX_CHARS = 2000;

/** One connector as GET /api/admin/briefing sends it (lib/briefing/admin.ts). */
export interface AdminConnector {
  key: string;
  name: string;
  holds: string;
  allowed: boolean;
  lookFor: string | null;
  builtInLookFor: string;
}

export interface AdminModel {
  id: string;
  label: string;
  isDefault: boolean;
}

export interface BriefingAdminView {
  enabled: boolean;
  /** The model briefings are written with; null is the organization's default. */
  modelId: string | null;
  models: AdminModel[];
  connectors: AdminConnector[];
}

/** A connector as the form holds it: the box always has words in it. */
export interface ConnectorDraft {
  allowed: boolean;
  /** What the box says: the built-in words until they are written over. */
  words: string;
}

export interface BriefingAdminState {
  /** The settings as last read from the server: Save sends what differs from them. */
  saved: BriefingAdminView;
  enabled: boolean;
  modelId: string | null;
  drafts: Record<string, ConnectorDraft>;
  status: 'idle' | 'saving' | 'saved' | 'failed';
  problem: string | null;
}

export type BriefingAdminAction =
  | { type: 'enabledSet'; on: boolean }
  /** A model picked; '' is the organization's default. */
  | { type: 'modelPicked'; value: string }
  | { type: 'allowedSet'; key: string; on: boolean }
  | { type: 'wordsTyped'; key: string; words: string }
  /** The built-in words put back in a connector's box. */
  | { type: 'wordsReset'; key: string }
  | { type: 'sent' }
  /** The server's answer: the settings as they now stand. */
  | { type: 'stored'; view: BriefingAdminView }
  | { type: 'failed'; problem: string };

function draftsOf(view: BriefingAdminView): Record<string, ConnectorDraft> {
  return Object.fromEntries(
    view.connectors.map((connector) => [
      connector.key,
      { allowed: connector.allowed, words: connector.lookFor ?? connector.builtInLookFor },
    ])
  );
}

export function initBriefingAdmin(view: BriefingAdminView): BriefingAdminState {
  return {
    saved: view,
    enabled: view.enabled,
    modelId: view.modelId,
    drafts: draftsOf(view),
    status: 'idle',
    problem: null,
  };
}

function edited(
  state: BriefingAdminState,
  key: string,
  change: Partial<ConnectorDraft>
): BriefingAdminState {
  const draft = state.drafts[key];
  if (!draft) return state;
  return {
    ...state,
    drafts: { ...state.drafts, [key]: { ...draft, ...change } },
    status: 'idle',
    problem: null,
  };
}

export function briefingAdminReducer(
  state: BriefingAdminState,
  action: BriefingAdminAction
): BriefingAdminState {
  switch (action.type) {
    case 'enabledSet':
      return { ...state, enabled: action.on, status: 'idle', problem: null };
    case 'modelPicked':
      return { ...state, modelId: action.value || null, status: 'idle', problem: null };
    case 'allowedSet':
      return edited(state, action.key, { allowed: action.on });
    case 'wordsTyped':
      return edited(state, action.key, { words: action.words });
    case 'wordsReset': {
      const connector = state.saved.connectors.find((found) => found.key === action.key);
      return connector ? edited(state, action.key, { words: connector.builtInLookFor }) : state;
    }
    case 'sent':
      return { ...state, status: 'saving', problem: null };
    case 'stored':
      return { ...initBriefingAdmin(action.view), status: 'saved' };
    case 'failed':
      // What was typed stays in the boxes.
      return { ...state, status: 'failed', problem: action.problem };
  }
}

/**
 * The organization's own words in a connector's box, or null while the box
 * says the built-in ones (or nothing): those are not an override.
 */
function ownWords(connector: AdminConnector, draft: ConnectorDraft): string | null {
  const words = draft.words.trim();
  return words === '' || words === connector.builtInLookFor.trim() ? null : words;
}

/** Whether a connector's box holds the organization's own words. */
export function isRewritten(state: BriefingAdminState, key: string): boolean {
  const connector = state.saved.connectors.find((found) => found.key === key);
  const draft = state.drafts[key];
  return connector !== undefined && draft !== undefined && ownWords(connector, draft) !== null;
}

/** The connector whose words run past the limit, by name, or null. */
export function tooLong(state: BriefingAdminState): string | null {
  const over = state.saved.connectors.find(
    (connector) => (state.drafts[connector.key]?.words.trim().length ?? 0) > LOOK_FOR_MAX_CHARS
  );
  return over ? over.name : null;
}

export interface BriefingAdminRequest {
  enabled?: boolean;
  modelId?: string | null;
  connectors?: Record<string, { allowed?: boolean; lookFor?: string | null }>;
}

/** What Save sends to PUT /api/admin/briefing: only what differs from what is stored. */
export function saveRequest(state: BriefingAdminState): BriefingAdminRequest {
  const request: BriefingAdminRequest = {};
  if (state.enabled !== state.saved.enabled) request.enabled = state.enabled;
  if (state.modelId !== state.saved.modelId) request.modelId = state.modelId;
  const connectors: NonNullable<BriefingAdminRequest['connectors']> = {};
  for (const connector of state.saved.connectors) {
    const draft = state.drafts[connector.key];
    if (!draft) continue;
    const change: { allowed?: boolean; lookFor?: string | null } = {};
    if (draft.allowed !== connector.allowed) change.allowed = draft.allowed;
    const words = ownWords(connector, draft);
    if (words !== connector.lookFor) change.lookFor = words;
    if (Object.keys(change).length > 0) connectors[connector.key] = change;
  }
  if (Object.keys(connectors).length > 0) request.connectors = connectors;
  return request;
}

export function isDirty(state: BriefingAdminState): boolean {
  return Object.keys(saveRequest(state)).length > 0;
}

export function canSave(state: BriefingAdminState): boolean {
  return state.status !== 'saving' && isDirty(state) && tooLong(state) === null;
}

/** What the model picker offers: the default by name, then every model there is. */
export function modelChoices(view: BriefingAdminView): { value: string; label: string }[] {
  const standing = view.models.find((model) => model.isDefault);
  return [
    { value: '', label: `Organization default${standing ? ` (${standing.label})` : ''}` },
    ...view.models.map((model) => ({ value: model.id, label: model.label })),
  ];
}

/** The connectors' rows are settled only while briefings are on. */
export function connectorsEnabled(state: BriefingAdminState): boolean {
  return state.enabled;
}

/** The server's answer as the settings, or null when it is not them. */
export function parseView(body: unknown): BriefingAdminView | null {
  const record = recordOrNull(body);
  if (!record || typeof record.enabled !== 'boolean' || !Array.isArray(record.connectors)) {
    return null;
  }
  const connectors = record.connectors.flatMap((entry: unknown): AdminConnector[] => {
    const row = recordOrNull(entry);
    if (
      !row ||
      typeof row.key !== 'string' ||
      typeof row.name !== 'string' ||
      typeof row.holds !== 'string' ||
      typeof row.allowed !== 'boolean' ||
      typeof row.builtInLookFor !== 'string'
    ) {
      return [];
    }
    return [
      {
        key: row.key,
        name: row.name,
        holds: row.holds,
        allowed: row.allowed,
        lookFor: typeof row.lookFor === 'string' ? row.lookFor : null,
        builtInLookFor: row.builtInLookFor,
      },
    ];
  });
  const models = (Array.isArray(record.models) ? record.models : []).flatMap(
    (entry: unknown): AdminModel[] => {
      const row = recordOrNull(entry);
      return row && typeof row.id === 'string' && typeof row.label === 'string'
        ? [{ id: row.id, label: row.label, isDefault: row.isDefault === true }]
        : [];
    }
  );
  return {
    enabled: record.enabled,
    modelId: typeof record.modelId === 'string' ? record.modelId : null,
    models,
    connectors,
  };
}

/** The server's refusal words, or a plain "Could not save." */
export function refusalWords(body: unknown): string {
  const message = recordOrNull(body)?.error;
  return typeof message === 'string' ? message : 'Could not save.';
}
