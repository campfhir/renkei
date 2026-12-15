/* eslint-disable @typescript-eslint/consistent-type-assertions, @typescript-eslint/no-explicit-any */
/**
 * Previews over the wire, with a real server started in a real checkout:
 * a start that waits until the port answers and tells the process where
 * it is served, requests relayed through the session path and the share
 * token path (and nowhere else), the server's own output in the logs, a
 * command that dies at once reported as exited with its last lines, a
 * name in use refused, a stop that ends the process, and the sweep that
 * ends an idle one.
 */

jest.mock('./workspace-store', () => ({
  getWorkspace: jest.fn(),
  listWorkspaces: jest.fn(),
  countWorkspaces: jest.fn(),
  insertWorkspace: jest.fn(),
  setWorkspaceStatus: jest.fn(),
  touchWorkspace: jest.fn(),
  deleteWorkspace: jest.fn(),
  listExpiredWorkspaces: jest.fn(),
  deleteWorkspaceById: jest.fn(),
  getWorkspaceById: jest.fn(),
  listWorktrees: jest.fn(),
  listWorktreesOf: jest.fn(),
}));

jest.mock('./env-secrets-store', () => ({
  listSealedEnv: jest.fn(),
  touchEnvSecretsUsed: jest.fn(),
  listEnvSecrets: jest.fn(),
  countEnvSecrets: jest.fn(),
  hasEnvSecret: jest.fn(),
  upsertEnvSecret: jest.fn(),
  deleteEnvSecret: jest.fn(),
}));

import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createSandboxServer } from './server';
import { ALL_ORG_FEATURES } from './features';
import { identityFor, setWorkspacesRootForTests, workspaceDir } from './workspaces';
import { PreviewManager, portAccepts } from './previews';
import { envSecretsKey, resetEnvSecretsKeyForTests, sealEnvValue } from './env-secrets';

const workspaceStore = jest.requireMock<Record<string, jest.Mock>>('./workspace-store');
const envStore = jest.requireMock<Record<string, jest.Mock>>('./env-secrets-store');

const API_KEY = 'test-worker-key';
const TARGET = { subject: 'code-space:preview' };
const STORAGE_KEY = 'tenant-1/hash/ws-preview';
const TOKEN = 'a'.repeat(43);
/**
 * A start waits for its server by looking for the port every quarter of a
 * second. What the tests wait on is the real server coming up (or the
 * command exiting), so they look often and answer as soon as it has.
 */
const READY_POLL_MS = 10;

/**
 * A server that answers what the proxy must carry: the path and query,
 * the Host it saw, a body echoed back, a redirect to a path of its own,
 * and the environment the sandbox gave it. Plain Python so the dropped
 * uid finds it on the system PATH.
 */
const SERVER_PY = `
import os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

class H(BaseHTTPRequestHandler):
    def _send(self, code, body, headers=None):
        data = body.encode()
        self.send_response(code)
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.send_header('Content-Type', 'text/plain')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        if self.path.endswith('/prefix'):
            return self._send(200, 'PREFIX=%s' % self.headers.get('X-Forwarded-Prefix'))
        if self.path.endswith('/basepath'):
            return self._send(200, 'BASE=%s' % os.environ.get('RENKEI_PREVIEW_BASE_PATH'))
        if self.path.endswith('/inside'):
            return self._send(302, '', {'Location': os.environ.get('RENKEI_PREVIEW_BASE_PATH', '') + '/hello'})
        if self.path.startswith('/redir'):
            return self._send(302, '', {'Location': '/hello'})
        if self.path.startswith('/env'):
            return self._send(200, 'PORT=%s URL=%s SECRET=%s' % (os.environ.get('PORT'), os.environ.get('RENKEI_PREVIEW_URL'), os.environ.get('NPM_TOKEN')))
        if self.path.startswith('/headers'):
            return self._send(200, 'auth=%s subject=%s' % (self.headers.get('Authorization'), self.headers.get('X-Sandbox-Subject')))
        if self.path.startswith('/ports'):
            return self._send(200, ' '.join('%s=%s' % (k, v) for k, v in sorted(os.environ.items()) if k.startswith('PORT_')))
        if self.path.startswith('/neighbours'):
            return self._send(200, ' '.join('%s=%s' % (k, v) for k, v in sorted(os.environ.items()) if k.startswith('PREVIEW_')))
        return self._send(200, 'hi %s host=%s' % (self.path, self.headers.get('Host')))
    def do_POST(self):
        n = int(self.headers.get('Content-Length') or 0)
        return self._send(200, 'echo:' + self.rfile.read(n).decode())
    def log_message(self, fmt, *args):
        sys.stderr.write('served %s\\n' % (args[0] if args else ''))
        sys.stderr.flush()

import threading
for key, value in os.environ.items():
    if key.startswith('PORT_') and value != os.environ['PORT']:
        threading.Thread(target=HTTPServer(('0.0.0.0', int(value)), H).serve_forever, daemon=True).start()
print('listening on', os.environ['PORT'], flush=True)
HTTPServer(('0.0.0.0', int(os.environ['PORT'])), H).serve_forever()
`;

