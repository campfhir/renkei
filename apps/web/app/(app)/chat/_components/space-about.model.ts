/**
 * invariant: the instructions and the description each have a Save of their
 * own that sends that part alone; the header's rename saves the name alone.
 * Refine asks for a rewrite the moment its dialog opens, and Accept takes it
 * into the field, still unsaved until Save.
 */

import type { ModelOption } from '@/lib/chat/views';

export interface AboutFields {
  name: string;
  description: string;
  instructions: string;
}

export interface RefineProposal {
  instructions: string;
}

export interface RefineState {
  open: boolean;
  /** invariant: true while an ask waits for the roster, since the dialog asks the moment it opens. */
  queued: boolean;
  /** example: "shorter", "add a section on tone" */
  guidance: string;
  /** invariant: null before the chat roster has loaded. */
  models: ModelOption[] | null;
  modelId: string | null;
  asking: boolean;
  proposal: RefineProposal | null;
  error: string | null;
}

/** invariant: each part sits on its own tab and is saved on its own. */
export type AboutPart = 'description' | 'instructions';

export interface AboutState {
  /** invariant: what the server holds, as the field shows it ('' for none). */
  saved: AboutFields;
  fields: AboutFields;
  saving: boolean;
  saveError: string | null;
  /** invariant: why the header's rename was refused; shown under the header until the next try. */
  renameError: string | null;
  /** invariant: when the last save landed, by the component's clock; null before one. */
  savedAt: number | null;
  /** invariant: which part the last Save kept; null before one, and after a rename. */
  savedPart: AboutPart | null;
  /** invariant: the text last taken from a proposal, while it is still what the field says. */
  accepted: string | null;
  refine: RefineState;
}

export interface AboutSpace {
  name: string;
  description: string | null;
  instructions: string | null;
}

const closedRefine: RefineState = {
  open: false,
  queued: false,
  guidance: '',
  models: null,
  modelId: null,
  asking: false,
  proposal: null,
  error: null,
};

export function initialAbout(input: {
  space: AboutSpace;
  /** invariant: what the instructions field starts as when the space has none (a code space's brief). */
  defaultInstructions: string | null;
}): AboutState {
  const { space } = input;
  const saved = {
    name: space.name,
    description: space.description ?? '',
    instructions: space.instructions ?? '',
  };
  return {
    saved,
    fields: { ...saved, instructions: space.instructions ?? input.defaultInstructions ?? '' },
    saving: false,
    saveError: null,
    renameError: null,
    savedAt: null,
    savedPart: null,
    accepted: null,
    refine: closedRefine,
  };
}

export type AboutAction =
  | { type: 'fieldTyped'; field: keyof AboutFields; value: string }
  | { type: 'saveStarted' }
  | { type: 'saveFailed'; error: string }
  | { type: 'saved'; part: AboutPart; at: number }
  /** invariant: the header's own rename saves the name alone. */
  | { type: 'renameSaved'; name: string; at: number }
  | { type: 'renameFailed'; error: string }
  | { type: 'renameCancelled' }
  | { type: 'refineOpened' }
  | { type: 'refineClosed' }
  | { type: 'modelsLoaded'; models: ModelOption[] }
  | { type: 'modelPicked'; modelId: string }
  | { type: 'guidanceTyped'; text: string }
  | { type: 'refineStarted' }
  | { type: 'refineFailed'; error: string }
  | { type: 'refineAnswered'; proposal: RefineProposal }
  /** invariant: the proposal goes into the field only; Save still has to keep it. */
  | { type: 'proposalAccepted' };

const trimmed = (fields: AboutFields): AboutFields => ({
  name: fields.name.trim(),
  description: fields.description.trim(),
  instructions: fields.instructions.trim(),
});

