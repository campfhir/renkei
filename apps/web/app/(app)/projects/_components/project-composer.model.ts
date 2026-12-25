/**
 * The chat box on the Projects page and on a project's Chat tab: the
 * chat's own composer, with its model, tools and dictation, as on Home.
 * A send makes a chat and its first turn, then the person is taken to
 * it. On a project the chat is about that project; on the Projects page
 * it is an ordinary chat that is handed the list of the person's
 * projects.
 */

export interface ComposerState {
  /** The model picked here; null for the one a new chat starts on. */
  modelId: string | null;
  thinking: boolean;
  /** The connectors picked for the chat; null for the person's defaults. */
  connectors: string[] | null;
  sending: boolean;
  error: string | null;
}

export type ComposerAction =
  | { type: 'modelPicked'; modelId: string }
  | { type: 'thinkingSet'; on: boolean }
  | { type: 'toolsPicked'; connectors: string[] | null }
  | { type: 'sendStarted' }
  | { type: 'sendFailed'; error: string }
  | { type: 'typed' };

export const initComposer = (): ComposerState => ({
  modelId: null,
  thinking: false,
  connectors: null,
  sending: false,
  error: null,
});

export function composerReducer(state: ComposerState, action: ComposerAction): ComposerState {
  switch (action.type) {
    case 'modelPicked':
      return { ...state, modelId: action.modelId };
    case 'thinkingSet':
      return { ...state, thinking: action.on };
    case 'toolsPicked':
      return { ...state, connectors: action.connectors };
    case 'sendStarted':
      return { ...state, sending: true, error: null };
    case 'sendFailed':
      // What was typed stays in the box, to send again.
      return { ...state, sending: false, error: action.error };
    case 'typed':
      return state.error ? { ...state, error: null } : state;
  }
}

/** The model the chat would run on: the one picked, else the one a new chat starts on. */
export const modelInUse = (
  state: Pick<ComposerState, 'modelId'>,
  models: readonly { id: string; isDefault: boolean }[],
  preferred: string | null
): string | null =>
  state.modelId ??
  preferred ??
  models.find((model) => model.isDefault)?.id ??
  models[0]?.id ??
  null;

/** The chat a send makes: about the project when there is one, with what was picked. */
export function chatRequest(
  state: ComposerState,
  projectId: string | null
): {
  projectId?: string;
  toolConfig?: { connectors: string[] };
  llmModelId?: string;
  thinkingEnabled?: true;
} {
  return {
    ...(projectId ? { projectId } : {}),
    ...(state.connectors ? { toolConfig: { connectors: state.connectors } } : {}),
    ...(state.modelId ? { llmModelId: state.modelId } : {}),
    ...(state.thinking ? { thinkingEnabled: true } : {}),
  };
}

/**
 * What was picked, for a chat that is already there: a file attached
 * before Send made it, and the picks may have changed since.
 */
export function chatUpdate(state: ComposerState): {
  toolConfig: { connectors: string[] } | null;
  llmModelId?: string;
  thinkingEnabled: boolean;
} {
  return {
    toolConfig: state.connectors ? { connectors: state.connectors } : null,
    ...(state.modelId ? { llmModelId: state.modelId } : {}),
    thinkingEnabled: state.thinking,
  };
}

/** The first turn: what was written and attached, and the list of projects where no project narrows it. */
export function turnRequest(
  input: { text: string; attachments: { id: string }[]; agentId?: string },
  projectId: string | null,
  modelId: string | null
): {
  text: string;
  attachmentIds: string[];
  llmModelId: string | null;
  agentId?: string;
  projects?: boolean;
} {
  return {
    text: input.text,
    attachmentIds: input.attachments.map((attachment) => attachment.id),
    llmModelId: modelId,
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(projectId ? {} : { projects: true }),
  };
}
