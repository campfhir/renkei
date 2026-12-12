/**
 * A space's own model (space-model.tsx): the model new chats in the
 * space start on, for a chat space and a code space alike. "No
 * model of its own" (null) leaves each new chat to its owner's preferred
 * model, else the organization's default. A pick is saved as it is made;
 * a refused save puts the picker back and says why.
 */

export interface SpaceModelOption {
  id: string;
  label: string;
  model: string;
}

export interface SpaceModelState {
  /** The org's chat models; null until they load. */
  models: readonly SpaceModelOption[] | null;
  /** What the picker shows: the pick on its way, else what is stored. */
  modelId: string | null;
  /** What the server last stored. */
  saved: string | null;
  saving: boolean;
  error: string | null;
}

export function initSpaceModel(space: { llmModelId: string | null }): SpaceModelState {
  return {
    models: null,
    modelId: space.llmModelId,
    saved: space.llmModelId,
    saving: false,
    error: null,
  };
}

export type SpaceModelAction =
  | { type: 'modelsLoaded'; models: readonly SpaceModelOption[] }
  /** The picker's value: '' is no model of its own. */
  | { type: 'picked'; value: string }
  | { type: 'saved' }
  | { type: 'saveFailed'; error: string | null | undefined };

export function spaceModelReducer(
  state: SpaceModelState,
  action: SpaceModelAction
): SpaceModelState {
  switch (action.type) {
    case 'modelsLoaded':
      return { ...state, models: action.models };
    case 'picked':
      return { ...state, modelId: action.value || null, saving: true, error: null };
    case 'saved':
      return { ...state, saved: state.modelId, saving: false };
    case 'saveFailed':
      return {
        ...state,
        modelId: state.saved,
        saving: false,
        error: action.error || 'Could not save the model',
      };
  }
}

/** The section shows once the models are known and there is one to pick. */
export function showsPicker(state: SpaceModelState): boolean {
  return (state.models?.length ?? 0) > 0;
}

/** The picker's value: '' for no model of its own, or for one no longer on offer. */
export function pickerValue(state: SpaceModelState): string {
  const id = state.modelId;
  return id && (state.models ?? []).some((model) => model.id === id) ? id : '';
}

export const NO_MODEL_LABEL = 'Each person’s preferred model, else the organization default';

export function pickerOptions(state: SpaceModelState): { value: string; label: string }[] {
  return [
    { value: '', label: NO_MODEL_LABEL },
    ...(state.models ?? []).map((model) => ({
      value: model.id,
      label: `${model.label} · ${model.model}`,
    })),
  ];
}

/** What a pick PATCHes to the space. */
export function requestBody(value: string): { llmModelId: string | null } {
  return { llmModelId: value || null };
}
