/**
 * The chat box on the Projects page and on a project's Chat tab: the
 * same composer as a chat's. A send makes a chat and its first turn,
 * then the person is taken to it. On a project the chat is about that
 * project; on the Projects page it is an ordinary chat that is handed
 * the list of the person's projects.
 */

export interface ComposerState {
  sending: boolean;
  error: string | null;
}

export type ComposerAction =
  { type: 'sendStarted' } | { type: 'sendFailed'; error: string } | { type: 'typed' };

export const initComposer = (): ComposerState => ({ sending: false, error: null });

export function composerReducer(state: ComposerState, action: ComposerAction): ComposerState {
  switch (action.type) {
    case 'sendStarted':
      return { sending: true, error: null };
    case 'sendFailed':
      // What was typed stays in the box, to send again.
      return { sending: false, error: action.error };
    case 'typed':
      return state.error ? { ...state, error: null } : state;
  }
}

/** The chat a send makes: about the project when there is one. */
export const chatRequest = (projectId: string | null): { projectId?: string } =>
  projectId ? { projectId } : {};

/** The first turn: what was written and attached, and the list of projects where no project narrows it. */
export function turnRequest(
  input: { text: string; attachments: { id: string }[]; agentId?: string },
  projectId: string | null
): { text: string; attachmentIds: string[]; agentId?: string; projects?: boolean } {
  return {
    text: input.text,
    attachmentIds: input.attachments.map((attachment) => attachment.id),
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(projectId ? {} : { projects: true }),
  };
}
