/**
 * why: the names and nothing else, so the thread (segment.ts,
 * message-list.tsx) can tell a delegation from any other call without pulling
 * a model loop into the browser bundle.
 */

export const CODE_DELEGATE_TOOL = 'code_delegate';

export const CHAT_DELEGATE_TOOL = 'chat_delegate';

export const CODE_ASK_BOT_TOOL = 'code_ask_bot';

export function isSubagentTool(name: string): boolean {
  return name === CODE_DELEGATE_TOOL || name === CHAT_DELEGATE_TOOL || name === CODE_ASK_BOT_TOOL;
}
