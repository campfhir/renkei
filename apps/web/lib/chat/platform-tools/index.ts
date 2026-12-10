/**
 * The platform tools: what a chat can do in Renkei itself, for the person
 * in it — beside the connectors, which act in the organization's systems.
 * Every chat has them (chat-local-tools.ts), whatever its toolset: they
 * run in-process, as the person the turn runs as, on that person's own
 * things.
 *
 * Two tiers, the way connector tools have (tool-surface.ts):
 *
 * - **Offered on every turn**: a link to anywhere in the app
 *   (navigation.ts), the person's own usage (usage.ts), reading and
 *   changing their preferences (preferences.ts), and their Home briefing
 *   (briefing.ts). Small, and the ones a person asks for in passing.
 * - **Behind find_tools** (`deferred`): the organization's usage, for
 *   operators; listing the person's projects and making a chat project or
 *   a code project (projects.ts); and
 *   the prompt libraries (prompt-libraries.ts). Their schemas reach the
 *   model only once it searches for them, so a chat about anything else
 *   does not carry them on every request.
 *
 * A tool that could only fail is not built: organization usage without
 * the operator role, a code project without code workspaces and a git
 * host connection that can clone, push and open pull requests, the
 * briefing outside a regular chat or for someone who has none.
 */

import { sandboxWorkspacesEnabled } from '@renkei/sandbox-client';
import { codeProjectProviderAccess } from '@/lib/code/access';
import { CODE_HOSTS } from '@/lib/code/create-project';
import { briefingOn } from '@/lib/briefing/read';
import type { LocalTool, LocalToolContext } from '../local-tools';
import { myBriefingTool } from './briefing';
import { navigationTools } from './navigation';
import { preferenceTools } from './preferences';
import { chatProjectTool, codeProjectTool, listProjectsTool, type CodeHost } from './projects';
import { promptLibraryTools } from './prompt-libraries';
import { isOperator } from './shared';
import { myUsageTool, orgUsageTool } from './usage';

export { PLATFORM_CONNECTOR, PLATFORM_LABEL } from './shared';

/** What decides which platform tools a turn has; read once per turn. */
export interface PlatformToolOptions {
  operator: boolean;
  /** The git hosts this person can make a code project on; empty withholds the tool. */
  codeHosts: readonly CodeHost[];
  /** A regular chat of someone who has a Home briefing. */
  briefing: boolean;
}

/** The tools for these options — pure, for the turn and for the catalog of names alike. */
export function platformToolsFor(options: PlatformToolOptions): LocalTool[] {
  return [
    ...navigationTools(),
    myUsageTool(),
    ...preferenceTools(),
    ...(options.briefing ? [myBriefingTool()] : []),
    ...(options.operator ? [orgUsageTool()] : []),
    listProjectsTool(),
    chatProjectTool(),
    ...(options.codeHosts.length > 0 ? [codeProjectTool(options.codeHosts)] : []),
    ...promptLibraryTools(),
  ];
}

/**
 * The git hosts this person can make a code project on right now. A read
 * that fails withholds the tool for the turn rather than failing the turn.
 */
export async function codeHostsFor(subject: string): Promise<CodeHost[]> {
  try {
    if (!(await sandboxWorkspacesEnabled())) return [];
    const access = await codeProjectProviderAccess(subject);
    return CODE_HOSTS.filter((host) => access[host.provider]?.ok === true);
  } catch {
    return [];
  }
}

/**
 * Whether this turn may read the person's briefing: a regular chat (no
 * project, not temporary) of someone whose briefing is on. A read that
 * fails withholds the tool for the turn rather than failing the turn.
 */
export async function briefingFor(
  context: Pick<LocalToolContext, 'subject' | 'projectId' | 'temporary'>
): Promise<boolean> {
  if (context.projectId || context.temporary) return false;
  try {
    return await briefingOn(context.subject);
  } catch {
    return false;
  }
}

export async function platformTools(
  context: Pick<LocalToolContext, 'subject' | 'roles' | 'projectId' | 'temporary'>
): Promise<LocalTool[]> {
  return platformToolsFor({
    operator: isOperator(context),
    codeHosts: await codeHostsFor(context.subject),
    briefing: await briefingFor(context),
  });
}
