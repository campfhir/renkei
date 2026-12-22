/**
 * Making a code space: a chat space with a repository on it. The row
 * is written and the `.env` (if pasted) goes to the sandbox worker under
 * the space's scope. Nothing is cloned yet — the first chat in the
 * space clones the repository with the chatting person's own grant on
 * the chosen git host (Bitbucket or GitHub).
 *
 * One function behind both doors: the Code page's form
 * (app/api/code/spaces/route.ts) and the chat's own tool
 * (lib/chat/platform-tools/spaces.ts), so a space the model makes on
 * the person's word clears the same bar as one made by hand.
 */

import { repositoryRefusal } from '@/lib/ci/repository';
import type { ActorFields } from '@renkei/db';
import { validateGitRef, validateRepoFullName } from '@renkei/connector-sandbox';
import { sandboxWorkspacesEnabled } from '@renkei/sandbox-client';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { optionalString } from '@/lib/chat/route-support';
import {
  createSpace,
  getSpaceRow,
  SPACE_INSTRUCTIONS_MAX_CHARS,
  SPACE_NAME_MAX_CHARS,
} from '@/lib/chat/spaces';
import {
  CODE_SPACE_CONNECTORS,
  defaultToolConfig,
  parseToolConfig,
  withRequiredConnectors,
} from '@/lib/chat/tool-config';
import { getDefaultChatTools } from '@/lib/chat/tool-prefs';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { codeSpaceAccess, codeSpaceAccessMessage } from './access';
import { DEFAULT_CODE_INSTRUCTIONS } from './default-instructions';
import { replaceSpaceEnv } from './spaces';

const DOTENV_MAX_CHARS = 200_000;

/** The git hosts a code space can live on, by provider key. */
export const CODE_HOSTS: readonly { provider: string; label: string }[] = [
  { provider: ATLASSIAN_BITBUCKET, label: 'Bitbucket' },
  { provider: GITHUB, label: 'GitHub' },
];

export type CreateCodeSpaceOutcome =
  | { ok: true; spaceId: string; name: string; repository: string; envProblems: string[] }
  | { ok: false; status: number; code: string; message: string };

/**
 * `body` is the request as the form sends it: `provider`, `repository`,
 * and optionally `name`, `branch`, `description`, `instructions`,
 * `toolConfig` and `env`. `actor` is who a log line names
 * (docs/logging.md) — `who(session)` in a route.
 */
export async function createCodeSpace(
  subject: string,
  actor: ActorFields,
  body: Record<string, unknown>
): Promise<CreateCodeSpaceOutcome> {
  const refuse = (status: number, code: string, message: string) =>
    ({ ok: false, status, code, message }) as const;
  if (!(await sandboxWorkspacesEnabled())) {
    return refuse(503, 'unavailable', 'Code workspaces are not enabled on this deployment.');
  }
  // The host this repository lives on — Bitbucket unless the form said
  // otherwise, so an older client that never sent `provider` keeps working.
  const provider =
    typeof body.provider === 'string' && body.provider === GITHUB ? GITHUB : ATLASSIAN_BITBUCKET;
  // The same bar the Code page shows: a connection on that host that can
  // clone, push and open pull requests, or no space.
  const access = await codeSpaceAccess(subject, provider);
  if (!access.ok) {
    return refuse(
      403,
      provider === GITHUB ? 'github' : 'bitbucket',
      codeSpaceAccessMessage(access, provider) ??
        `Connect ${provider === GITHUB ? 'GitHub' : 'Bitbucket'} first.`
    );
  }
  const repo = validateRepoFullName(body.repository);
  if (!repo.ok) return refuse(400, 'invalid', repo.message);
  // The repository names the space unless the person renamed it; the
  // slug alone (not `workspace/repo`) reads like a space name.
  const name =
    optionalString(body.name, SPACE_NAME_MAX_CHARS) ||
    repo.fullName.split('/').pop() ||
    repo.fullName;
  let branch = '';
  if (typeof body.branch === 'string' && body.branch.trim()) {
    const ref = validateGitRef(body.branch);
    if (!ref.ok) return refuse(400, 'invalid', ref.message);
    branch = ref.ref;
  }
  const description = optionalString(body.description, 2_000) ?? null;
  // Instructions left out of the request get the standing developer's
  // brief; instructions sent blank were cleared on purpose and stay so.
  const instructions =
    body.instructions === undefined
      ? DEFAULT_CODE_INSTRUCTIONS
      : (optionalString(body.instructions, SPACE_INSTRUCTIONS_MAX_CHARS) ?? null);
  // The toolset the space's chats start with: what the form chose, else
  // the person's own default for code spaces, else the code default —
  // copied onto the space now (tool-config.ts), so a later change to the
  // preference leaves this space as it was made. The git host connectors
  // ride along whatever was chosen; both are locked on in every code chat
  // anyway (CODE_SPACE_CONNECTORS).
  const chosen = body.toolConfig === undefined ? null : parseToolConfig(body.toolConfig);
  const toolConfig = withRequiredConnectors(
    chosen ??
      (await getDefaultChatTools(subject, { fresh: true, kind: 'code' })) ??
      defaultToolConfig('code'),
    CODE_SPACE_CONNECTORS
  );
  const dotenv = typeof body.env === 'string' ? body.env : '';
  if (dotenv.length > DOTENV_MAX_CHARS) return refuse(413, 'invalid', 'The .env is too large.');

  const spaceId = await createSpace({
    ownerSubject: subject,
    name,
    description: description || null,
    instructions: instructions || null,
    toolConfig,
    repo: { provider, fullName: repo.fullName, branch },
  });
  if (!spaceId) {
    logger.error(
      '{actor} created the code space "{name}" on {repository}, but the content encryption key is not configured; the space was not saved',
      {
        component: 'code/create-space',
        ...actor,
        name,
        repository: repo.fullName,
        provider,
      }
    );
    return refuse(500, 'content-key', 'The content encryption key is not configured.');
  }
  const space = await getSpaceRow(spaceId);
  if (!space) {
    logger.error(
      '{actor} created the code space "{name}" on {repository}, but the saved row could not be read back; the .env was not stored and the person saw an error',
      {
        component: 'code/create-space',
        ...actor,
        spaceId,
        name,
        repository: repo.fullName,
        provider,
      }
    );
    return refuse(500, 'internal', 'The space could not be read back.');
  }

  // The repository's pipelines, environments and deployments are every
  // space's on it, and this one shows them once its owner was seen to read
  // the repository (lib/ci/repository.ts): asked now, and again on opening
  // the space if the host could not say.
  await repositoryRefusal(subject, space).catch(() => null);

  const problems: string[] = [];
  if (dotenv.trim()) {
    const env = await replaceSpaceEnv(space, dotenv);
    if (!env.ok) return refuse(env.status, 'env', env.message);
    problems.push(...env.val.problems);
  }
  recordAuditEvent({
    actorSubject: subject,
    action: 'code.space.created',
    targetKind: 'code_space',
    targetLabel: name,
    details: { spaceId, repository: repo.fullName, branch: branch || null },
  });
  return { ok: true, spaceId, name, repository: repo.fullName, envProblems: problems };
}
