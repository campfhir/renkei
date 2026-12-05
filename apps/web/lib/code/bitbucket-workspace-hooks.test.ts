import type { BitbucketAuth } from '@/lib/mcp-tools/bitbucket/bitbucket-auth';
import {
  bitbucketWebhookUrl,
  hookToHere,
  listWorkspaceHooks,
  registerWorkspaceHook,
} from './bitbucket-workspace-hooks';

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));

const ORIGIN = 'https://renkei.example.com';
const URL_HERE = `${ORIGIN}/api/webhooks/bitbucket`;
const EVENTS = [
  'repo:commit_status_updated',
  'pullrequest:approved',
  'pullrequest:changes_request_created',
];
const COMPLETE = { uuid: '{hook-1}', url: URL_HERE, active: true, events: EVENTS };

interface Call {
  path: string;
  method: string;
  json: unknown;
}

/** Bitbucket, answered from a table of path → [status, body]. */
function bitbucket(answers: Record<string, [number, unknown]>): {
  auth: BitbucketAuth;
  calls: Call[];
} {
  const calls: Call[] = [];
  const auth: BitbucketAuth = {
    kind: 'oauth',
    async fetch(_scopes, path, init) {
      const method = init?.method ?? 'GET';
      calls.push({ path, method, json: init?.json });
      const [status, body] = answers[`${method} ${path}`] ?? [
        404,
        { error: { message: 'Not found' } },
      ];
      return new Response(JSON.stringify(body), { status });
    },
  };
  return { auth, calls };
}

const workspaces = (...rows: { slug: string; administrator: boolean }[]) => ({
  values: rows.map(({ slug, administrator }) => ({
    administrator,
    workspace: { slug, name: slug.toUpperCase() },
  })),
});

describe('hookToHere', () => {
  it('finds the webhook delivering to this deployment among others', () => {
    const hooks = [{ uuid: '{other}', url: 'https://ci.example.com/hook' }, COMPLETE];
    expect(hookToHere(hooks, URL_HERE)).toEqual({ uid: '{hook-1}', complete: true });
    expect(hookToHere([hooks[0]], URL_HERE)).toBeNull();
  });

  it('counts one added by hand with ?secret= in its address', () => {
    expect(hookToHere([{ ...COMPLETE, url: `${URL_HERE}?secret=abc` }], URL_HERE)?.uid).toBe(
      '{hook-1}'
    );
  });

  it('is incomplete when switched off or missing an event Renkei queues', () => {
    expect(hookToHere([{ ...COMPLETE, active: false }], URL_HERE)?.complete).toBe(false);
    expect(hookToHere([{ ...COMPLETE, events: ['repo:push'] }], URL_HERE)?.complete).toBe(false);
  });
});

describe('listWorkspaceHooks', () => {
  it('says where each workspace stands, without reading one the person does not administer', async () => {
    const { auth, calls } = bitbucket({
      'GET /user/workspaces?pagelen=50': [
        200,
        workspaces(
          { slug: 'done', administrator: true },
          { slug: 'stale', administrator: true },
          { slug: 'none', administrator: true },
          { slug: 'guest', administrator: false },
          { slug: 'refused', administrator: true }
        ),
      ],
      'GET /workspaces/done/hooks?pagelen=100': [200, { values: [COMPLETE] }],
      'GET /workspaces/stale/hooks?pagelen=100': [
        200,
        { values: [{ ...COMPLETE, active: false }] },
      ],
      'GET /workspaces/none/hooks?pagelen=100': [200, { values: [] }],
      'GET /workspaces/refused/hooks?pagelen=100': [403, { error: { message: 'Forbidden' } }],
    });
    const listed = await listWorkspaceHooks(auth, ORIGIN);
    expect(listed.ok && listed.workspaces.map((workspace) => workspace.status)).toEqual([
      'registered',
      'outdated',
      'missing',
      'not-admin',
      'unreadable',
    ]);
    expect(calls.some((call) => call.path.includes('/guest/'))).toBe(false);
  });
});

describe('registerWorkspaceHook', () => {
  it('creates the webhook with the address, the events and the secret', async () => {
    const { auth, calls } = bitbucket({
      'GET /workspaces/acme/hooks?pagelen=100': [200, { values: [] }],
      'POST /workspaces/acme/hooks': [201, COMPLETE],
    });
    expect(await registerWorkspaceHook(auth, 'acme', ORIGIN, 's3cret')).toEqual({
      ok: true,
      created: true,
    });
    expect(calls[1].json).toMatchObject({
      url: bitbucketWebhookUrl(ORIGIN),
      active: true,
      secret: 's3cret',
      events: EVENTS,
    });
  });

  it('updates the one already there instead of adding a second', async () => {
    const { auth, calls } = bitbucket({
      'GET /workspaces/acme/hooks?pagelen=100': [
        200,
        { values: [{ ...COMPLETE, url: `${URL_HERE}?secret=old`, active: false }] },
      ],
      'PUT /workspaces/acme/hooks/%7Bhook-1%7D': [200, COMPLETE],
    });
    expect(await registerWorkspaceHook(auth, 'acme', ORIGIN, 's3cret')).toEqual({
      ok: true,
      created: false,
    });
    expect(calls[1]).toMatchObject({ method: 'PUT', json: { url: URL_HERE, secret: 's3cret' } });
  });

  it('reports Bitbucket’s refusal and writes nothing', async () => {
    const { auth, calls } = bitbucket({
      'GET /workspaces/acme/hooks?pagelen=100': [403, { error: { message: 'Forbidden' } }],
    });
    const result = await registerWorkspaceHook(auth, 'acme', ORIGIN, 's3cret');
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });
});