/** A start body's ports: one, `app`, at a space address, unless named. */
function portsFor(
  name: string,
  ports: Array<{ name: string; token?: string }> = [{ name: 'app' }]
) {
  return ports.map((port) => ({
    name: port.name,
    ...(port.token ? { token: port.token } : {}),
    url:
      port.name === 'app'
        ? `https://app.example/api/code/spaces/p1/previews/${name}/app/`
        : `https://app.example/api/code/spaces/p1/previews/${name}/ports/${port.name}/`,
  }));
}

let root: string;
let server: Server;
let base: string;
let dir: string;
let manager: PreviewManager;

async function post(op: string, body: unknown): Promise<{ status: number; json: any }> {
  const response = await fetch(`${base}/v1/${op}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...TARGET, id: 'ws-preview', ...(body as object) }),
  });
  return { status: response.status, json: await response.json() };
}

async function through(
  path: string,
  init: {
    method?: string;
    body?: string;
    subject?: string | null;
    headers?: Record<string, string>;
  } = {}
): Promise<{ status: number; text: string; headers: Headers }> {
  const response = await fetch(`${base}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Bearer ${API_KEY}`,
      ...(init.subject === null ? {} : { 'x-sandbox-subject': init.subject ?? TARGET.subject }),
      ...init.headers,
    },
    ...(init.body !== undefined ? { body: init.body } : {}),
    redirect: 'manual',
  });
  return { status: response.status, text: await response.text(), headers: response.headers };
}

beforeAll(async () => {
  process.env.SANDBOX_ENV_SECRETS_KEY = Buffer.alloc(32, 9).toString('base64');
  resetEnvSecretsKeyForTests();
  root = await mkdtemp(join(tmpdir(), 'renkei-preview-'));
  setWorkspacesRootForTests(root);
  dir = workspaceDir(STORAGE_KEY);
  await mkdir(dir, { recursive: true });
  await mkdir(join(root, 'tenant-1', 'hash', 'home'), { recursive: true });
  for (const parent of [root, join(root, 'tenant-1'), join(root, 'tenant-1', 'hash')]) {
    await chmod(parent, 0o755);
  }
  await writeFile(join(dir, 'server.py'), SERVER_PY);
  const identity = identityFor(TARGET);
  if (identity) {
    execFileSync('chown', ['-R', `${identity.uid}:${identity.gid}`, dir], { stdio: 'pipe' });
  }
  manager = new PreviewManager({ readyPollMs: READY_POLL_MS });
  server = createSandboxServer({
    apiKeys: [API_KEY],
    workspaces: true,
    previews: manager,
    orgFeatures: async () => ALL_ORG_FEATURES,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await manager.stopAll();
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
  delete process.env.SANDBOX_ENV_SECRETS_KEY;
  resetEnvSecretsKeyForTests();
});

beforeEach(() => {
  jest.clearAllMocks();
  workspaceStore.getWorkspace.mockImplementation(async (target: { subject: string }, id: string) =>
    target.subject === TARGET.subject && id === 'ws-preview'
      ? {
          id: 'ws-preview',
          subject: TARGET.subject,
          provider: 'github',
          repoFullName: 'acme/demo',
          branch: 'main',
          storageKey: STORAGE_KEY,
          parentId: null,
          status: 'ready',
          error: null,
          sizeBytes: 10,
          createdAt: new Date(),
          lastUsedAt: new Date(),
          expiresAt: new Date(Date.now() + 60_000),
        }
      : undefined
  );
  workspaceStore.touchWorkspace.mockResolvedValue(undefined);
  envStore.touchEnvSecretsUsed.mockResolvedValue(undefined);
  envStore.listSealedEnv.mockResolvedValue([
    { id: 'e1', name: 'NPM_TOKEN', sealed: sealEnvValue('tok-preview-secret', envSecretsKey()!) },
  ]);
});

describe('a preview', () => {
  it('starts in the checkout, is told where it is served, and is reached through the proxy', async () => {
    const started = await post('previews/start', {
      name: 'web',
      command: 'python3 server.py',
      ports: portsFor('web'),
      waitMs: 30_000,
    });
    expect(started.status).toBe(201);
    expect(started.json.listening).toEqual(['app']);
    expect(started.json.preview).toEqual(
      expect.objectContaining({
        name: 'web',
        status: 'running',
        token: null,
        workspaceId: 'ws-preview',
      })
    );
    // The lowest free port of the system's pool, never one of the preview's choosing.
    const port: number = started.json.preview.port;
    expect(port).toBe(10_000);
    expect(started.json.preview.ports).toEqual([
      {
        name: 'app',
        port: 10_000,
        token: null,
        url: 'https://app.example/api/code/spaces/p1/previews/web/app/',
        basePath: null,
      },
    ]);
    expect(started.json.logs).toContain(`listening on ${port}`);

    const hello = await through('/v1/previews/proxy/web/hello/there?x=1');
    expect(hello.status).toBe(200);
    expect(hello.text).toBe(`hi /hello/there?x=1 host=127.0.0.1:${port}`);

    // The worker's own bearer key and trusted subject stop at the worker:
    // the server behind the proxy runs the space's code.
    expect((await through('/v1/previews/proxy/web/headers')).text).toBe('auth=None subject=None');

    const env = await through('/v1/previews/proxy/web/env');
    expect(env.text).toBe(
      `PORT=${port} URL=https://app.example/api/code/spaces/p1/previews/web/app/ SECRET=tok-preview-secret`
    );

    const echoed = await through('/v1/previews/proxy/web/post', {
      method: 'POST',
      body: 'payload',
    });
    expect(echoed.text).toBe('echo:payload');

    // A redirect to the server's own path is carried as it is; the web app
    // rewrites it under its prefix.
    const redirected = await through('/v1/previews/proxy/web/redir');
    expect(redirected.status).toBe(302);
    expect(redirected.headers.get('location')).toBe('/hello');
    expect(redirected.headers.get('x-renkei-preview-base-path')).toBeNull();
    // Asked from its root, whatever the address ended in; and told no base path.
    expect((await through('/v1/previews/proxy/web')).text).toContain('hi / host=');
    expect((await through('/v1/previews/proxy/web/docs/')).text).toContain('hi /docs/ host=');
    expect((await through('/v1/previews/proxy/web/basepath')).text).toBe('BASE=None');

    // Another caller's name is nobody's; the public path needs a token.
    expect((await through('/v1/previews/proxy/web/hello', { subject: 'other' })).status).toBe(404);
    expect((await through('/v1/previews/proxy/web/hello', { subject: null })).status).toBe(404);
    expect((await through(`/v1/previews/public/${TOKEN}/hello`, { subject: null })).status).toBe(
      404
    );

    const logs = await post('previews/logs', { name: 'web', lines: 50 });
    expect(logs.status).toBe(200);
    expect(logs.json.logs).toContain('[stderr] served');
    expect(logs.json.preview.status).toBe('running');

    const listed = await post('previews/list', {});
    expect(listed.json.previews.map((p: any) => p.name)).toEqual(['web']);
    expect(listed.json.previews[0].command).toBe('python3 server.py');

    // The same name again is refused while it runs.
    const again = await post('previews/start', {
      name: 'web',
      command: 'python3 server.py',
      ports: portsFor('web'),
    });
    expect(again.status).toBe(409);
    expect(again.json.error.type).toBe('exists');

    const stopped = await post('previews/stop', { name: 'web' });
    expect(stopped.status).toBe(200);
    expect(await portAccepts(port)).toBe(false);
    expect((await post('previews/list', {})).json.previews).toEqual([]);
    expect((await through('/v1/previews/proxy/web/hello')).status).toBe(404);
  });

  it('tells a second preview, and a command, where the first one is', async () => {
    const api = await post('previews/start', {
      name: 'api',
      command: 'python3 server.py',
      ports: portsFor('api'),
      waitMs: 30_000,
    });
    expect(api.status).toBe(201);
    const web = await post('previews/start', {
      name: 'web',
      command: 'python3 server.py',
      ports: portsFor('web'),
      waitMs: 30_000,
    });
    expect(web.status).toBe(201);
    const apiPort = api.json.preview.port;
    const webPort = web.json.preview.port;
    const apiUrl = 'https://app.example/api/code/spaces/p1/previews/api/app/';
    const seen = await through('/v1/previews/proxy/web/neighbours');
    expect(seen.text).toBe(
      `PREVIEW_API_APP_PORT=${apiPort} PREVIEW_API_APP_URL=${apiUrl} PREVIEW_API_PORT=${apiPort} PREVIEW_API_URL=${apiUrl}`
    );
    const ran = await post('workspaces/exec', { command: 'env | grep ^PREVIEW_ | sort' });
    expect(ran.status).toBe(200);
    expect(ran.json.stdout.trim().split('\n')).toEqual([
      `PREVIEW_API_APP_PORT=${apiPort}`,
      `PREVIEW_API_APP_URL=${apiUrl}`,
      `PREVIEW_API_PORT=${apiPort}`,
      `PREVIEW_API_URL=${apiUrl}`,
      `PREVIEW_WEB_APP_PORT=${webPort}`,
      'PREVIEW_WEB_APP_URL=https://app.example/api/code/spaces/p1/previews/web/app/',
      `PREVIEW_WEB_PORT=${webPort}`,
      'PREVIEW_WEB_URL=https://app.example/api/code/spaces/p1/previews/web/app/',
    ]);
    await post('previews/stop', { name: 'api' });
    await post('previews/stop', { name: 'web' });
  });

  it('started with a base path, is asked for its address’s whole path and told what that path is', async () => {
    const shared = `/api/code/preview/${TOKEN}`;
    const started = await post('previews/start', {
      name: 'based',
      command: 'python3 server.py',
      ports: [{ name: 'app', token: TOKEN, url: `https://app.example${shared}/` }],
      basePath: true,
      waitMs: 30_000,
    });
    expect(started.status).toBe(201);
    expect(started.json.preview.ports[0].basePath).toBe(shared);
    expect((await through(`/v1/previews/public/${TOKEN}/basepath`, { subject: null })).text).toBe(
      `BASE=${shared}`
    );
    // The path as the browser had it, with or without its last slash.
    const at = async (path: string) =>
      (await through(`/v1/previews/public/${TOKEN}${path}`, { subject: null })).text;
    expect(await at('/setup?x=1')).toContain(`hi ${shared}/setup?x=1 host=`);
    expect(await at('/docs/')).toContain(`hi ${shared}/docs/ host=`);
    expect(await at('/')).toContain(`hi ${shared}/ host=`);
    expect(await at('')).toContain(`hi ${shared} host=`);
    // The signed-in address reaches the same server, asked the same way.
    expect((await through('/v1/previews/proxy/based/setup')).text).toContain(
      `hi ${shared}/setup host=`
    );
    // Nothing says the prefix was taken off, because it was not.
    const prefixed = { subject: null, headers: { 'x-forwarded-prefix': '/t/x' } } as const;
    expect((await through(`/v1/previews/public/${TOKEN}/prefix`, prefixed)).text).toBe(
      'PREFIX=None'
    );
    // Its redirects already carry the path: the answer tells the relay so.
    const inside = await through(`/v1/previews/public/${TOKEN}/inside`, { subject: null });
    expect(inside.headers.get('location')).toBe(`${shared}/hello`);
    expect(inside.headers.get('x-renkei-preview-base-path')).toBe('1');
    await post('previews/stop', { name: 'based' });
  });

  it('holds several named ports, each reached by name or by its own share token', async () => {
    const T2 = 'b'.repeat(43);
    const started = await post('previews/start', {
      name: 'full',
      command: 'python3 server.py',
      ports: portsFor('full', [
        { name: 'web', token: TOKEN },
        { name: 'api', token: T2 },
      ]),
      waitMs: 30_000,
    });
    expect(started.status).toBe(201);
    expect(started.json.listening).toEqual(['web', 'api']);
    const [web, api] = started.json.preview.ports;
    expect(web).toEqual(expect.objectContaining({ name: 'web', port: 10_000, token: TOKEN }));
    expect(api).toEqual(expect.objectContaining({ name: 'api', port: 10_001, token: T2 }));
    expect(started.json.preview.token).toBe(TOKEN);
    // The process was told both: PORT is the first, PORT_<NAME> each.
    const told = await through('/v1/previews/proxy/full/ports');
    expect(told.text).toBe('PORT_API=10001 PORT_WEB=10000');
    // By name through the member path, the port the request reached in the Host it saw.
    expect((await through('/v1/previews/proxy/full/hello')).text).toContain('host=127.0.0.1:10000');
    expect((await through('/v1/previews/port/full/web/hello')).text).toContain(
      'host=127.0.0.1:10000'
    );
    expect((await through('/v1/previews/port/full/api/hello')).text).toContain(
      'host=127.0.0.1:10001'
    );
    expect((await through('/v1/previews/port/full/nope/hello')).status).toBe(404);
    // Each port's own share token, and nothing for one that is not held.
    // A share link names no caller: the app asks each instance whether the
    // token is one of its own, and only the one running the preview says yes.
    expect((await post('previews/holds-token', { token: TOKEN })).json).toEqual({ held: true });
    expect((await post('previews/holds-token', { token: 'z'.repeat(43) })).json).toEqual({
      held: false,
    });
    expect((await post('previews/holds-token', { token: 'not a token' })).json).toEqual({
      held: false,
    });
    expect((await through(`/v1/previews/public/${TOKEN}/hello`, { subject: null })).text).toContain(
      'host=127.0.0.1:10000'
    );
    expect((await through(`/v1/previews/public/${T2}/hello`, { subject: null })).text).toContain(
      'host=127.0.0.1:10001'
    );
    expect(
      (await through(`/v1/previews/public/${'c'.repeat(43)}/hello`, { subject: null })).status
    ).toBe(404);
    expect((await through('/v1/previews/public/short/hello', { subject: null })).status).toBe(404);
    await post('previews/stop', { name: 'full' });
    // Stopped: both ports go back to the pool, and the lowest is handed out again.
    const next = await post('previews/start', {
      name: 'next',
      command: 'python3 server.py',
      ports: portsFor('next'),
      waitMs: 30_000,
    });
    expect(next.json.preview.port).toBe(10_000);
    await post('previews/stop', { name: 'next' });
  });

  it('refuses more ports than the pool has free, naming the pool', async () => {
    const small = new PreviewManager({ portRange: { min: 10_040, max: 10_041 } });
    await expect(
      small.start(TARGET, {
        workspace: {
          id: 'ws-preview',
          cwd: dir,
          home: join(root, 'tenant-1', 'hash', 'home'),
          identity: identityFor(TARGET),
        },
        name: 'wide',
        command: 'python3 server.py',
        ports: portsFor('wide', [{ name: 'a' }, { name: 'b' }, { name: 'c' }]).map((port) => ({
          ...port,
          token: null,
        })),
        env: {},
        extraEnv: {},
        waitMs: 1_000,
      })
    ).rejects.toMatchObject({
      type: 'port_in_use',
      message: expect.stringContaining('10040-10041'),
    });
    expect(small.count()).toBe(0);
  });

  it('reports a command that exits at once as exited, with its last lines, and lets the name be reused', async () => {
    const started = await post('previews/start', {
      name: 'dead',
      command: 'echo "boom: no such port"; exit 3',
      ports: portsFor('dead'),
      waitMs: 5_000,
    });
    expect(started.status).toBe(202);
    expect(started.json.listening).toEqual([]);
    expect(started.json.preview.status).toBe('exited');
    expect(started.json.preview.exitCode).toBe(3);
    expect(started.json.logs).toContain('boom: no such port');
    expect(started.json.logs).toContain('exited with code 3');
    expect((await through('/v1/previews/proxy/dead/')).status).toBe(404);
    const replaced = await post('previews/start', {
      name: 'dead',
      command: 'exit 0',
      ports: portsFor('dead'),
      waitMs: 2_000,
    });
    expect(replaced.status).toBe(202);
    expect(
      (await post('previews/list', {})).json.previews.filter((p: any) => p.name === 'dead')
    ).toHaveLength(1);
    await post('previews/stop', { name: 'dead' });
  });

  it('refuses a bad name, bad port names, a bad url, and a token of the wrong shape', async () => {
    const ok = portsFor('web');
    expect((await post('previews/start', { name: 'Web', command: 'x', ports: ok })).status).toBe(
      400
    );
    expect(
      (
        await post('previews/start', {
          name: 'web',
          command: 'x',
          ports: [{ name: 'Bad', url: 'https://a/' }],
        })
      ).status
    ).toBe(400);
    expect(
      (
        await post('previews/start', {
          name: 'web',
          command: 'x',
          ports: [{ name: 'a', url: 'nope' }],
        })
      ).status
    ).toBe(400);
    expect(
      (
        await post('previews/start', {
          name: 'web',
          command: 'x',
          ports: [{ name: 'a', url: 'https://a/', token: 'short' }],
        })
      ).status
    ).toBe(400);
    expect((await post('previews/start', { name: 'web', command: 'x' })).status).toBe(400);
    expect((await post('previews/logs', { name: 'nothing' })).status).toBe(404);
  });

  it('is swept once idle past its lifetime', async () => {
    const idle = new PreviewManager({ ttlMs: 0, readyPollMs: READY_POLL_MS });
    const identity = identityFor(TARGET);
    const started = await idle.start(TARGET, {
      workspace: {
        id: 'ws-preview',
        cwd: dir,
        home: join(root, 'tenant-1', 'hash', 'home'),
        identity,
      },
      name: 'idle',
      command: 'python3 server.py',
      ports: [{ name: 'app', token: null, url: 'https://app.example/x/' }],
      env: {},
      extraEnv: {},
      waitMs: 30_000,
    });
    expect(started.listening).toEqual(['app']);
    expect(await idle.sweep(Date.now() + 1)).toBe(1);
    expect(await portAccepts(started.preview.ports[0]!.port)).toBe(false);
    expect(idle.list(TARGET)).toEqual([]);
  });
});

describe('when workspaces are off', () => {
  it('answers every preview verb and the proxy 503', async () => {
    const closed = createSandboxServer({ apiKeys: [API_KEY] });
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const closedBase = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
    const listed = await fetch(`${closedBase}/v1/previews/list`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(TARGET),
    });
    expect(listed.status).toBe(503);
    const proxied = await fetch(`${closedBase}/v1/previews/proxy/web/`, {
      headers: { authorization: `Bearer ${API_KEY}`, 'x-sandbox-subject': TARGET.subject },
    });
    expect(proxied.status).toBe(503);
    await new Promise((resolve) => closed.close(resolve));
  });
});
