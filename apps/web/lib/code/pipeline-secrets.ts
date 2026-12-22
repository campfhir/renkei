/**
 * Pipeline secrets a chat asks the person for, without ever holding one.
 *
 * The chat names the secrets a pipeline it drafted needs
 * (code_pipeline_request_secrets, pipeline-tools.ts); the answer is a card
 * (lib/mcp-widgets/src/secrets-request.ts) where the person types the
 * values; the card's Save runs the app-only code_pipeline_secrets_confirm
 * (lib/mcp-tools/pipeline-secrets/), which lands here and writes them to
 * the host as secrets with the person's own grant, as the Variables tab of
 * the space's Environments page does (host-variables.ts). The values
 * travel browser → this module → host: no transcript row, no model
 * context, no log line or audit entry holds one; the chat is told the
 * names that were set.
 *
 * Who may: the space's editors, outside read-only mode, with the scope
 * the host's variables need — the same rule as that page's Save.
 */

import { getOrgSettings } from '@renkei/settings';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { resolveResourceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import { spaceEnvironments } from '@/lib/ci/environments';
import { repositoryRefusal } from '@/lib/ci/repository';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { grantScopes, missingScope } from './access';
import { bitbucketAuthOf } from './bitbucket-browse';
import { PIPELINES_VARIABLE_SCOPE } from './bitbucket-pipelines';
import { githubAuthOf } from './github-browse';
import { ACTIONS_CONFIG_SCOPE } from './github-actions';
import {
  applyBitbucketVariables,
  applyGithubVariables,
  readVariableChanges,
} from './host-variables';

/** The most secrets one card asks for. */
export const MAX_REQUESTED_SECRETS = 20;

/** A name a secret can be kept under on either host. */
export const SECRET_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/** The space's environment a name means, as the space spells it; null when it has none of that name. */
export async function spaceEnvironmentNamed(
  spaceId: string,
  name: string
): Promise<{ name: string; production: boolean } | null> {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return null;
  const found = (await spaceEnvironments(spaceId)).find(
    (environment) => environment.name.toLowerCase() === wanted
  );
  return found ? { name: found.name, production: found.production } : null;
}

export interface SecretsSave {
  subject: string;
  origin: string;
  spaceId: string;
  /** A space environment's name; absent for the repository's own set. */
  environment?: string;
  /** Names to the values typed. */
  secrets: Record<string, string>;
}

export type SecretsSaved =
  { ok: true; saved: string[]; refused: string[]; text: string } | { ok: false; error: string };

export async function saveSecretsFromCard(input: SecretsSave): Promise<SecretsSaved> {
  const access = await resolveResourceAccess(input.subject, 'space', input.spaceId);
  const space = access ? await getSpaceRow(input.spaceId) : null;
  if (!access || !space || space.kind !== 'code' || !space.repo) {
    return { ok: false, error: 'No such code space.' };
  }
  if (access.role === 'viewer') {
    return { ok: false, error: 'Only the space’s editors set its pipeline secrets.' };
  }
  const settings = await getOrgSettings();
  if (settings.ok && settings.val.readOnly) {
    return { ok: false, error: 'The organization is in read-only mode.' };
  }
  const refused = await repositoryRefusal(input.subject, space);
  if (refused) return { ok: false, error: refused };
  const provider = space.repo.provider;
  const needs = missingScope(
    await grantScopes(input.subject, provider),
    provider === GITHUB ? ACTIONS_CONFIG_SCOPE : PIPELINES_VARIABLE_SCOPE,
    provider === GITHUB ? GITHUB : ATLASSIAN_BITBUCKET
  );
  if (needs) return { ok: false, error: needs };
  const environment = input.environment
    ? await spaceEnvironmentNamed(input.spaceId, input.environment)
    : null;
  if (input.environment && !environment) {
    return { ok: false, error: 'The space has no environment of that name.' };
  }
  const read = readVariableChanges({
    set: Object.entries(input.secrets).map(([key, value]) => ({ key, value, secured: true })),
    remove: [],
  });
  if (!read.ok) return { ok: false, error: read.message };
  if (read.changes.set.length > MAX_REQUESTED_SECRETS) {
    return { ok: false, error: `At most ${MAX_REQUESTED_SECRETS} secrets are saved at once.` };
  }
  const context = { subject: input.subject, origin: input.origin };
  const result =
    provider === GITHUB
      ? await applyGithubVariables(
          githubAuthOf(context),
          space.repo.fullName,
          environment,
          read.changes
        )
      : await applyBitbucketVariables(
          bitbucketAuthOf(context),
          space.repo.fullName,
          environment,
          read.changes
        );
  const which = environment ? `${environment.name} environment’s` : 'repository’s';
  const about = {
    component: 'code/pipeline-secrets',
    ...(await whoIs(input.subject)),
    spaceId: input.spaceId,
    space: space.name,
    repository: space.repo.fullName,
    which,
  };
  if (!result.ok) {
    logger.warn(
      '{actor} entered secrets for the {which} pipeline of the space "{space}" ({repository}) on a chat card, but the host did not take them; nothing was saved: {error}',
      { ...about, error: result.error }
    );
    return { ok: false, error: result.error };
  }
  const saved = [...result.applied.added, ...result.applied.changed];
  if (saved.length > 0) {
    recordAuditEvent({
      actorSubject: input.subject,
      action: 'code.variables.saved',
      targetKind: 'code_space',
      targetLabel: space.name,
      details: {
        spaceId: input.spaceId,
        repository: space.repo.fullName,
        environment: environment?.name ?? null,
        environmentCreated: result.created,
        added: result.applied.added,
        changed: result.applied.changed,
        removed: [],
        secrets: saved,
        via: 'chat-card',
      },
    });
  }
  if (result.applied.errors.length > 0) {
    logger.warn(
      '{actor} entered secrets for the {which} pipeline of the space "{space}" ({repository}) on a chat card, but the host refused some; those were not saved: {refused}',
      // Names and the host's reasons; a value is never in an error.
      { ...about, refused: result.applied.errors.join('; ') }
    );
  }
  const text = [
    saved.length > 0 ? `Saved as secrets: ${saved.join(', ')}.` : 'No secret was saved.',
    result.applied.errors.length > 0 ? `Refused: ${result.applied.errors.join('; ')}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return { ok: true, saved, refused: result.applied.errors, text };
}
