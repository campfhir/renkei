/**
 * why: everything DB-shaped lives here so `pipeline.ts` stays a pure function
 * fixtures can exercise directly.
 */

import { createHash } from 'node:crypto';
import type { EmbeddingProvider } from '@renkei/knowledge';
import { sanitizeEmail } from './pipeline';
import { stripTags } from './normalize';
import { listClassifierRules } from './persistence/rules';
import { listActiveTemplates } from './persistence/templates';
import { hasRecentDuplicate, recordClassification } from './persistence/log';
import { hasNearDuplicateChunk } from './persistence/similarity';
import { listActiveCleanerScripts, recordCleanerScriptError } from './persistence/scripts';
import { runCleanerScript } from './scripts/run';
import type { CleanerScriptInput as CleanerScriptRunInput, CleanerScriptKind } from './scripts/run';
import type { MessageOverride, RawEmail, SanitizeResult } from './types';

/**
 * invariant: how long an exact duplicate of a cleaned message is remembered before it may
 * be indexed again.
 */
const DUPLICATE_LOOKBACK_DAYS = 30;

function hashContent(content: string): string {
  return createHash('sha256')
    .update(content.replace(/\s+/g, ' ').trim().toLowerCase())
    .digest('hex');
}

function excerptOf(raw: RawEmail): string {
  const snippet = stripTags(raw.body.content, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
  return `Subject: ${raw.subject}\nFrom: ${raw.fromName} <${raw.fromAddress}>\n\n${snippet}`.slice(
    0,
    1000
  );
}

export interface SanitizeForTenantOptions {
  provider: string;
  refId: string;
  /**
   * security: the mailbox owner's identity, the only scope any later read of this message's
   * log row will use.
   */
  ownerUpn: string;
  /**
   * why: the connector account/grant id, when the connector has one, lets an override
   * re-resolve access later without a reverse lookup by identity.
   */
  accountId?: string | null;
  raw: RawEmail;
  override?: MessageOverride;
  /**
   * why: exact-hash dedup misses recurring automated notifications that repeat
   * almost verbatim but are never byte-identical (a timestamp or a name
   * differs). When supplied, a near-duplicate check by embedding cosine
   * similarity runs after the exact-hash check passes.
   *
   * invariant: omitted, or on a failed embed call, dedup is exact-hash only.
   */
  embedder?: EmbeddingProvider;
}

/**
 * invariant: the header (Subject/From/When, the first paragraph) is held back:
 * scripts transform the body, not the metadata the index relies on. A script
 * failure is recorded on the script's own row and the text passes through
 * unchanged. A broken script is a visible no-op, never a lost message.
 *
 * why: shared by mail and by the calendar/task path, because the risky part
 * (sandbox, header split, failure-is-a-no-op) is identical and must not drift
 * between two copies. Only which scripts are selected and what fields the
 * guest is handed differ.
 */
async function runScriptsOver(
  kind: CleanerScriptKind,
  content: string,
  fields: Omit<CleanerScriptRunInput, 'text' | 'kind'>
): Promise<string> {
  const scriptsResult = await listActiveCleanerScripts(kind);
  if (!scriptsResult.ok || scriptsResult.val.length === 0) return content;

  const separator = content.indexOf('\n\n');
  const header = separator >= 0 ? content.slice(0, separator) : '';
  let body = separator >= 0 ? content.slice(separator + 2) : content;

  for (const script of scriptsResult.val) {
    // why: compiled, never script: the source may be TypeScript, which QuickJS
    // cannot parse. For plain-JS rows the two are the same string.
    const run = await runCleanerScript(script.compiled, { ...fields, text: body, kind });
    if (run.ok) {
      body = run.val;
      if (script.lastError) await recordCleanerScriptError(script.id, null);
    } else {
      await recordCleanerScriptError(script.id, `${run.err.type}: ${run.detail ?? ''}`.trim());
    }
  }
  return header ? `${header}\n\n${body}` : body;
}

async function applyCleanerScripts(
  options: SanitizeForTenantOptions,
  content: string
): Promise<string> {
  return runScriptsOver('msg', content, {
    subject: options.raw.subject,
    fromAddress: options.raw.fromAddress,
    fromName: options.raw.fromName,
    senderAddress: options.raw.senderAddress ?? null,
    replyToAddress: options.raw.replyToAddress ?? null,
    messageId: options.raw.messageId ?? null,
    receivedAt: options.raw.receivedAt,
  });
}

/**
 * why: deliberately not the whole pipeline. Classification sorts mail into
 * human/notification/marketing and the extraction registry matches a known
 * sender's template. Neither has any meaning for a meeting a colleague
 * scheduled, and running an invite through them would produce a confident
 * category nobody asked for. What an invite shares with mail is the need to
 * strip boilerplate, so that is what it gets.
 */
export async function applyCleanerScriptsToItem(inputs: {
  kind: CleanerScriptKind;
  content: string;
  fields?: Partial<Omit<CleanerScriptRunInput, 'text' | 'kind'>>;
}): Promise<string> {
  return runScriptsOver(inputs.kind, inputs.content, {
    ...inputs.fields,
    subject: inputs.fields?.subject ?? '',
    fromAddress: inputs.fields?.fromAddress ?? '',
    fromName: inputs.fields?.fromName ?? '',
  });
}

/**
 * example: 'alice@x.com/msg/AAA' dedupes within 'alice@x.com/msg/', that
 * mailbox's other mail.
 *
 * why: derived rather than hardcoded so the shape stays whatever the
 * connector's refId builder decides.
 */
function namespaceOf(refId: string): string {
  const lastSlash = refId.lastIndexOf('/');
  return lastSlash > 0 ? refId.slice(0, lastSlash + 1) : refId;
}

function excludedAsDuplicate(result: Extract<SanitizeResult, { action: 'index' }>): SanitizeResult {
  return {
    action: 'excluded',
    reason: 'duplicate',
    category: result.category,
    matchedRuleId: result.matchedRuleId,
    senderKey: result.senderKey,
    needsReview: false,
  };
}

/**
 * why: when the near-duplicate check ran and the message is still being
 * indexed, the vector that check computed comes back too. The content it
 * embeds is exactly what gets ingested, so callers can reuse it instead of
 * paying for a second identical embedding call.
 */
export type TenantSanitizeResult = SanitizeResult & { embedding?: number[] };

export async function sanitizeEmailForTenant(
  options: SanitizeForTenantOptions
): Promise<TenantSanitizeResult> {
  const [rulesResult, templatesResult] = await Promise.all([
    listClassifierRules(),
    listActiveTemplates(),
  ]);
  const rules = rulesResult.ok ? rulesResult.val : [];
  const templates = templatesResult.ok ? templatesResult.val : new Map();

  let result: TenantSanitizeResult = sanitizeEmail({
    rules,
    templates,
    raw: options.raw,
    override: options.override,
  });

  // invariant: tenant cleaner scripts run over the cleaned body, never the
  // header, and before hashing: dedup must see the content that will be
  // indexed. Every failure is a recorded no-op; a broken script never eats a
  // message.
  if (result.action === 'index') {
    result = { ...result, content: await applyCleanerScripts(options, result.content) };
  }

  let contentHash: string | null = null;
  if (result.action === 'index') {
    contentHash = hashContent(result.content);
    const dupResult = await hasRecentDuplicate(contentHash, DUPLICATE_LOOKBACK_DAYS, {
      ownerUpn: options.ownerUpn,
      refId: options.refId,
    });
    if (dupResult.ok && dupResult.val) {
      result = excludedAsDuplicate(result);
    } else if (options.embedder) {
      // why: not byte-identical to anything recent, so check whether it's a
      // near-duplicate (a recurring notification that varies only in a
      // timestamp/name) before paying to index it as if it were new.
      const embedded = await options.embedder.embed([result.content]);
      if (embedded.ok && embedded.val[0]) {
        const nearDupResult = await hasNearDuplicateChunk(embedded.val[0], {
          refId: options.refId,
          refIdPrefix: namespaceOf(options.refId),
        });
        if (nearDupResult.ok && nearDupResult.val) {
          result = excludedAsDuplicate(result);
        } else {
          result = { ...result, embedding: embedded.val[0] };
        }
      }
    }
  }

  await recordClassification({
    provider: options.provider,
    refId: options.refId,
    ownerUpn: options.ownerUpn,
    accountId: options.accountId ?? null,
    result,
    contentHash,
    excerpt: excerptOf(options.raw),
  });

  return result;
}
