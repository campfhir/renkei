import { chatRequest, composerReducer, initComposer, turnRequest } from './project-composer.model';

const typed = { text: 'How is the launch going?', attachments: [{ id: 'a1' }] };

describe('the chat box on Projects', () => {
  it('on a project, starts a chat about that project and sends what was written', () => {
    expect(chatRequest('p1')).toEqual({ projectId: 'p1' });
    expect(turnRequest(typed, 'p1')).toEqual({
      text: 'How is the launch going?',
      attachmentIds: ['a1'],
    });
  });

  it('on the Projects page, starts an ordinary chat and sends the list of projects with it', () => {
    expect(chatRequest(null)).toEqual({});
    expect(turnRequest(typed, null)).toMatchObject({ projects: true });
  });

  it('a message addressed to a bot says which', () => {
    expect(turnRequest({ ...typed, agentId: 'b1' }, 'p1')).toMatchObject({ agentId: 'b1' });
  });

  it('a send that fails says why, until the person types again', () => {
    const failed = [
      { type: 'sendStarted' as const },
      { type: 'sendFailed' as const, error: 'The chat could not be started.' },
    ].reduce(composerReducer, initComposer());
    expect(failed).toEqual({ sending: false, error: 'The chat could not be started.' });
    expect(composerReducer(failed, { type: 'typed' }).error).toBeNull();
  });
});
