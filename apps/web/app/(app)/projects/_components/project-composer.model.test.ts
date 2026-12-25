import {
  chatRequest,
  chatUpdate,
  composerReducer,
  initComposer,
  modelInUse,
  turnRequest,
  type ComposerAction,
} from './project-composer.model';

const typed = { text: 'How is the launch going?', attachments: [{ id: 'a1' }] };
const fold = (...actions: ComposerAction[]) => actions.reduce(composerReducer, initComposer());

describe('the chat box on Projects', () => {
  it('on a project, starts a chat about that project and sends what was written', () => {
    expect(chatRequest(initComposer(), 'p1')).toEqual({ projectId: 'p1' });
    expect(turnRequest(typed, 'p1', 'm1')).toEqual({
      text: 'How is the launch going?',
      attachmentIds: ['a1'],
      llmModelId: 'm1',
    });
  });

  it('on the Projects page, starts an ordinary chat and sends the list of projects with it', () => {
    expect(chatRequest(initComposer(), null)).toEqual({});
    expect(turnRequest(typed, null, null)).toMatchObject({ projects: true });
  });

  it('a message addressed to a bot says which', () => {
    expect(turnRequest({ ...typed, agentId: 'b1' }, 'p1', null)).toMatchObject({ agentId: 'b1' });
  });

  it('the chat starts with the model, thinking and tools picked in the box', () => {
    const picked = fold(
      { type: 'modelPicked', modelId: 'm2' },
      { type: 'thinkingSet', on: true },
      { type: 'toolsPicked', connectors: ['jira'] }
    );
    expect(chatRequest(picked, 'p1')).toEqual({
      projectId: 'p1',
      toolConfig: { connectors: ['jira'] },
      llmModelId: 'm2',
      thinkingEnabled: true,
    });
    // A chat a file already made is brought up to what was picked since.
    expect(chatUpdate(picked)).toEqual({
      toolConfig: { connectors: ['jira'] },
      llmModelId: 'm2',
      thinkingEnabled: true,
    });
    expect(chatUpdate(initComposer())).toEqual({ toolConfig: null, thinkingEnabled: false });
  });

  it('runs on the model picked, else the person’s own, else the default', () => {
    const models = [
      { id: 'm1', isDefault: false },
      { id: 'm2', isDefault: true },
    ];
    expect(modelInUse({ modelId: 'm1' }, models, 'm3')).toBe('m1');
    expect(modelInUse({ modelId: null }, models, 'm3')).toBe('m3');
    expect(modelInUse({ modelId: null }, models, null)).toBe('m2');
    expect(modelInUse({ modelId: null }, [], null)).toBeNull();
  });

  it('a send that fails says why, until the person types again', () => {
    const failed = fold(
      { type: 'sendStarted' },
      { type: 'sendFailed', error: 'The chat could not be started.' }
    );
    expect(failed).toMatchObject({ sending: false, error: 'The chat could not be started.' });
    expect(composerReducer(failed, { type: 'typed' }).error).toBeNull();
  });
});
