/**
 * vendor: delta queries are Graph's incremental-sync protocol. A round
 * starts from an initial collection URL or a stored deltaLink, pages
 * through `@odata.nextLink` continuations, and ends on the
 * `@odata.deltaLink` that names the state token for the next round. The
 * links are absolute, opaque URLs: they must be followed verbatim, never
 * rebuilt, which is why graphRequest passes absolute https URLs through
 * untouched.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { AuthedFetch } from '@renkei/delegate-client';
import { graphRequest } from './client';
import { isRecord } from '@renkei/guards';

export type DeltaKind = 'mail-inbox' | 'calendar' | 'todo' | 'drive';

export interface InitialDeltaOptions {
  /** vendor: required for 'todo'. Graph has no delta over all lists at once. */
  listId?: string;
  /** invariant: the calendar window's start; defaults to 30 days ago. */
  windowStart?: Date;
  /** invariant: the calendar window's end; defaults to 180 days ahead. */
  windowEnd?: Date;
  /** vendor: required for 'drive'. Delta is always scoped to one drive. */
  driveId?: string;
}

/**
 * why: what a drive delta round needs to decide whether a document changed,
 * and to describe it, without a second call per item.
 *
 * vendor: `cTag` changes only when content changes, while `eTag` also bumps
 * on a rename or a metadata edit. Skipping on cTag is what stops a rename
 * from re-downloading and re-embedding a file.
 */
const DRIVE_DELTA_SELECT = [
  'id',
  'name',
  'size',
  'file',
  'folder',
  'package',
  'root',
  'deleted',
  'cTag',
  'eTag',
  'lastModifiedDateTime',
  'webUrl',
  'parentReference',
].join(',');

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * invariant: opens a brand-new delta series. Later rounds start from the
 * previous round's deltaLink instead.
 */
export function initialDeltaUrl(kind: DeltaKind, opts?: InitialDeltaOptions): string {
  switch (kind) {
    case 'mail-inbox':
      return "/me/mailFolders('inbox')/messages/delta";
    case 'calendar': {
      // vendor: calendarView/delta requires a bounded window. Recurring events
      // are expanded into occurrences, which is only finite over a closed range.
      const start = opts?.windowStart ?? new Date(Date.now() - 30 * DAY_MS);
      const end = opts?.windowEnd ?? new Date(Date.now() + 180 * DAY_MS);
      const query = new URLSearchParams({
        startDateTime: start.toISOString(),
        endDateTime: end.toISOString(),
      });
      return `/me/calendarView/delta?${query}`;
    }
    case 'todo': {
      if (!opts?.listId) {
        throw new Error('initialDeltaUrl: todo requires a listId');
      }
      return `/me/todo/lists/${encodeURIComponent(opts.listId)}/tasks/delta`;
    }
    case 'drive': {
      if (!opts?.driveId) {
        throw new Error('initialDeltaUrl: drive requires a driveId');
      }
      // why: not `?token=latest`. A new watch exists to index what is already in
      // the library, and token=latest would start from now and silently index
      // only future edits.
      return `/drives/${encodeURIComponent(opts.driveId)}/root/delta?$select=${DRIVE_DELTA_SELECT}`;
    }
  }
}

/** why: more pages than this in one round means something is wrong upstream. */
const MAX_DELTA_PAGES = 50;

/**
 * vendor: `Prefer: odata.maxpagesize` is honored per request, so it also
 * thins a series already mid-flight on a $skiptoken.
 *
 * why: unbounded, Graph serves pages of full message bodies. One heavy page
 * blew the client timeout on every retry (the skiptoken pins retries to the
 * same page), wedging the inbox delta permanently.
 */
const DELTA_PAGE_SIZE = 25;

/**
 * why: delta pages are background sync and legitimately slow. A page of
 * full mail bodies is worth waiting for, because failing just re-pays the
 * same latency on the retry. Distinct from the client's 15s interactive
 * default.
 */
const DELTA_TIMEOUT_MS = 60_000;

/**
 * invariant: a round returns the cursor for the next one. When Graph closed
 * the round it is the deltaLink. When the page cap tripped first it is the
 * unfollowed nextLink, resumable exactly like a deltaLink, so the caller
 * continues next round instead of restarting the series (which, on a
 * resource with more items than one round covers, would re-fetch the same
 * head forever). Both null means Graph produced neither; only then should
 * the caller restart from an initial URL.
 */
export interface DeltaRoundOptions {
  /**
   * why: defaults to MAX_DELTA_PAGES. Drives pass a smaller value so one
   * large library cannot monopolise a sweep pass. The unfollowed nextLink is
   * persisted as the cursor, so the next round simply continues.
   */
  maxPages?: number;
}

export async function runDeltaRound(
  auth: AuthedFetch,
  startUrl: string,
  options?: DeltaRoundOptions
): Promise<
  Result<{ items: unknown[]; deltaLink: string | null; nextLink: string | null }, 'GRAPH_API_ERROR'>
> {
  const items: unknown[] = [];
  let url: string | null = startUrl;
  let deltaLink: string | null = null;
  const maxPages = options?.maxPages ?? MAX_DELTA_PAGES;

  for (let page = 0; page < maxPages && url !== null; page += 1) {
    const result: Result<unknown, 'GRAPH_API_ERROR'> = await graphRequest(auth, url, {
      // vendor: mail bodies come back as HTML by default; text keeps the index
      // clean. Graph ignores unknown Prefer tokens, so this is inert on the drive
      // and to-do resources.
      headers: {
        Prefer: `outlook.body-content-type="text", odata.maxpagesize=${DELTA_PAGE_SIZE}`,
      },
      timeoutMs: DELTA_TIMEOUT_MS,
    });
    if (!result.ok) return result;

    const body = result.val;
    if (!isRecord(body)) {
      return err('GRAPH_API_ERROR' as const, { message: 'delta response was not an object' });
    }

    if (Array.isArray(body.value)) items.push(...body.value);

    const next = body['@odata.nextLink'];
    const delta = body['@odata.deltaLink'];
    if (typeof delta === 'string' && delta) {
      deltaLink = delta;
      url = null;
    } else if (typeof next === 'string' && next) {
      url = next;
    } else {
      url = null;
    }
  }

  return ok({ items, deltaLink, nextLink: deltaLink === null ? url : null });
}
