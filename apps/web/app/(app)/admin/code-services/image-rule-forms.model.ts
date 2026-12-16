export interface RuleRow {
  id: string;
  pattern: string;
  note: string | null;
  registryUsername: string | null;
}

export interface RuleDraft {
  /** invariant: null for a new rule. */
  id: string | null;
  pattern: string;
  note: string;
  registryUsername: string;
  registrySecret: string;
  /**
   * invariant: when editing a rule that carries a credential, it is kept unless
   * a new pair or a clear says otherwise.
   */
  hasCredential: boolean;
  clearCredential: boolean;
}

export interface ImageRulesState {
  rules: RuleRow[];
  draft: RuleDraft | null;
  busy: boolean;
  error: string | null;
  notice: string | null;
}

export const initialImageRules: ImageRulesState = {
  rules: [],
  draft: null,
  busy: false,
  error: null,
  notice: null,
};

export const EMPTY_DRAFT: RuleDraft = {
  id: null,
  pattern: '',
  note: '',
  registryUsername: '',
  registrySecret: '',
  hasCredential: false,
  clearCredential: false,
};

export type ImageRulesAction =
  | { type: 'loaded'; rules: RuleRow[] }
  | { type: 'load-failed'; error: string }
  | { type: 'new' }
  | { type: 'edit'; rule: RuleRow }
  | {
      type: 'draft';
      patch: Partial<Pick<RuleDraft, 'pattern' | 'note' | 'registryUsername' | 'registrySecret'>>;
    }
  | { type: 'clear-credential' }
  | { type: 'keep-credential' }
  | { type: 'cancel' }
  /** invariant: a save, delete or restore went out. */
  | { type: 'sent' }
  | { type: 'saved'; dropped: string | null }
  | { type: 'removed'; ruleId: string }
  | { type: 'restored'; added: number }
  | { type: 'failed'; error: string };

export function draftOf(rule: RuleRow): RuleDraft {
  return {
    id: rule.id,
    pattern: rule.pattern,
    note: rule.note ?? '',
    registryUsername: '',
    registrySecret: '',
    hasCredential: rule.registryUsername !== null,
    clearCredential: false,
  };
}

export function imageRulesReducer(
  state: ImageRulesState,
  action: ImageRulesAction
): ImageRulesState {
  switch (action.type) {
    case 'loaded':
      return { ...state, rules: action.rules };
    case 'load-failed':
      return { ...state, error: action.error };
    case 'new':
      return { ...state, draft: EMPTY_DRAFT };
    case 'edit':
      return { ...state, draft: draftOf(action.rule) };
    case 'draft': {
      if (!state.draft) return state;
      const typesCredential =
        action.patch.registryUsername !== undefined || action.patch.registrySecret !== undefined;
      return {
        ...state,
        draft: {
          ...state.draft,
          ...action.patch,
          // why: typing a new pair is replacing the credential, not removing
          // it.
          ...(typesCredential ? { clearCredential: false } : {}),
        },
      };
    }
    case 'clear-credential':
      return state.draft ? { ...state, draft: { ...state.draft, clearCredential: true } } : state;
    case 'keep-credential':
      return state.draft ? { ...state, draft: { ...state.draft, clearCredential: false } } : state;
    case 'cancel':
      return { ...state, draft: null };
    case 'sent':
      return { ...state, busy: true, error: null, notice: null };
    case 'saved':
      return {
        ...state,
        busy: false,
        draft: null,
        notice: action.dropped
          ? `Saved without ${action.dropped}: a rule allows a repository at any tag.`
          : null,
      };
    case 'removed':
      // why: deleting the rule being edited closes its form.
      return {
        ...state,
        busy: false,
        draft: state.draft?.id === action.ruleId ? null : state.draft,
      };
    case 'restored':
      return {
        ...state,
        busy: false,
        notice:
          action.added === 0
            ? 'The default images are all in the list already.'
            : `Put ${action.added} default ${action.added === 1 ? 'image' : 'images'} back.`,
      };
    case 'failed':
      // why: the draft stays as typed, with the reason beside it.
      return { ...state, busy: false, error: action.error };
  }
}

export function shapeOf(pattern: string): string {
  if (pattern.endsWith('/*')) return 'namespace';
  return pattern.includes('/') ? 'repository' : 'whole registry';
}

/** invariant: a credential is both halves, a username and a secret, or neither. */
export function canSave(state: ImageRulesState): boolean {
  const { draft } = state;
  if (!draft || state.busy || !draft.pattern.trim()) return false;
  return Boolean(draft.registryUsername.trim()) === Boolean(draft.registrySecret);
}

export function credentialNote(draft: RuleDraft): 'carries' | 'removing' | null {
  if (draft.clearCredential) return 'removing';
  return draft.hasCredential ? 'carries' : null;
}

/**
 * invariant: a credential goes only as a typed pair; with none typed the stored
 * one is kept unless removing it was chosen.
 */
export function saveRequest(draft: RuleDraft): {
  url: string;
  method: 'POST' | 'PUT';
  body: Record<string, unknown>;
} {
  const username = draft.registryUsername.trim();
  return {
    url: draft.id ? `/api/admin/code-services/rules/${draft.id}` : `/api/admin/code-services/rules`,
    method: draft.id ? 'PUT' : 'POST',
    body: {
      pattern: draft.pattern.trim(),
      note: draft.note.trim() || null,
      ...(username ? { registryUsername: username, registrySecret: draft.registrySecret } : {}),
      ...(draft.clearCredential ? { clearCredential: true } : {}),
    },
  };
}