export function aboutReducer(state: AboutState, action: AboutAction): AboutState {
  switch (action.type) {
    case 'fieldTyped':
      return { ...state, fields: { ...state.fields, [action.field]: action.value } };
    case 'saveStarted':
      return { ...state, saving: true, saveError: null };
    case 'saveFailed':
      return { ...state, saving: false, saveError: action.error };
    case 'saved': {
      // invariant: `stored` is the part trimmed, as the route trims it. The
      // other part keeps whatever is typed in it, saved or not.
      const stored = trimmed(state.fields)[action.part];
      return {
        ...state,
        saved: { ...state.saved, [action.part]: stored },
        fields: { ...state.fields, [action.part]: stored },
        saving: false,
        savedAt: action.at,
        savedPart: action.part,
        accepted: action.part === 'instructions' ? null : state.accepted,
      };
    }
    case 'renameSaved':
      return {
        ...state,
        saved: { ...state.saved, name: action.name },
        fields: { ...state.fields, name: action.name },
        saving: false,
        savedAt: action.at,
        savedPart: null,
        renameError: null,
      };
    case 'renameFailed':
      return {
        ...state,
        fields: { ...state.fields, name: state.saved.name },
        saving: false,
        renameError: action.error,
      };
    case 'renameCancelled':
      return { ...state, fields: { ...state.fields, name: state.saved.name }, renameError: null };
    case 'refineOpened':
      if (state.refine.open || !canRefine(state)) return state;
      return {
        ...state,
        refine: {
          ...closedRefine,
          models: state.refine.models,
          modelId: state.refine.modelId,
          open: true,
          queued: true,
        },
      };
    case 'refineClosed':
      // why: closing keeps the roster and the chosen model for the next time.
      return {
        ...state,
        refine: { ...closedRefine, models: state.refine.models, modelId: state.refine.modelId },
      };
    case 'modelsLoaded': {
      const keep = action.models.some((model) => model.id === state.refine.modelId);
      const fallback =
        action.models.find((model) => model.isDefault)?.id ?? action.models[0]?.id ?? null;
      return {
        ...state,
        refine: {
          ...state.refine,
          models: action.models,
          modelId: keep ? state.refine.modelId : fallback,
        },
      };
    }
    case 'modelPicked':
      return { ...state, refine: { ...state.refine, modelId: action.modelId } };
    case 'guidanceTyped':
      return { ...state, refine: { ...state.refine, guidance: action.text } };
    case 'refineStarted':
      if (!canRefine(state)) return state;
      return {
        ...state,
        refine: { ...state.refine, asking: true, queued: false, error: null, proposal: null },
      };
    case 'refineFailed':
      // why: an answer to an ask the person has walked away from (Cancel) is dropped.
      if (!state.refine.asking) return state;
      return { ...state, refine: { ...state.refine, asking: false, error: action.error } };
    case 'refineAnswered':
      if (!state.refine.asking) return state;
      return { ...state, refine: { ...state.refine, asking: false, proposal: action.proposal } };
    case 'proposalAccepted': {
      const proposal = state.refine.proposal;
      if (!proposal || !canAccept(state)) return state;
      return {
        ...state,
        fields: { ...state.fields, instructions: proposal.instructions },
        accepted: proposal.instructions,
        refine: { ...closedRefine, models: state.refine.models, modelId: state.refine.modelId },
      };
    }
  }
}

export function isDirty(state: AboutState, part: AboutPart): boolean {
  return state.fields[part] !== state.saved[part];
}

export function canSave(state: AboutState, part: AboutPart): boolean {
  return isDirty(state, part) && !state.saving;
}

/** invariant: a part's Save sends that part alone, trimmed, an empty one as none. */
export function saveBody(
  state: AboutState,
  part: AboutPart
): { description: string | null } | { instructions: string | null } {
  const value = trimmed(state.fields)[part] || null;
  return part === 'description' ? { description: value } : { instructions: value };
}

/** invariant: "Saved." shows under a part when its Save was the last to land and nothing has been typed since. */
export function showsSaved(state: AboutState, part: AboutPart): boolean {
  return state.savedPart === part && !isDirty(state, part);
}

export function canRefine(state: AboutState): boolean {
  return state.fields.instructions.trim() !== '' && !state.refine.asking;
}

export function refineBody(state: AboutState): {
  instructions: string;
  guidance?: string;
  llmModelId?: string;
} {
  const guidance = state.refine.guidance.trim();
  return {
    instructions: state.fields.instructions.trim(),
    ...(guidance ? { guidance } : {}),
    ...(state.refine.modelId ? { llmModelId: state.refine.modelId } : {}),
  };
}

/** invariant: the field cannot be typed in while a rewrite of it is on its way. */
export function instructionsLocked(state: AboutState): boolean {
  return state.refine.asking;
}

export function proposalUnchanged(state: AboutState): boolean {
  const proposal = state.refine.proposal;
  return proposal !== null && proposal.instructions.trim() === state.fields.instructions.trim();
}

export function refinedUnsaved(state: AboutState): boolean {
  return (
    state.accepted !== null &&
    state.fields.instructions === state.accepted &&
    state.fields.instructions !== state.saved.instructions
  );
}

export function shouldAskNow(state: AboutState): boolean {
  return (
    state.refine.open && state.refine.queued && state.refine.models !== null && canRefine(state)
  );
}

export function askLabel(state: AboutState): 'Refine' | 'Refining…' | 'Try again' {
  if (state.refine.asking || state.refine.queued) return 'Refining…';
  return state.refine.proposal || state.refine.error ? 'Try again' : 'Refine';
}

/** invariant: Accept takes only a finished rewrite that differs from the draft. */
export function canAccept(state: AboutState): boolean {
  return state.refine.proposal !== null && !state.refine.asking && !proposalUnchanged(state);
}
