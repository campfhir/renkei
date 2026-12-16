import { createLocalToolSet, type LocalToolContext } from './local-tools';
import {
  findToolsTool,
  FIND_TOOLS_NAME,
  recallDiscoveredTools,
  referenceDiscoveries,
} from './tool-discovery';
import type { LlmMessage } from '@renkei/agent-llm';
import type { DiscoverableTool } from './tool-surface';
import { resourceCipher } from './content-crypto';

/** why: the ciphers under test only care that a chat key is there. */
const testCipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});

const context: LocalToolContext = {
  subject: 'u1',
  chatId: 'c1',
  cipher: testCipher,
  spaceId: null,
  readOnly: false,
};

const jiraSearch: DiscoverableTool = {
  connector: 'jira',
  def: {
    name: 'jira_search_issues',
    description: 'Search issues by JQL.',
    inputSchema: { type: 'object', properties: {} },
  },
};
const jiraCreate: DiscoverableTool = {
  connector: 'jira',
  def: {
    name: 'jira_create_issue',
    description: 'Create a new issue.',
    inputSchema: { type: 'object', properties: {} },
  },
};
const sharepointSearch: DiscoverableTool = {
  connector: 'sharepoint',
  def: {
    name: 'sharepoint_search_documents',
    description: 'Search SharePoint files.',
    inputSchema: { type: 'object', properties: {} },
  },
};
const outlookFindMeetingTimes: DiscoverableTool = {
  connector: 'outlook',
  def: {
    name: 'outlook_find_meeting_times',
    description: 'Suggest meeting slots within a window.',
    inputSchema: {
      type: 'object',
      properties: {
        durationMinutes: {
          anyOf: [{ type: 'number' }, { type: 'string' }],
          description: 'Meeting length in minutes, 5-1440',
        },
        requiredAttendees: {
          type: 'array',
          items: { type: 'string' },
          description: 'Required attendee email addresses',
        },
        max: { type: 'number', description: 'How many suggestions (default 10)' },
      },
      required: ['durationMinutes'],
    },
  },
};

