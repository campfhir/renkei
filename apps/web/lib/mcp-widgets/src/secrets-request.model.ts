/**
 * The pipeline-secrets card's rules (secrets-request.ts), with no DOM: what
 * a request from a chat shows, what Save sends to
 * `code_pipeline_secrets_confirm`, what is refused before any call, and
 * the receipt and model note each answer leaves.
 *
 * The card exists so a secret never passes through a model: the chat names
 * the secrets a pipeline needs (code_pipeline_request_secrets), the person
 * types their values here, and they go from this card to the host and
 * nowhere else. So the note the model gets back, and the receipt, name the
 * secrets and never hold a value. Tested in secrets-request.model.test.ts.
 */

import { asRecord, isRecord } from '@renkei/guards';
import { doneStateOf, str, type DoneState } from './ui';

export const SECRETS_CONFIRM_TOOL = 'code_pipeline_secrets_confirm';

/** One secret the chat asked for. */
export interface RequestedSecret {
  key: string;
  /** Why the pipeline needs it, in the chat's words. */
  why: string;
  /** The host already has a secret of this name; a value typed here replaces it. */
  exists: boolean;
}

export interface SecretsRequest {
  previewId: string;
  projectId: string;
  repository: string;
  hostLabel: string;
  /** The deployment environment the secrets go to; null for the repository's own. */
  environment: string | null;
  secrets: RequestedSecret[];
  stateKey: string;
  resolved: DoneState | null;
}

export type RequestRead = { ok: true; request: SecretsRequest } | { ok: false; error: string };

export function readRequest(
  structuredContent: unknown,
  isError: boolean,
  errorText: string
): RequestRead {
  const content = asRecord(structuredContent);
  const previewId = str(content.previewId);
  const secrets = (Array.isArray(content.secrets) ? content.secrets : [])
    .filter(isRecord)
    .map((secret) => ({
      key: str(secret.key),
      why: str(secret.why),
      exists: secret.exists === true,
    }))
    .filter((secret) => secret.key !== '');
  if (isError || !previewId || secrets.length === 0) {
    return { ok: false, error: errorText || 'The chat did not say which secrets it needs.' };
  }
  return {
    ok: true,
    request: {
      previewId,
      projectId: str(content.projectId),
      repository: str(content.repository),
      hostLabel: str(content.host) === 'github' ? 'GitHub' : 'Bitbucket',
      environment: str(content.environment) || null,
      secrets,
      stateKey: `renkei-preview:${previewId}`,
      resolved: doneStateOf(content.resolved),
    },
  };
}

/** Where the secrets go, in words: "the repository acme/site" or "the production environment". */
export function destination(request: Pick<SecretsRequest, 'repository' | 'environment'>): string {
  return request.environment
    ? `the ${request.environment} environment of ${request.repository}`
    : `the repository ${request.repository}`;
}

export type SavePlan =
  | { ok: true; args: Record<string, unknown>; names: string[]; skipped: string[] }
  | { ok: false; error: string };

/**
 * What Save sends: the values typed, by name. An empty field is left out
 * (that secret is not set); a field of only spaces is refused rather than
 * saved as a secret nobody meant.
 */
export function planSave(request: SecretsRequest, values: Record<string, string>): SavePlan {
  const secrets: Record<string, string> = {};
  const skipped: string[] = [];
  for (const { key } of request.secrets) {
    const value = values[key] ?? '';
    if (value === '') {
      skipped.push(key);
      continue;
    }
    if (value.trim() === '') return { ok: false, error: `${key} is only spaces.` };
    secrets[key] = value;
  }
  const names = Object.keys(secrets);
  if (names.length === 0) return { ok: false, error: 'Enter at least one value.' };
  return {
    ok: true,
    args: {
      previewId: request.previewId,
      projectId: request.projectId,
      ...(request.environment ? { environment: request.environment } : {}),
      secrets,
    },
    names,
    skipped,
  };
}

export type Outcome = { ok: true; done: DoneState; context: string } | { ok: false; error: string };

/** What a save leaves: the receipt, and the note to the chat — names only. */
export function saveOutcome(
  request: SecretsRequest,
  plan: Extract<SavePlan, { ok: true }>,
  answer: { isError: boolean; text: string }
): Outcome {
  if (answer.isError) return { ok: false, error: answer.text || 'The secrets were not saved.' };
  const where = destination(request);
  const skipped =
    plan.skipped.length > 0 ? ` Left empty, so not set: ${plan.skipped.join(', ')}.` : '';
  return {
    ok: true,
    done: {
      icon: 'sent',
      headline: `Saved ${plan.names.length === 1 ? '1 secret' : `${plan.names.length} secrets`} to ${request.hostLabel}`,
      detail: `${plan.names.join(', ')} — ${where}`,
    },
    context:
      `The person entered values for ${plan.names.join(', ')} on the secrets card; ${request.hostLabel} ` +
      `answered: ${answer.text}${skipped} You never see the values; refer to the secrets by name.`,
  };
}

/** What dismissing the card leaves. */
export function dismissOutcome(request: SecretsRequest): Extract<Outcome, { ok: true }> {
  return {
    ok: true,
    done: { icon: 'cancelled', headline: 'No secrets entered' },
    context: `The person dismissed the secrets card for ${request.secrets
      .map((secret) => secret.key)
      .join(', ')} without entering any value; nothing was saved.`,
  };
}
