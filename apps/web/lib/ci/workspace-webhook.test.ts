import { BITBUCKET_WEBHOOK_EVENTS } from '@/lib/bitbucket-webhook';
import type { BitbucketAccount } from './accounts';
import { forgetRunners } from './runners';
import {
  OWN_CREDENTIALS_NEEDED,
  bitbucketWebhookUrl,
  hookToHere,
  readWorkspaceWebhook,
  registerWorkspaceWebhook,
} from './workspace-webhook';

const ORIGIN = 'https://renkei.example.com';
const URL_HERE = `${ORIGIN}/api/webhooks/bitbucket`;
const API = 'https://api.bitbucket.org/2.0';
const EVENTS = [...BITBUCKET_WEBHOOK_EVENTS];
const COMPLETE = { uuid: '{hook-1}', url: URL_HERE, active: true, events: EVENTS };

const ACCOUNT: BitbucketAccount = {
  workspace: 'acme',
  auth: 'bearer',
  email: '',
  clientId: '',
  token: 'workspace-token',
  webhookSecret: '',
};

interface Call {
  url: string;
  method: string;
  authorization: string | null;
  json: unknown;
}

/** Bitbucket, answered from a table of "METHOD url" → [status, body]. */
function bitbucket(answers: Record<string, [number, unknown]>): Call[] {
  const calls: Call[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      method,
      authorization: headers.get('authorization'),
      json: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const [status, body] = answers[`${method} ${url}`] ?? [404, {}];
    return new Response(JSON.stringify(body), { status });
  });
  return calls;
}

const LIST = `GET ${API}/workspaces/acme/hooks?pagelen=100`;

afterEach(() => {
  jest.restoreAllMocks();
  forgetRunners();
});

describe('hookToHere', () => {
  it('finds the webhook delivering to this deployment among others', () => {
    const hooks = [{ uuid: '{other}', url: 'https://ci.example.com/hook' }, COMPLETE];
    expect(hookToHere(hooks, URL_HERE)).toMatchObject({ uid: '{hook-1}', complete: true });
    expect(hookToHere([hooks[0]], URL_HERE)).toBeNull();
  });

  it('counts one whose address carries a query', () => {
    expect(hookToHere([{ ...COMPLETE, url: `${URL_HERE}?secret=abc` }], URL_HERE)?.uid).toBe(
      '{hook-1}'
    );
  });

  it('is incomplete when switched off or missing an event Renkei queues', () => {
    expect(hookToHere([{ ...COMPLETE, active: false }], URL_HERE)?.complete).toBe(false);
    expect(hookToHere([{ ...COMPLETE, events: ['repo:push'] }], URL_HERE)?.complete).toBe(false);
  });

  it('is incomplete with only the events acted on: the rest of a pull request’s life is asked for too', () => {
    const acted = EVENTS.filter((key) => !key.startsWith('pullrequest:comment_'));
    expect(hookToHere([{ ...COMPLETE, events: acted }], URL_HERE)?.complete).toBe(false);
  });
});

