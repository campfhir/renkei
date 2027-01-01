'use server';

import type { FilterExpr, LogRow } from '@campfhir/bored-logs';
import { getDataStore } from '@renkei/db';
import { getSessionForArea } from '@/lib/session';
import { buildLogQueryOptions } from '@/lib/log-query';
import { resolveLogCipher } from '@/lib/log-encryption';
import { NO_LOWER_BOUND } from './window';

/** What the caller may see, resolved from their session rather than the request. */
export interface LogScope {
  role: 'renkei-operator' | 'renkei-user';
  /** The Jira account the logs are narrowed to, or null for tenant-wide. */
  accountId: string | null;
}

/** The controls the viewer sends back on every change. */
export interface LogSearch {
  expr: FilterExpr | null;
  levels: string[];
  start: string | null;
  end: string | null;
  sort: 'asc' | 'desc';
  /** Operators only: narrow to one account. Ignored for everyone else. */
  accountId?: string | null;
}

export interface LogSearchResult {
  logs: LogRow[];
  scope: LogScope | null;
  error: string | null;
  /**
   * The cookie is present — the proxy let the request through — but it names no
   * live session. Distinguished from other failures because the answer is to
   * re-authenticate, and nothing else here can offer that.
   */
  signedOut?: boolean;
}

const EMPTY_SEARCH: LogSearch = { expr: null, levels: [], start: null, end: null, sort: 'desc' };

/**
 * Read this tenant's logs.
 *
 * Server functions are reachable by direct POST, not just through the UI, so
 * the session — and with it the role and the account the caller is allowed to
 * see — is resolved here on every call. `tenantId` arriving from the client is
 * safe because the session cookie is per-tenant: it only names which cookie to
 * read, and produces no session for a tenant the caller has not signed into.
 */
export async function searchLogs(search: LogSearch = EMPTY_SEARCH): Promise<LogSearchResult> {
  const session = await getSessionForArea('activity');
  if (!session) {
    return { logs: [], scope: null, error: 'Sign in to view activity', signedOut: true };
  }

  const roles = new Set(session.roles);
  const isOperator = roles.has('renkei-operator');
  if (!isOperator && !roles.has('renkei-user')) {
    return { logs: [], scope: null, error: 'Your account has no role in this tenant' };
  }
  const role = isOperator ? 'renkei-operator' : 'renkei-user';

  const store = getDataStore();

  // This caller's own Jira account, via the grant they personally connected.
  // Keyed on subject rather than "first grant in the tenant", which would have
  // shown one user another user's activity.
  let ownAccountId: string | null;
  try {
    ownAccountId = await store.personalAccount.providerAccountId(session.subject, 'atlassian');
  } catch {
    return { logs: [], scope: null, error: 'Database unavailable' };
  }

  // Operators may look at one account or the whole tenant. Everyone else is
  // pinned to their own account, and without a grant there is no account to pin
  // to — falling through would widen the query to the entire tenant.
  const accountId = isOperator ? (search.accountId ?? null) : ownAccountId;
  const scope: LogScope = { role, accountId };

  // Everyone else also sees the lines the app wrote on their behalf, tagged
  // with their own subject, so a failed upload or OCR read shows here with or
  // without a Jira grant.
  const owner = isOperator
    ? (accountId ?? undefined)
    : { accountId: ownAccountId, subject: session.subject };

  // With decrypt configured, secure()-stored attributes (failed-request
  // payloads) come back as plaintext in the detail view.
  const cipherResult = resolveLogCipher();
  const cipher = cipherResult.state === 'on' ? cipherResult.cipher : undefined;
  let logs: LogRow[];
  try {
    logs = await store.activityLogs.search(
      buildLogQueryOptions(search.expr, owner, {
        levels: search.levels,
        // Without a start the adapter substitutes yesterday, which is not what an
        // empty date picker says. A cleared range means every record.
        start: search.start ?? NO_LOWER_BOUND,
        end: search.end,
        sort: search.sort,
      }),
      cipher ? { encrypt: cipher.encrypt, decrypt: cipher.decrypt } : undefined
    );
  } catch (error) {
    return {
      logs: [],
      scope,
      error: (error instanceof Error && error.message) || 'Failed to query logs',
    };
  }

  return { logs: await resolveUserNames(logs), scope, error: null };
}

/**
 * Fill the User column for rows that carry an identity key but no name.
 * Most log lines record `subject` (OIDC) or `accountId` (provider) — the
 * durable names live in the identities spine and the grant rows, so two
 * batched lookups resolve every distinct key on the page. Rows that already
 * carry a displayName keep it; unresolvable keys stay blank rather than
 * showing an opaque id as if it were a person.
 */
async function resolveUserNames(logs: LogRow[]): Promise<LogRow[]> {
  const subjects = new Set<string>();
  const accountIds = new Set<string>();
  for (const log of logs) {
    if (typeof log.meta.displayName === 'string' && log.meta.displayName) continue;
    if (typeof log.meta.subject === 'string' && log.meta.subject) subjects.add(log.meta.subject);
    else if (typeof log.meta.accountId === 'string' && log.meta.accountId) {
      accountIds.add(log.meta.accountId);
    }
  }
  if (subjects.size === 0 && accountIds.size === 0) return logs;

  const store = getDataStore();
  const [identityRows, grantRows] = await Promise.all([
    subjects.size > 0 ? store.identities.listBySubjects([...subjects]) : Promise.resolve([]),
    accountIds.size > 0
      ? store.activityLogs.grantNamesByAccountIds([...accountIds])
      : Promise.resolve([]),
  ]);

  const bySubject = new Map(identityRows.map((row) => [row.subject, row.displayName ?? row.email]));
  const byAccount = new Map(grantRows.map((row) => [row.providerAccountId, row.displayName]));

  return logs.map((log) => {
    if (typeof log.meta.displayName === 'string' && log.meta.displayName) return log;
    const subject = typeof log.meta.subject === 'string' ? log.meta.subject : null;
    const accountId = typeof log.meta.accountId === 'string' ? log.meta.accountId : null;
    const resolved =
      (subject ? bySubject.get(subject) : null) ?? (accountId ? byAccount.get(accountId) : null);
    if (!resolved) return log;
    return { ...log, meta: { ...log.meta, displayName: resolved } };
  });
}
