/**
 * The lines every Pipelines route starts with, once: codeSpaceContext
 * (the session, the person's access, the space as a code space),
 * then what these routes add — the repository must be on Bitbucket, a
 * write needs the editor role and an org not in read-only mode, and the
 * person's Bitbucket grant scopes are read so a missing capability can
 * be named in the Connectors page's words before Bitbucket is asked.
 * Not codeSpaceContext's own `write` option: that gates on the
 * sandbox worker, which Pipelines never touch.
 */

import type { NextRequest } from 'next/server';
import type { NextResponse } from 'next/server';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { getOrgSettings } from '@renkei/settings';
import { jsonError } from '@/lib/chat/route-support';
import type { SpaceRow } from '@/lib/chat/spaces';
import { grantScopes, missingScope, type PipelinesHost } from '@/lib/code/access';
import { codeSpaceContext } from '@/lib/code/route-access';

export interface PipelinesSpaceContext {
  space: SpaceRow & { repo: NonNullable<SpaceRow['repo']> };
  subject: string;
  /** What the person's connection to the space's host carries; null when not connected. */
  scopes: string[] | null;
  /** The branch the request named (`?branch=`), which `space.repo.branch` then is; null when none. */
  branchAsked: string | null;
}

export async function pipelinesSpaceContext(
  request: NextRequest,
  spaceId: string,
  options: { write?: boolean; host?: PipelinesHost } = {}
): Promise<{ ok: true; context: PipelinesSpaceContext } | { ok: false; response: NextResponse }> {
  const ready = await codeSpaceContext(request, spaceId);
  if (!ready.ok) return ready;
  const { session, access, space } = ready.context;
  const host = options.host ?? ATLASSIAN_BITBUCKET;
  if (!space.repo || space.repo.provider !== host) {
    return {
      ok: false,
      response:
        host === GITHUB
          ? jsonError(409, 'not-github', 'Only a GitHub repository has Actions.')
          : jsonError(409, 'not-bitbucket', 'Only a Bitbucket repository has Pipelines.'),
    };
  }
  if (options.write) {
    if (access.role === 'viewer') {
      return {
        ok: false,
        response: jsonError(403, 'read-only', 'Only editors can change this space’s pipelines.'),
      };
    }
    const settings = await getOrgSettings();
    if (settings.ok && settings.val.readOnly) {
      return {
        ok: false,
        response: jsonError(403, 'read-only', 'The organization is in read-only mode.'),
      };
    }
  }
  const scopes = await grantScopes(session.subject, host);
  // A request about one branch names it (`?branch=`): its runs, its
  // pipeline file. Without one it is about the space's own branch.
  const asked = request.nextUrl.searchParams.get('branch')?.trim() ?? '';
  const branch = asked && asked.length <= 200 ? asked : space.repo.branch;
  return {
    ok: true,
    context: {
      space: { ...space, repo: { ...space.repo, branch } },
      subject: session.subject,
      scopes,
      branchAsked: asked && asked.length <= 200 ? asked : null,
    },
  };
}

export { missingScope };
