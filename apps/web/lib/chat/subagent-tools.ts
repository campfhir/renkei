/**
 * The names of the tools that hand work to a sub-agent, and nothing
 * else — so the thread (segment.ts, message-list.tsx) can tell a
 * delegation from any other call without pulling a model loop into the
 * browser bundle. The tools themselves: `code_delegate` in
 * lib/code/delegate.ts (a code space's checkout), `chat_delegate` in
 * lib/chat/chat-delegate.ts (any other chat's reading tools), and
 * `code_ask_bot` in lib/code/bot-ask.ts (one of the person's bots, at
 * work on a code space's files).
 */

/** A code space's sub-agent, over the checkout's tools. */
export const CODE_DELEGATE_TOOL = 'code_delegate';

/** An ordinary chat's sub-agent, over the chat's reading tools. */
export const CHAT_DELEGATE_TOOL = 'chat_delegate';

/** A bot of the person's, asked in a code space: it works on the space's files. */
export const CODE_ASK_BOT_TOOL = 'code_ask_bot';

/**
 * A script of the chat's own tools (execute-tools.ts): no sub-agent, but
 * its calls are kept and shown the same way, as steps under one card.
 */
export const EXECUTE_TOOLS_TOOL = 'execute_tools';

/** Whether a call's own steps are kept as a run: a sub-agent's, or a tool script's. */
export function keepsRun(name: string): boolean {
  return isSubagentTool(name) || name === EXECUTE_TOOLS_TOOL;
}

/** Whether a call started a sub-agent: the thread gives it a card of its own. */
export function isSubagentTool(name: string): boolean {
  return name === CODE_DELEGATE_TOOL || name === CHAT_DELEGATE_TOOL || name === CODE_ASK_BOT_TOOL;
}
