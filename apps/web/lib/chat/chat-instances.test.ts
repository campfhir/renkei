import { chatConnectorInstances } from './chat-instances';

describe('the servers and orgs a chat is kept to', () => {
  it('are the server keys of its own toolset, never its connectors', async () => {
    expect(
      await chatConnectorInstances('ann', {
        projectId: null,
        toolConfig: { connectors: ['jira', 'mirth', 'mirth:test', 'salesforce:uat'] },
      })
    ).toEqual(['mirth:test', 'salesforce:uat']);
  });

  it('is none when the chat names no server, which leaves every one open', async () => {
    expect(
      await chatConnectorInstances('ann', {
        projectId: null,
        toolConfig: { connectors: ['jira', 'mirth'] },
      })
    ).toEqual([]);
  });
});