describe('findToolsTool', () => {
  it('is null when nothing is discoverable — no dead-end tool offered', () => {
    expect(findToolsTool([])).toBeNull();
  });

  it('can be offered with nothing to find, and says so when called', async () => {
    const tool = findToolsTool([], { alwaysOffer: true });
    expect(tool?.def.name).toBe(FIND_TOOLS_NAME);
    const result = await createLocalToolSet([tool!]).run(
      FIND_TOOLS_NAME,
      { query: 'jira' },
      context
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('No connectors beyond');
  });

  it('says the tool service failed, not that nothing is enabled, when the surface was unavailable', async () => {
    const tool = findToolsTool([], { alwaysOffer: true, unavailable: true });
    const result = await createLocalToolSet([tool!]).run(
      FIND_TOOLS_NAME,
      { query: 'jira' },
      context
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('could not be loaded');
  });

  it('names the enabled connectors and their counts in its own description', () => {
    const tool = findToolsTool([jiraSearch, jiraCreate, sharepointSearch]);
    expect(tool?.def.description).toContain('jira (2)');
    expect(tool?.def.description).toContain('sharepoint (1)');
  });

  it('is read-only: safe to run beside other reads in the same round', () => {
    expect(findToolsTool([jiraSearch])?.readOnly).toBe(true);
  });

  it('matches by tool name, connector, or description and hands back the schemas as discoveredTools', async () => {
    const tools = createLocalToolSet([findToolsTool([jiraSearch, jiraCreate, sharepointSearch])!]);
    const result = await tools.run(FIND_TOOLS_NAME, { query: 'create' }, context);
    expect(result.isError).toBeFalsy();
    expect(result.meta.discoveredTools).toEqual([jiraCreate.def]);
    expect(result.content[0]?.text).toContain('jira_create_issue');
  });

  it('matching by connector name alone surfaces every tool in it', async () => {
    const tools = createLocalToolSet([findToolsTool([jiraSearch, jiraCreate, sharepointSearch])!]);
    const result = await tools.run(FIND_TOOLS_NAME, { query: 'jira' }, context);
    expect(result.meta.discoveredTools).toEqual(
      expect.arrayContaining([jiraSearch.def, jiraCreate.def])
    );
    expect(result.meta.discoveredTools).toHaveLength(2);
  });

  it('names the tools past the cap instead of dropping them, and finds one searched by name', async () => {
    const many: DiscoverableTool[] = Array.from({ length: 15 }, (_, index) => ({
      connector: 'sharepoint',
      def: {
        name: `sharepoint_tool_${String(index).padStart(2, '0')}`,
        description: 'A SharePoint list tool.',
        inputSchema: { type: 'object', properties: {} },
      },
    }));
    const tools = createLocalToolSet([findToolsTool(many)!]);

    const broad = await tools.run(FIND_TOOLS_NAME, { query: 'sharepoint list' }, context);
    expect(broad.meta.discoveredTools).toHaveLength(12);
    const text = broad.content[0]?.text ?? '';
    expect(text).toContain('3 more tool(s) matched but are not callable yet');
    expect(text).toContain('sharepoint_tool_12, sharepoint_tool_13, sharepoint_tool_14.');

    // invariant: the overflow names are not listed as callable, so a later
    // turn does not recall them as if they had been offered.
    const history: LlmMessage[] = [
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 't1', name: FIND_TOOLS_NAME, input: {} }],
      },
      { role: 'user', content: [{ type: 'tool_result', toolUseId: 't1', content: text }] },
    ];
    expect(recallDiscoveredTools(history, many).map((def) => def.name)).not.toContain(
      'sharepoint_tool_14'
    );

    const named = await tools.run(FIND_TOOLS_NAME, { query: 'sharepoint_tool_14' }, context);
    expect(named.meta.discoveredTools).toEqual([many[14].def]);
  });

  it('reports no match rather than returning the whole catalog', async () => {
    const tools = createLocalToolSet([findToolsTool([jiraSearch])!]);
    const result = await tools.run(FIND_TOOLS_NAME, { query: 'zzz nothing like this' }, context);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('No tools matched');
    expect(result.meta.discoveredTools).toBeUndefined();
  });

  it('refuses an empty query rather than guessing', async () => {
    const tools = createLocalToolSet([findToolsTool([jiraSearch])!]);
    const result = await tools.run(FIND_TOOLS_NAME, { query: '   ' }, context);
    expect(result.isError).toBe(true);
  });

  it('describes each matched tool’s parameters, not just its name and description', async () => {
    const tools = createLocalToolSet([findToolsTool([outlookFindMeetingTimes])!]);
    const result = await tools.run(FIND_TOOLS_NAME, { query: 'meeting times' }, context);

    const text = result.content[0]?.text ?? '';
    expect(text).toContain('durationMinutes (number|string)');
    expect(text).toContain('Meeting length in minutes, 5-1440');
    expect(text).toContain('requiredAttendees (string[], optional)');
    expect(text).toContain('max (number, optional)');
  });

  it('adds no parameter line for a tool with an empty schema', async () => {
    const tools = createLocalToolSet([findToolsTool([jiraSearch])!]);
    const result = await tools.run(FIND_TOOLS_NAME, { query: 'search' }, context);

    expect(result.content[0]?.text).not.toContain('Parameters:');
  });
});

describe('findToolsTool with remote MCP servers', () => {
  const claimsLookup: DiscoverableTool = {
    connector: 'mcp-acme',
    server: { name: 'Acme Docs', context: 'Insurance claims and policy documents.' },
    def: {
      name: 'acme__lookup',
      description: '[Acme Docs] Look something up.',
      inputSchema: { type: 'object', properties: {} },
    },
  };
  const claimsFile: DiscoverableTool = {
    ...claimsLookup,
    def: { ...claimsLookup.def, name: 'acme__file', description: '[Acme Docs] File a thing.' },
  };

  it('names the server, not its capability key, in the description', () => {
    const tool = findToolsTool([claimsLookup, claimsFile, jiraSearch]);
    expect(tool?.def.description).toContain('Acme Docs (MCP server) (2)');
    expect(tool?.def.description).not.toContain('mcp-acme');
  });

  it('is found by the server’s name, surfacing every one of its tools', async () => {
    const tools = createLocalToolSet([findToolsTool([claimsLookup, claimsFile, jiraSearch])!]);
    const result = await tools.run(FIND_TOOLS_NAME, { query: 'acme' }, context);
    expect(result.meta.discoveredTools).toHaveLength(2);
  });

  it('is found by what the admin wrote about it, and says what it is for', async () => {
    const tools = createLocalToolSet([findToolsTool([claimsLookup, claimsFile, jiraSearch])!]);
    const result = await tools.run(FIND_TOOLS_NAME, { query: 'insurance policy' }, context);
    expect(result.meta.discoveredTools).toHaveLength(2);
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('About Acme Docs: Insurance claims and policy documents.');
    // invariant: the context appears once per server, not once per tool.
    expect(text.match(/About Acme Docs/g)).toHaveLength(1);
  });
});

