/**
 * invariant: "Organization default" is no preference (null): a new chat
 * then starts on the org's default model, which the page lists first.
 */

import {
  imageModelFormReducer,
  initImageModelForm,
  type ImageModelFormAction,
  type ImageModelFormState,
  type ImageModelOption,
} from './image-model-form.model';

export { canSave, pickerOptions, pickerValue, saveLabel } from './image-model-form.model';

export type ChatModelOption = ImageModelOption;
export type ChatModelFormState = ImageModelFormState;
export type ChatModelFormAction = ImageModelFormAction;

export const initChatModelForm = initImageModelForm;
export const chatModelFormReducer = imageModelFormReducer;

export function requestBody(state: ChatModelFormState): { chatModel: { modelId: string | null } } {
  return { chatModel: { modelId: state.modelId } };
}

export function pickerHint(models: readonly ChatModelOption[]): string {
  return models.length > 1
    ? 'New chats start on this model, unless their space names its own; you can still switch in any chat. If an administrator removes it, you are told what replaced it.'
    : 'Your organization has one chat model, so every chat starts on it.';
}
