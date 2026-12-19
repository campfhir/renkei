import {
  BUILT_IN_CALLS_NEEDED,
  BUILT_IN_CONNECTOR,
  BUILT_INS_UP_FRONT,
  CONNECTOR_TOOLS_UP_FRONT,
  NO_OFFER,
  defersBuiltIn,
  toolNamesIn,
  toolOfferFrom,
  type ToolCount,
} from './tool-offer';

const builtIn = (tool: string, calls: number): ToolCount => ({
  tool,
  connector: BUILT_IN_CONNECTOR,
  calls,
});
const connector = (tool: string, calls: number): ToolCount => ({ tool, connector: 'jira', calls });

describe('which tools go up front', () => {
  it('declares every built-in tool until enough of people’s calls are on record', () => {
    const few = toolOfferFrom([builtIn('chat_write_file', BUILT_IN_CALLS_NEEDED - 1)]);
    expect(few.defersBuiltIns).toBe(false);
    expect(defersBuiltIn('chat_show_mockup', few, new Set())).toBe(false);
    expect(defersBuiltIn('chat_show_mockup', NO_OFFER, new Set())).toBe(false);
  });

  it('then leaves behind find_tools a built-in tool nobody calls and the prompt does not name', () => {
    const offer = toolOfferFrom([
      builtIn('chat_write_file', BUILT_IN_CALLS_NEEDED),
      builtIn('chat_show_chart', 4),
    ]);
    const named = new Set(['chat_sleep']);
    expect(defersBuiltIn('chat_show_mockup', offer, named)).toBe(true);
    // Called, however little, while there is room for it.
    expect(defersBuiltIn('chat_show_chart', offer, named)).toBe(false);
    // The prompt tells the model to call it: it must be there to call.
    expect(defersBuiltIn('chat_sleep', offer, named)).toBe(false);
  });

  it('keeps only the most called built-in tools up front', () => {
    const counts = Array.from({ length: BUILT_INS_UP_FRONT + 1 }, (_, index) =>
      builtIn(`chat_tool_${String(index).padStart(2, '0')}`, 1_000 - index)
    );
    const offer = toolOfferFrom(counts);
    expect(offer.popularBuiltIns.size).toBe(BUILT_INS_UP_FRONT);
    expect(defersBuiltIn(`chat_tool_${BUILT_INS_UP_FRONT}`, offer, new Set())).toBe(true);
    expect(defersBuiltIn('chat_tool_00', offer, new Set())).toBe(false);
  });

  it('puts the connector tools people call most up front, most called first, and no rare one', () => {
    const offer = toolOfferFrom([
      connector('jira_get_issue', 488),
      connector('jira_list_comments', 1_709),
      connector('jira_delete_issue', 3),
      builtIn('chat_write_file', 5_000),
    ]);
    expect(offer.popularConnectorTools).toEqual(['jira_list_comments', 'jira_get_issue']);
    const many = toolOfferFrom(
      Array.from({ length: 40 }, (_, index) => connector(`jira_tool_${index}`, 100 + index))
    );
    expect(many.popularConnectorTools).toHaveLength(CONNECTOR_TOOLS_UP_FRONT);
    expect(many.popularConnectorTools[0]).toBe('jira_tool_39');
  });
});

describe('the tools a prompt names', () => {
  it('are the names spelled out, not a family named by a star', () => {
    const names = toolNamesIn(
      'Read with code_read_file (code_ls first). The other code_git_* tools and chat_task_* are there; call chat_sleep.'
    );
    expect([...names].sort()).toEqual(['chat_sleep', 'code_ls', 'code_read_file']);
  });
});
