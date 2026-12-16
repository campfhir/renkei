/**
 * invariant: every chat has the platform tools, whatever its toolset. They run
 * in-process, as the person the turn runs as, on that person's own things.
 *
 * why: two tiers, the way connector tools have. The small ones a person asks
 * for in passing (a link, their own usage, their preferences, their Home
 * briefing) are offered on every turn. The rest are `deferred` behind
 * find_tools, so a chat about anything else does not carry their schemas on
 * every request.
 *
 * invariant: a tool that could only fail is not built: organization usage
 * without the operator role, a code space without code workspaces and a git
 * host connection that can clone, push and open pull requests, the briefing
 * outside a regular chat or for someone who has none.
 */

import { sandboxWorkspacesEnabled } from '@renkei/sandbox-client';
import { codeSpaceProviderAccess } from '@/lib/code/access';
import { CODE_HOSTS } from '@/lib/code/create-space';
import { briefingOn } from '@/lib/briefing/read';
import type { LocalTool, LocalToolContext } from '../local-tools';
import { myBriefingTool } from './briefing';
import { navigationTools } from './navigation';
import { preferenceTools } from './preferences';
import { spaceTool, codeSpaceTool, listSpacesTool, type CodeHost } from './spaces';
import { promptLibraryTools } from './prompt-libraries';
import { isOperator } from './shared';
import { myUsageTool, orgUsageTool } from './usage';

export { PLATFORM_CONNECTOR, PLATFORM_LABEL } from './shared';

/** invariant: read once per turn. */
export interface PlatformToolOptions {
  operator: boolean;
  /** invariant: empty withholds the tool. */
  codeHosts: readonly CodeHost[];
  /** invariant: true only for a regular chat of someone who has a Home briefing. */
  briefing: boolean;
}

/** invariant: pure, so the turn and the catalog of names can both call it. */
export function platformToolsFor(options: PlatformToolOptions): LocalTool[] {
  return [
    ...navigationTools(),
    myUsageTool(),
    ...preferenceTools(),
    ...(options.briefing ? [myBriefingTool()] : []),
    ...(options.operator ? [orgUsageTool()] : []),
    listSpacesTool(),
    spaceTool(),
    ...(options.codeHosts.length > 0 ? [codeSpaceTool(options.codeHosts)] : []),
    ...promptLibraryTools(),
  ];
}

/**
 * why: a read that fails withholds the tool for the turn rather than failing
 * the turn.
 */
export async function codeHostsFor(subject: string): Promise<CodeHost[]> {
  try {
    if (!(await sandboxWorkspacesEnabled())) return [];
    const access = await codeSpaceProviderAccess(subject);
    return CODE_HOSTS.filter((host) => access[host.provider]?.ok === true);
  } catch {
    return [];
  }
}

/**
 * invariant: a regular chat (no space, not temporary) of someone whose briefing
 * is on.
 *
 * why: a read that fails withholds the tool for the turn rather than failing
 * the turn.
 */
export async function briefingFor(
  context: Pick<LocalToolContext, 'subject' | 'spaceId' | 'temporary'>
): Promise<boolean> {
  if (context.spaceId || context.temporary) return false;
  try {
    return await briefingOn(context.subject);
  } catch {
    return false;
  }
}

export async function platformTools(
  context: Pick<LocalToolContext, 'subject' | 'roles' | 'spaceId' | 'temporary'>
): Promise<LocalTool[]> {
  return platformToolsFor({
    operator: isOperator(context),
    codeHosts: await codeHostsFor(context.subject),
    briefing: await briefingFor(context),
  });
}
