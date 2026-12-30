/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The SharePoint half of the watch routes, against a stubbed Graph.
 *
 * Two of these guard traps that a passing build would not catch, because
 * both fail by doing nothing rather than by erroring:
 *
 *   - A library is named by (site, driveId) and the pair is checked against
 *     each other. Accepting a bare driveId would store an unvalidated,
 *     unlabelled watch that fails silently in the background forever — the
 *     thing confluence/watches.ts resolves spaces to avoid.
 *   - Re-index has to discard SharePoint's QUEUED work, which is
 *     `ingest.document` with the scope at the payload's top level. Jira and
 *     Confluence use `ingest.object` with the scope under `metadata`, and
 *     matching that shape here finds nothing, reports zero discarded, and
 *     lets the backlog rebuild everything the purge just deleted.
 */

jest.mock('@/lib/session', () => ({
  getSessionFromRequest: jest.fn(async () => ({ subject: 'subject-1' })),
}));
jest.mock('@/lib/get-origin', () => ({
  getOrigin: jest.fn(async () => ({ ok: true, val: 'https://renkei.example.com' })),
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));
// The delegate holds the Microsoft grant: it describes the account the
// watch records, and its fetcher is what the route sends Graph calls
// through — here, straight to the stubbed global fetch below.
jest.mock('@renkei/delegate-client', () => {
  const actual =
    jest.requireActual<typeof import('@renkei/delegate-client')>('@renkei/delegate-client');
  return {
    ...actual,
    delegateGrants: () => ({
      describe: jest.fn(async () => ({ ok: true, val: { accountId: 'acct-1', metadata: {} } })),
    }),
    grantFetch: (ref: Parameters<typeof actual.grantKeyOf>[0]) =>
      actual.authedFetch((url, init) => fetch(url, init), actual.grantKeyOf(ref)),
  };
});
jest.mock('@renkei/provider-grants', () => ({
  MICROSOFT: 'microsoft',
  ATLASSIAN: 'atlassian',
  ATLASSIAN_CONFLUENCE: 'atlassian-confluence',
}));
const upsertWatch = jest.fn(async () => ({ ok: true, created: true }));
jest.mock('@/lib/mcp-tools/content-watches', () => ({
  upsertWatch: (...args: unknown[]) => upsertWatch(...(args as [])),
  disableWatch: jest.fn(async () => ({ ok: true, found: true })),
  listWatches: jest.fn(async () => ({ ok: true, watches: [] })),
}));

const discardPending = jest.fn(async () => ({ ok: true, val: 4 }));
jest.mock('@renkei/queue', () => ({
  embeddingJobsQueue: () => ({ purger: { discardPending } }),
}));
jest.mock('@renkei/knowledge', () => ({
  deleteChunksByMetadata: jest.fn(async () => ({ ok: true, val: 12 })),
}));

import { NextRequest } from 'next/server';
import { useTestDataStore } from '@renkei/db/testing';
import { POST as postWatch } from './route';
import { GET as getOptions } from './options/route';
import { POST as postReindex } from './reindex/route';

interface Route {
  match: string;
  body?: unknown;
  status?: number;
}

let routes: Route[] = [];
let requests: string[] = [];

beforeEach(() => {
  jest.clearAllMocks();
  routes = [];
  requests = [];
  global.fetch = jest.fn(async (input: unknown) => {
    const url = String(input);
    requests.push(url);
    const route = routes.find((candidate) => url.includes(candidate.match));
    if (!route) return new Response(JSON.stringify({ error: 'no stub' }), { status: 404 });
    return new Response(route.body === undefined ? '' : JSON.stringify(route.body), {
      status: route.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;
});

function postRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// The '?' matters: '/sites/site-1' alone is also a prefix of the site's
// /drives URL, so the site stub would answer the library listing too.
const SITE = { match: '/sites/site-1?', body: { id: 'site-1', displayName: 'Eng' } };
const DRIVES = {
  match: '/drives',
  body: {
    value: [
      { id: 'drive-1', name: 'Documents', webUrl: 'https://x/docs' },
      { id: 'drive-2', name: 'Policies', webUrl: 'https://x/pol' },
    ],
  },
};

describe('POST /watches — sharepoint', () => {
  it('stores the drive keyed and labelled from the site that lists it', async () => {
    routes = [SITE, DRIVES];

    const response = await postWatch(
      postRequest('https://renkei.example.com/api/watches', {
        provider: 'sharepoint',
        site: 'site-1',
        scopeKey: 'drive-2',
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      created: true,
      scopeKey: 'drive-2',
      label: 'Eng / Policies',
    });
    // scope_type 'drive', and the account whose grant the worker will poll
    // with — taken from the same grant the delegate fetched with.
    expect(upsertWatch).toHaveBeenCalledWith(
      { subject: 'subject-1', accountId: 'acct-1' },
      'sharepoint',
      'drive',
      'drive-2',
      'Eng / Policies'
    );
  });

  it('refuses a drive the site does not list', async () => {
    // Otherwise a mistyped or stale driveId becomes a watch that polls
    // nothing, forever, with no label to show for it.
    routes = [SITE, DRIVES];

    const response = await postWatch(
      postRequest('https://renkei.example.com/api/watches', {
        provider: 'sharepoint',
        site: 'site-1',
        scopeKey: 'drive-from-another-site',
      })
    );

    expect(response.status).toBe(400);
    expect(upsertWatch).not.toHaveBeenCalled();
  });

  it('refuses a library named without its site', async () => {
    const response = await postWatch(
      postRequest('https://renkei.example.com/api/watches', {
        provider: 'sharepoint',
        scopeKey: 'drive-2',
      })
    );

    expect(response.status).toBe(400);
    expect(upsertWatch).not.toHaveBeenCalled();
  });
});

describe('POST /watches — onedrive', () => {
  const onedrive = () =>
    postWatch(
      postRequest('https://renkei.example.com/api/watches', {
        provider: 'sharepoint',
        onedrive: true,
      })
    );

  it('watches the drive Graph names as the person’s own, as a drive, and says it is a OneDrive', async () => {
    routes = [{ match: '/me/drive?', body: { id: 'drive-ada', driveType: 'business' } }];

    const response = await onedrive();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      created: true,
      scopeKey: 'drive-ada',
      label: 'OneDrive',
    });
    expect(upsertWatch).toHaveBeenCalledWith(
      { subject: 'subject-1', accountId: 'acct-1' },
      'sharepoint',
      'drive',
      'drive-ada',
      'OneDrive',
      'business'
    );
    // Nothing of SharePoint's is asked: no site, no library listing.
    expect(requests.some((url) => url.includes('/sites'))).toBe(false);
  });

  it('nothing is watched when Graph refuses the drive', async () => {
    routes = [{ match: '/me/drive?', status: 403, body: { error: { code: 'accessDenied' } } }];

    const response = await onedrive();

    expect(response.status).toBe(400);
    expect(upsertWatch).not.toHaveBeenCalled();
  });
});

describe('GET /watches/options — sharepoint', () => {
  it('opens on the sites the user follows, with no search term', async () => {
    routes = [
      {
        match: '/me/followedSites',
        body: { value: [{ id: 'site-1', displayName: 'Eng', webUrl: 'https://x/eng' }] },
      },
    ];

    const response = await getOptions(
      new NextRequest('https://renkei.example.com/api/watches/options?provider=sharepoint')
    );

    await expect(response.json()).resolves.toEqual({
      sites: [{ id: 'site-1', name: 'Eng', webUrl: 'https://x/eng' }],
    });
  });

  it('searches sites when given a query', async () => {
    routes = [{ match: '/sites?search=', body: { value: [] } }];

    await getOptions(
      new NextRequest(
        'https://renkei.example.com/api/watches/options?provider=sharepoint&q=policies'
      )
    );

    expect(requests[0]).toContain('/sites?search=policies');
  });

  it('lists a site’s libraries keyed by driveId — what a watch stores', async () => {
    routes = [SITE, DRIVES];

    const response = await getOptions(
      new NextRequest(
        'https://renkei.example.com/api/watches/options?provider=sharepoint&site=site-1'
      )
    );

    await expect(response.json()).resolves.toMatchObject({
      siteId: 'site-1',
      siteName: 'Eng',
      options: [
        { key: 'drive-1', label: 'Documents' },
        { key: 'drive-2', label: 'Policies' },
      ],
    });
  });
});

describe('POST /watches/reindex — sharepoint', () => {
  const WATCH = '00000000-0000-4000-8000-000000000001';
  const db = useTestDataStore();
  beforeEach(async () => {
    await db.seed({
      content_watches: [
        {
          id: WATCH,
          subject: 'subject-1',
          account_id: 'acct-1',
          provider: 'sharepoint',
          scope_type: 'drive',
          scope_key: 'drive-2',
          scope_label: 'Eng / Documents',
          cursor: 'delta-token',
          total_items: 30,
          last_synced_at: new Date('2026-01-01T00:00:00Z'),
        },
      ],
    });
  });

  it('discards the ingest.document work that would rebuild what it purged', async () => {
    const response = await postReindex(
      postRequest('https://renkei.example.com/api/watches/reindex', {
        provider: 'sharepoint',
        scopeKey: 'drive-2',
      })
    );

    expect(response.status).toBe(200);
    // The message type and the scope path both differ from Jira/Confluence,
    // and a mismatch on either silently discards nothing.
    expect(discardPending).toHaveBeenCalledWith('ingest.document', [
      { path: ['provider'], value: 'sharepoint' },
      { path: ['scopeKey'], value: 'drive-2' },
    ]);
    await expect(response.json()).resolves.toEqual({
      purged: 12,
      discarded: 4,
      label: 'Eng / Documents',
    });
    // The cursor goes last, and with it the tallies: the next sweep re-reads it all.
    expect(
      await db.store.contentWatches.findForSubject('subject-1', 'sharepoint', 'drive-2')
    ).toMatchObject({
      totalItems: 0,
      lastSyncedAt: null,
      syncStatus: 'syncing',
    });
  });

  it("answers 404 for a scope that is not the caller's watch", async () => {
    const response = await postReindex(
      postRequest('https://renkei.example.com/api/watches/reindex', {
        provider: 'sharepoint',
        scopeKey: 'drive-9',
      })
    );
    expect(response.status).toBe(404);
    expect(discardPending).not.toHaveBeenCalled();
  });
});
