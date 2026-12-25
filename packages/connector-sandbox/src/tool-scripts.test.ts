import {
  TOOL_SCRIPT_DEFAULT_TIMEOUT_MS,
  TOOL_SCRIPT_MAX_TIMEOUT_MS,
  parseToolScriptRequest,
  toolScriptAnswerLine,
  toolScriptAnswerOf,
  toolScriptTimeoutMs,
} from './tool-scripts';

describe('tool script lines', () => {
  it('reads a call with its arguments', () => {
    expect(parseToolScriptRequest('{"id":2,"tool":"jira_search","args":{"jql":"x"}}')).toEqual({
      kind: 'call',
      id: 2,
      tool: 'jira_search',
      args: { jql: 'x' },
    });
  });

  it('reads a call with no arguments as one with none', () => {
    expect(parseToolScriptRequest('{"id":0,"tool":"list"}')).toEqual({
      kind: 'call',
      id: 0,
      tool: 'list',
      args: {},
    });
  });

  it('reads what the program returned', () => {
    expect(parseToolScriptRequest('{"return":[1,2]}')).toEqual({ kind: 'return', value: [1, 2] });
  });

  it('refuses a line that is not a call: no id, a name no tool has, not JSON', () => {
    expect(parseToolScriptRequest('{"tool":"x"}')).toBeNull();
    expect(parseToolScriptRequest('{"id":1,"tool":"rm -rf"}')).toBeNull();
    expect(parseToolScriptRequest('hello')).toBeNull();
    expect(parseToolScriptRequest('[1]')).toBeNull();
  });

  it('reads an answer off the wire, and an unreadable one as a failed call', () => {
    expect(toolScriptAnswerOf({ text: 'ok', data: { n: 1 } })).toEqual({
      text: 'ok',
      data: { n: 1 },
      isError: false,
    });
    expect(toolScriptAnswerOf('nope').isError).toBe(true);
  });

  it('writes an answer as one line', () => {
    const line = toolScriptAnswerLine(3, { text: 'a\nb', data: null, isError: false });
    expect(line.endsWith('\n')).toBe(true);
    expect(line.trimEnd().includes('\n')).toBe(false);
    expect(JSON.parse(line)).toEqual({
      id: 3,
      result: { text: 'a\nb', data: null, isError: false },
    });
  });
});

describe('tool script timeout', () => {
  it('takes the default with none asked, and holds a long one to the ceiling', () => {
    expect(toolScriptTimeoutMs(undefined)).toBe(TOOL_SCRIPT_DEFAULT_TIMEOUT_MS);
    expect(toolScriptTimeoutMs(-1)).toBe(TOOL_SCRIPT_DEFAULT_TIMEOUT_MS);
    expect(toolScriptTimeoutMs(60 * 60_000)).toBe(60 * 60_000);
    expect(toolScriptTimeoutMs(48 * 60 * 60_000)).toBe(TOOL_SCRIPT_MAX_TIMEOUT_MS);
    expect(toolScriptTimeoutMs(5_000)).toBe(5_000);
  });
});
