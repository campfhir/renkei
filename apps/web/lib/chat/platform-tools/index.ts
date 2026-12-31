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
 *   changing their preferences (preferences.ts), their Home briefing
 *   (briefing.ts), what they have told Renkei about themselves
 *   (my-context.ts), and their teams and each team's context (teams.ts). Small, and the ones a person asks for in passing.
 * - **Behind find_tools** (`deferred`): the organization's usage, for
 *   operators; listing the person's spaces and making a chat space or
 *   a code space (spaces.ts); and
 *   the prompt libraries (prompt-libraries.ts). Their schemas reach the
 *   model only once it searches for them, so a chat about anything else
 *   does not carry them on every request.
 *
 * A tool that could only fail is not built: organization usage without
 * the operator role, a code space without code workspaces and a git
 * host connection that can clone, push and open pull requests, the
 * briefing outside a regular chat or for someone who has none, the
 * person's own context in a space or a temporary chat.
 */

import { sandboxWorkspacesEnabled } from '@renkei/sandbox-client';
import { codeSpaceProviderAccess } from '@/lib/code/access';
import { CODE_HOSTS } from '@/lib/code/create-space';
import { briefingOn } from '@/lib/briefing/read';
import type { LocalTool, LocalToolContext } from '../local-tools';
import { myBriefingTool } from './briefing';
import { myContextTools } from './my-context';
import { teamTools } from './teams';
import { navigationTools } from './navigation';
import { preferenceTools } from './preferences';
import { spaceTool, codeSpaceTool, listSpacesTool, type CodeHost } from './spaces';
import { promptLibraryTools } from './prompt-libraries';
import { isOperator } from './shared';
import { myToolUsageTool, myUsageTool, orgToolUsageTool, orgUsageTool } from './usage';

export { PLATFORM_CONNECTOR, PLATFORM_LABEL } from './shared';

/** What decides which platform tools a turn has; read once per turn. */
export interface PlatformToolOptions {
  operator: boolean;
  /** The git hosts this person can make a code space on; empty withholds the tool. */
  codeHosts: readonly CodeHost[];
  /** A regular chat of someone who has a Home briefing. */
  briefing: boolean;
  /** A regular chat: the person's own context document, and their teams', can be read and changed from it. */
  myContext?: boolean;
}

/** The tools for these options — pure, for the turn and for the catalog of names alike. */
export function platformToolsFor(options: PlatformToolOptions): LocalTool[] {
  return [
    ...navigationTools(),
    myUsageTool(),
    myToolUsageTool(),
    ...preferenceTools(),
    ...(options.briefing ? [myBriefingTool()] : []),
    ...(options.myContext ? [...myContextTools(), ...teamTools()] : []),
    ...(options.operator ? [orgUsageTool(), orgToolUsageTool()] : []),
    listSpacesTool(),
    spaceTool(),
    ...(options.codeHosts.length > 0 ? [codeSpaceTool(options.codeHosts)] : []),
    ...promptLibraryTools(),
  ];
}

/**
 * The git hosts this person can make a code space on right now. A read
 * that fails withholds the tool for the turn rather than failing the turn.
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
 * Whether this turn may read the person's briefing: a regular chat (no
 * space, not temporary) of someone whose briefing is on. A read that
 * fails withholds the tool for the turn rather than failing the turn.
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
    myContext: !context.spaceId && !context.temporary,
  });
}
