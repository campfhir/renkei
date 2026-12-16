/**
 * why: asking Atlassian for a batch of items with the requesting user's own
 * credential returns only the ones that user can see, so the response is the
 * permission answer and no permission model is interpreted here. One call
 * per batch rather than one per item (connector data contract item #5;
 * RENKEI.md Decision #18).
 *
 * invariant: everything unresolvable denies (no grant for that user, an API
 * failure, a malformed ref), per the gate's default-deny contract. A
 * transport failure and a permission denial both deny, but only the former
 * is worth retrying, which is why atlassianFetch surfaces the status.
 */

import type { AccessVerifier, SourceRef, VerifyContext } from '@renkei/gates';
import { ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { AuthedFetch } from '@renkei/delegate-client';
import { atlassianFetch, listOf, rec, str } from './client';

export interface AtlassianCredentialLookup {
  /**
   * invariant: null (no usable grant) denies every ref in the batch. A user
   * with no Confluence connection cannot be shown Confluence content on the
   * strength of the index alone.
   */
  (userEmail: string): Promise<{ auth: AuthedFetch; cloudId: string } | null>;
}

/** example: `PROJ-123#0001`, the issue key with its chunk suffix. */
export function jiraRefId(issueKey: string): string {
  return issueKey;
}

/** example: `12345#0001`, the page id with its chunk suffix. */
export function confluenceRefId(pageId: string): string {
  return pageId;
}

function baseIdOf(refId: string): string {
  const hash = refId.indexOf('#');
  return hash > 0 ? refId.slice(0, hash) : refId;
}

/** why: many chunks routinely share one document. */
function distinctIds(refs: readonly SourceRef[]): string[] {
  return [...new Set(refs.map((ref) => baseIdOf(ref.refId)).filter(Boolean))];
}

function allowRefsFor(refs: readonly SourceRef[], visible: ReadonlySet<string>): SourceRef[] {
  return refs
    .filter((ref) => visible.has(baseIdOf(ref.refId)))
    .map((ref) => ({ provider: ref.provider, refId: ref.refId }));
}

/** why: a huge candidate set would otherwise build a JQL clause the API refuses. */
const BATCH_SIZE = 50;

function chunked<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

export function createJiraAccessVerifier(lookup: AtlassianCredentialLookup): AccessVerifier {
  return {
    provider: 'jira',
    async verifyAccess(
      userEmail: string,
      refs: readonly SourceRef[],
      context?: VerifyContext
    ): Promise<Result<SourceRef[], 'VERIFICATION_FAILED'>> {
      const keys = distinctIds(refs);
      if (keys.length === 0) return ok([]);

      const credential = await lookup(userEmail).catch((error: unknown) => {
        context?.log?.warn('jira access check could not resolve a credential: {error}', {
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      });
      if (!credential) return ok([]);

      const visible = new Set<string>();
      for (const batch of chunked(keys, BATCH_SIZE)) {
        // vendor: `key IN (...)` returns only issues this token can read, so the
        // response is the permission answer and Jira's permission scheme is
        // never evaluated here.
        const jql = `key IN (${batch.map((key) => `"${key.replace(/"/g, '')}"`).join(',')})`;
        const response = await atlassianFetch({
          product: 'jira',
          cloudId: credential.cloudId,
          auth: credential.auth,
          path: '/rest/api/3/search/jql',
          method: 'POST',
          json: { jql, fields: ['key'], maxResults: batch.length },
          // why: a person is waiting on this. It runs inside the retrieval gate's
          // budget, and anything unverified when that expires is withheld.
          lane: 'interactive',
        });
        // why: not `return err(...)`. A failed batch leaves its ids unverified,
        // hence denied, but one broken batch must not deny the batches that did
        // answer.
        if (!response.ok) {
          context?.log?.warn('jira access check batch failed ({status}): {error}', {
            status: response.status,
            error: response.error.slice(0, 300),
            refs: batch.length,
          });
          continue;
        }
        for (const issue of listOf(response.body, 'issues')) {
          const key = str(issue.key);
          if (key) visible.add(key);
        }
      }

      return ok(allowRefsFor(refs, visible));
    },
  };
}

export function createConfluenceAccessVerifier(lookup: AtlassianCredentialLookup): AccessVerifier {
  return {
    provider: 'confluence',
    async verifyAccess(
      userEmail: string,
      refs: readonly SourceRef[],
      context?: VerifyContext
    ): Promise<Result<SourceRef[], 'VERIFICATION_FAILED'>> {
      const ids = distinctIds(refs);
      if (ids.length === 0) return ok([]);

      const credential = await lookup(userEmail).catch((error: unknown) => {
        context?.log?.warn('confluence access check could not resolve a credential: {error}', {
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      });
      if (!credential) return ok([]);

      const visible = new Set<string>();
      for (const batch of chunked(ids, BATCH_SIZE)) {
        // vendor: the multi-id filter returns only pages this token can read.
        const query = batch.map((id) => `id=${encodeURIComponent(id)}`).join('&');
        const response = await atlassianFetch({
          product: 'confluence',
          cloudId: credential.cloudId,
          auth: credential.auth,
          path: `/wiki/api/v2/pages?${query}&limit=${batch.length}`,
          lane: 'interactive',
        });
        if (!response.ok) {
          context?.log?.warn('confluence access check batch failed ({status}): {error}', {
            status: response.status,
            error: response.error.slice(0, 300),
            refs: batch.length,
          });
          continue;
        }
        for (const page of listOf(response.body, 'results')) {
          const id = str(page.id) || String(rec(page).id ?? '');
          if (id) visible.add(id);
        }
      }

      return ok(allowRefsFor(refs, visible));
    },
  };
}
