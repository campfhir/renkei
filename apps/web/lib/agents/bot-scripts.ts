/**
 * Whether a bot is offered `execute_tools` (apps/worker-agents,
 * tool-script.ts): one program that makes its reads itself. Asked here by
 * whoever tells an author how bots work — the chat's bot tools and the
 * builder's drafting prompt — so instructions are written for a bot that
 * has it, and not for one that does not.
 *
 * The agents worker asks the same sandbox the same question when a run
 * starts; this is the web app's view of it, and a sandbox that cannot be
 * asked is one that does not serve them.
 */

import { sandboxConfig, sandboxToolScriptsServed } from '@renkei/sandbox-client';

export async function botScriptsOffered(): Promise<boolean> {
  if (sandboxConfig() === null) return false;
  return sandboxToolScriptsServed().catch(() => false);
}