describe('recallDiscoveredTools', () => {
  const catalog = [jiraSearch, jiraCreate, sharepointSearch, outlookFindMeetingTimes];

  it('recalls a tool an earlier turn called by name', () => {
    const history: LlmMessage[] = [
      { role: 'user', content: [{ type: 'text', text: 'find a slot' }] },
      {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'tu1',
            name: 'outlook_find_meeting_times',
            input: { durationMinutes: 30 },
          },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', toolUseId: 'tu1', content: 'slots' }] },
      { role: 'user', content: [{ type: 'text', text: '11am' }] },
    ];
    expect(recallDiscoveredTools(history, catalog)).toEqual([outlookFindMeetingTimes.def]);
  });

  it('recalls every tool a find_tools result listed, called since or not', async () => {
    // why: the real result text, so the recall stays in step with the format.
    const tools = createLocalToolSet([findToolsTool(catalog)!]);
    const found = await tools.run(FIND_TOOLS_NAME, { query: 'jira' }, context);
    const history: LlmMessage[] = [
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'tu1', name: FIND_TOOLS_NAME, input: { query: 'jira' } }],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', toolUseId: 'tu1', content: found.content[0]!.text! }],
      },
    ];
    expect(recallDiscoveredTools(history, catalog).map((tool) => tool.name)).toEqual([
      'jira_search_issues',
      'jira_create_issue',
    ]);
  });

  it('takes no name on trust from result text: only the discoverable catalog counts', () => {
    const history: LlmMessage[] = [
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'tu1', name: FIND_TOOLS_NAME, input: { query: 'x' } },
          { type: 'tool_use', id: 'tu2', name: 'search_knowledge', input: {} },
        ],
      },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            toolUseId: 'tu1',
            content:
              'Found 2 tool(s), now callable:\n- jira_delete_everything: gone\n- jira_create_issue: Create',
          },
          // invariant: not a find_tools result, so its lines are just text.
          { type: 'tool_result', toolUseId: 'tu2', content: '- sharepoint_search_documents: hi' },
        ],
      },
    ];
    expect(recallDiscoveredTools(history, catalog)).toEqual([jiraCreate.def]);
  });

  it('is empty for a chat with nothing discoverable or nothing discovered', () => {
    const history: LlmMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }];
    expect(recallDiscoveredTools(history, catalog)).toEqual([]);
    expect(recallDiscoveredTools(history, [])).toEqual([]);
  });
});

describe('referenceDiscoveries', () => {
  const catalog = [jiraSearch.def, jiraCreate.def];
  const found = (...names: string[]): LlmMessage[] => [
    {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'tu1', name: FIND_TOOLS_NAME, input: { query: 'jira' } }],
    },
    {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          toolUseId: 'tu1',
          content:
            `Found ${names.length} tool(s), now callable:\n` +
            names.map((name) => `- ${name}: described`).join('\n'),
        },
      ],
    },
  ];

  it('marks a find_tools result with the tools it listed', () => {
    const marked = referenceDiscoveries(found('jira_search_issues', 'jira_create_issue'), catalog);
    expect(marked[1].content[0]).toMatchObject({
      toolReferences: ['jira_search_issues', 'jira_create_issue'],
    });
  });

  it('takes only names the chat can discover, never the text on trust', () => {
    const marked = referenceDiscoveries(
      found('jira_search_issues', 'jira_delete_everything'),
      catalog
    );
    expect(marked[1].content[0]).toMatchObject({ toolReferences: ['jira_search_issues'] });
  });

  it('leaves other results, and a result naming nothing known, as they are', () => {
    const history: LlmMessage[] = [
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'tu2', name: 'search_knowledge', input: {} }],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', toolUseId: 'tu2', content: '- jira_search_issues: hi' }],
      },
      ...found('jira_delete_everything'),
    ];
    const marked = referenceDiscoveries(history, catalog);
    expect(marked).toEqual(history);
    expect(marked[1]).toBe(history[1]);
  });

  it('does not modify the messages it was given', () => {
    const history = found('jira_search_issues');
    referenceDiscoveries(history, catalog);
    expect(history[1].content[0]).not.toHaveProperty('toolReferences');
  });
});