describe('readWorkspaceWebhook', () => {
  it('reads the workspace as the service account and says where it stands', async () => {
    const calls = bitbucket({ [LIST]: [200, { values: [COMPLETE] }] });
    const read = await readWorkspaceWebhook(ACCOUNT, ORIGIN);
    expect(read).toMatchObject({
      workspace: 'acme',
      status: 'registered',
      url: `${ORIGIN}/api/webhooks/bitbucket`,
      hook: { active: true, events: [...BITBUCKET_WEBHOOK_EVENTS] },
    });
    expect(calls[0].authorization).toBe('Bearer workspace-token');
  });

  it('names every event it asks for, the ones acted on marked, in Bitbucket’s words where it gives them', async () => {
    bitbucket({
      [LIST]: [200, { values: [] }],
      [`GET ${API}/hook_events/workspace?pagelen=100`]: [
        200,
        {
          values: [
            { event: 'repo:commit_status_updated', description: 'A build status is updated' },
            { event: 'repo:push', description: 'Not one of ours' },
          ],
        },
      ],
    });
    const read = await readWorkspaceWebhook(ACCOUNT, ORIGIN);
    expect(read.hook).toBeUndefined();
    expect(read.events.map((event) => event.key)).toEqual([...BITBUCKET_WEBHOOK_EVENTS]);
    expect(read.events.find((event) => event.key === 'repo:commit_status_updated')).toEqual({
      key: 'repo:commit_status_updated',
      acted: true,
      description: 'A build status is updated',
    });
    expect(read.events.find((event) => event.key === 'pullrequest:comment_updated')).toEqual({
      key: 'pullrequest:comment_updated',
      acted: false,
      description: '',
    });
  });

  it('is missing with no webhook to here, outdated with a stale one', async () => {
    bitbucket({ [LIST]: [200, { values: [] }] });
    expect((await readWorkspaceWebhook(ACCOUNT, ORIGIN)).status).toBe('missing');
    jest.restoreAllMocks();
    bitbucket({ [LIST]: [200, { values: [{ ...COMPLETE, active: false }] }] });
    expect((await readWorkspaceWebhook(ACCOUNT, ORIGIN)).status).toBe('outdated');
  });

  it('says what the account lacks when Bitbucket refuses the read', async () => {
    bitbucket({ [LIST]: [403, {}] });
    const read = await readWorkspaceWebhook(ACCOUNT, ORIGIN);
    expect(read.status).toBe('unreadable');
    expect(read.reason).toMatch(/Webhooks permission/);
  });

  it('never asks Bitbucket as the connector’s own consumer', async () => {
    const calls = bitbucket({});
    const read = await readWorkspaceWebhook({ ...ACCOUNT, auth: 'connector' }, ORIGIN);
    expect(read).toMatchObject({
      workspace: 'acme',
      status: 'unreadable',
      reason: OWN_CREDENTIALS_NEEDED,
    });
    expect(calls).toHaveLength(0);
  });
});

describe('registerWorkspaceWebhook', () => {
  it('creates the webhook with the address, the events and the secret', async () => {
    const calls = bitbucket({
      [LIST]: [200, { values: [] }],
      [`POST ${API}/workspaces/acme/hooks`]: [201, COMPLETE],
    });
    expect(await registerWorkspaceWebhook(ACCOUNT, ORIGIN, 's3cret')).toEqual({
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
    const calls = bitbucket({
      [LIST]: [200, { values: [{ ...COMPLETE, url: `${URL_HERE}?secret=old`, active: false }] }],
      [`PUT ${API}/workspaces/acme/hooks/%7Bhook-1%7D`]: [200, COMPLETE],
    });
    expect(await registerWorkspaceWebhook(ACCOUNT, ORIGIN, 's3cret')).toEqual({
      ok: true,
      created: false,
    });
    expect(calls[1]).toMatchObject({ method: 'PUT', json: { url: URL_HERE, secret: 's3cret' } });
  });

  it('passes on why Bitbucket turned the webhook down', async () => {
    bitbucket({
      [LIST]: [200, { values: [] }],
      [`POST ${API}/workspaces/acme/hooks`]: [400, { error: { message: 'URL is not reachable' } }],
    });
    expect(await registerWorkspaceWebhook(ACCOUNT, ORIGIN, 's3cret')).toEqual({
      ok: false,
      error: 'Bitbucket refused the webhook: URL is not reachable',
    });
  });

  it('writes nothing when the read is refused, or for the connector’s consumer', async () => {
    const calls = bitbucket({ [LIST]: [403, {}] });
    expect((await registerWorkspaceWebhook(ACCOUNT, ORIGIN, 's3cret')).ok).toBe(false);
    expect(calls).toHaveLength(1);
    expect(await registerWorkspaceWebhook({ ...ACCOUNT, auth: 'connector' }, ORIGIN, 's')).toEqual({
      ok: false,
      error: OWN_CREDENTIALS_NEEDED,
    });
    expect(calls).toHaveLength(1);
  });
});
