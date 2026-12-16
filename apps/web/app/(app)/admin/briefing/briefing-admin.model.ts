/** invariant: the server reads the same request again on save (api/admin/briefing). */

import { recordOrNull } from '@renkei/guards';

/** invariant: @renkei/settings holds the server's copy of this limit. */
export const LOOK_FOR_MAX_CHARS = 2000;

/** invariant: one connector as GET /api/admin/briefing sends it (lib/briefing/admin.ts). */
export interface AdminConnector {
  key: string;
  name: string;
  holds: string;
  allowed: boolean;
  lookFor: string | null;
  builtInLookFor: string;
}

export interface BriefingAdminView {
  enabled: boolean;
  connectors: AdminConnector[];
}

/** invariant: the box always has words in it. */
export interface ConnectorDraft {
  allowed: boolean;
  /** invariant: the built-in words until they are written over. */
  words: string;
}

export interface BriefingAdminState {
  /**
   * invariant: the settings as last read from the server; Save sends what
   * differs from them.
   */
  saved: BriefingAdminView;
  enabled: boolean;
  drafts: Record<string, ConnectorDraft>;
  status: 'idle' | 'saving' | 'saved' | 'failed';
  problem: string | null;
}

export type BriefingAdminAction =
  | { type: 'enabledSet'; on: boolean }
  | { type: 'allowedSet'; key: string; on: boolean }
  | { type: 'wordsTyped'; key: string; words: string }
  | { type: 'wordsReset'; key: string }
  | { type: 'sent' }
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
      return { ...state, status: 'failed', problem: action.problem };
  }
}

/**
 * invariant: null while the box says the built-in words (or nothing): those
 * are not an override.
 */
function ownWords(connector: AdminConnector, draft: ConnectorDraft): string | null {
  const words = draft.words.trim();
  return words === '' || words === connector.builtInLookFor.trim() ? null : words;
}

export function isRewritten(state: BriefingAdminState, key: string): boolean {
  const connector = state.saved.connectors.find((found) => found.key === key);
  const draft = state.drafts[key];
  return connector !== undefined && draft !== undefined && ownWords(connector, draft) !== null;
}

export function tooLong(state: BriefingAdminState): string | null {
  const over = state.saved.connectors.find(
    (connector) => (state.drafts[connector.key]?.words.trim().length ?? 0) > LOOK_FOR_MAX_CHARS
  );
  return over ? over.name : null;
}

export interface BriefingAdminRequest {
  enabled?: boolean;
  connectors?: Record<string, { allowed?: boolean; lookFor?: string | null }>;
}

export function saveRequest(state: BriefingAdminState): BriefingAdminRequest {
  const request: BriefingAdminRequest = {};
  if (state.enabled !== state.saved.enabled) request.enabled = state.enabled;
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

export function connectorsEnabled(state: BriefingAdminState): boolean {
  return state.enabled;
}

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
  return { enabled: record.enabled, connectors };
}

export function refusalWords(body: unknown): string {
  const message = recordOrNull(body)?.error;
  return typeof message === 'string' ? message : 'Could not save.';
}
