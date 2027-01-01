/**
 * A stand-in for apps/worker-sandbox, for the browser suite: the handful
 * of workspace and environment verbs the Code pages drive, answered from
 * memory with the worker's own wire shapes. No git, no disk, no Bitbucket
 * — a clone "runs" for a moment and then reads ready, which is enough to
 * exercise the page that follows it. State is per subject,
 * exactly as the real worker scopes it, so the three Playwright projects
 * running side by side never see each other's checkouts.
 *
 * Started by playwright.config.ts as a second webServer, on the port the
 * app's SANDBOX_WORKER_URL names (see the repo-root .env.development).
 * The same process also stands in for Bitbucket, Jira administration's
 * option endpoints, Microsoft Fabric (handleFabric), Power BI
 * (handlePowerBi), Mistral OCR (handleMistralOcr below), Atlassian's
 * gateway (handleAtlassian), Microsoft Graph (handleGraph) and Azure AI
 * Speech's voice catalog (handleAzureSpeech): the app servers may not reach
 * the internet (e2e/outbound-guard.mjs), so every vendor the app calls is
 * pointed here by a base-URL variable (e2e/server-env.ts) and answered with
 * what the suite asks of it.
 */

/* global process, Buffer, setTimeout, clearTimeout, URL, URLSearchParams, console */

import { createServer } from 'node:http';
import { generateKeyPairSync, randomUUID, sign as signWith } from 'node:crypto';
import JSZip from 'jszip';
import nacl from 'tweetnacl';
import { blake2b } from '@noble/hashes/blake2b';

const PORT = Number(process.env.SANDBOX_STUB_PORT ?? '8092');
const API_KEY = process.env.SANDBOX_WORKER_API_KEY ?? 'e2e-sandbox-key';
/** How long a stubbed clone stays "cloning" before it reads ready. */
const CLONE_MS = Number(process.env.SANDBOX_STUB_CLONE_MS ?? '1500');
const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;
const RESERVED = new Set(['PATH', 'HOME', 'LD_PRELOAD', 'NODE_OPTIONS']);

/**
 * A checkout's shape, for the tree on the project page — `ignored: true`
 * on `node_modules` gives the tree's ghost-outline styling something to
 * dim in every seeded checkout, the way a real `.gitignore` would.
 */
const TREE = {
  '': [
    { path: 'notebooks', kind: 'dir', sizeBytes: null },
    { path: 'src', kind: 'dir', sizeBytes: null },
    { path: 'node_modules', kind: 'dir', sizeBytes: null, ignored: true },
    { path: 'package.json', kind: 'file', sizeBytes: 812 },
    { path: 'README.md', kind: 'file', sizeBytes: 1204 },
  ],
  notebooks: [{ path: 'notebooks/revenue.ipynb', kind: 'file', sizeBytes: 2310 }],
  src: [
    { path: 'src/billing.ts', kind: 'file', sizeBytes: 4410 },
    { path: 'src/index.ts', kind: 'file', sizeBytes: 302 },
  ],
  // `left-pad` and its own file are deliberately NOT flagged `ignored`
  // themselves — a real per-directory `git status` query does not
  // reliably re-flag every descendant of an already-ignored directory,
  // so this fixture is what the tree's own ignored-inheritance (an
  // ignored ancestor dims everything under it, regardless of the
  // listing's own flags) has to get right on its own.
  node_modules: [
    { path: 'node_modules/.keep', kind: 'file', sizeBytes: 0, ignored: true },
    { path: 'node_modules/left-pad', kind: 'dir', sizeBytes: null },
  ],
  'node_modules/left-pad': [
    { path: 'node_modules/left-pad/index.js', kind: 'file', sizeBytes: 90 },
  ],
};

/**
 * The tree's create/rename/delete verbs (rm, mv, write of a new path)
 * only ever touch a per-workspace overlay on top of the static `TREE`
 * above — entries added, and paths hidden — so every workspace still
 * starts from the same fixed shape. `pathsIn(dirPath, workspace)` reads
 * the overlay back in; `entryAt` finds one entry anywhere, for `rm`/`mv`
 * to say whether a path exists without the caller repeating the same
 * merge.
 */
function pathsIn(dirPath, workspace) {
  const base = TREE[dirPath] ?? [];
  const extra = workspace.extraEntries?.get(dirPath) ?? [];
  const removed = workspace.removed;
  return [...base, ...extra].filter((entry) => !removed?.has(entry.path));
}

function entryAt(path, workspace) {
  if (workspace.removed?.has(path)) return null;
  for (const dirPath of new Set([
    ...Object.keys(TREE),
    ...(workspace.extraEntries?.keys() ?? []),
  ])) {
    const found = pathsIn(dirPath, workspace).find((entry) => entry.path === path);
    if (found) return found;
  }
  return null;
}

/**
 * mkdir -p, for the stub's own tree: every ancestor of `dirPath` that
 * is not already an entry somewhere gets one, in its own parent's
 * listing, and every ancestor (this one included) gets a listing of
 * its own registered — even empty — so `ls` can open it rather than
 * 404. Mirrors what `write`/`mkdir` create server-side for a nested
 * path whose intermediate folders do not exist yet.
 */
function ensureDirChain(workspace, dirPath) {
  if (!dirPath) return;
  workspace.extraEntries = workspace.extraEntries ?? new Map();
  let parent = '';
  for (const segment of dirPath.split('/')) {
    const current = parent ? `${parent}/${segment}` : segment;
    if (!entryAt(current, workspace)) {
      if (!workspace.extraEntries.has(parent)) workspace.extraEntries.set(parent, []);
      workspace.extraEntries.get(parent).push({ path: current, kind: 'dir', sizeBytes: null });
    }
    if (!workspace.extraEntries.has(current)) workspace.extraEntries.set(current, []);
    workspace.removed?.delete(current);
    parent = current;
  }
}

/** Was `path` there at HEAD (the static fixture), rather than something
 * `write`/`mv` only ever added to a workspace's own overlay? A path that
 * never existed at HEAD reads as "deleted" nowhere — removing it is the
 * same as it never having happened, just like a real `git diff` never
 * lists an untracked file's removal. */
function wasTracked(path) {
  return (TREE[folderOf(path)] ?? []).some((entry) => entry.path === path);
}

/** An uploaded file lands in memory at its path; answers whether the path is new. */
function landUpload(workspace, path, bytes) {
  const created = !entryAt(path, workspace);
  workspace.files.set(path, bytes);
  if (created) {
    // Like `write` below: a new path joins its folder's listing (and
    // its missing folders are made), so `ls` and `find` see it.
    workspace.removed?.delete(path);
    const dir = folderOf(path);
    ensureDirChain(workspace, dir);
    workspace.extraEntries = workspace.extraEntries ?? new Map();
    if (!workspace.extraEntries.has(dir)) workspace.extraEntries.set(dir, []);
    workspace.extraEntries.get(dir).push({ path, kind: 'file', sizeBytes: bytes.byteLength });
  }
  filesChanged(workspace, created ? { added: [path] } : { changed: [path] });
  return created;
}

function folderOf(path) {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

/** Every file (not folder) a workspace has, the fixture and its overlay together. */
function allFilePaths(workspace) {
  const result = [];
  for (const dirPath of new Set([
    ...Object.keys(TREE),
    ...(workspace.extraEntries?.keys() ?? []),
  ])) {
    for (const entry of pathsIn(dirPath, workspace)) {
      if (entry.kind === 'file') result.push(entry.path);
    }
  }
  return [...new Set(result)];
}

/**
 * The slice of glob syntax ripgrep's `--glob` gives the worker's `find`
 * and the web app sends it: `**` any depth, `*` within a segment, `?` one
 * character, everything else literal. Matched against the whole path.
 */
function globToRegExp(glob) {
  let source = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index];
    if (char === '*') {
      if (glob[index + 1] === '*') {
        index += 1;
        if (glob[index + 1] === '/') index += 1;
        source += '(?:.*/)?';
      } else source += '[^/]*';
    } else if (char === '?') source += '[^/]';
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

/** What the checkout has uncommitted, for the Changes button and its diff. */
const SAMPLE_DIFF = `diff --git a/src/billing.ts b/src/billing.ts
index 1111111..2222222 100644
--- a/src/billing.ts
+++ b/src/billing.ts
@@ -10,7 +10,9 @@ export async function retryInvoice(job: InvoiceJob) {
   const attempt = job.attempts + 1;
-  if (attempt > 3) throw new Error('gave up');
+  if (attempt > MAX_ATTEMPTS) {
+    return { status: 'failed', reason: 'max attempts reached' };
+  }
   await sleep(backoff(attempt));
   return run(job, attempt);
 }
`;

/**
 * What the code pane reads: the files the tree names, as text. A file a
 * person uploads or saves lands in the workspace's own map and wins.
 */
const REVENUE_TABLE = `<div>
<style scoped>.dataframe tbody tr th { vertical-align: top; }</style>
<table border="1" class="dataframe">
  <thead><tr style="text-align: right;"><th></th><th>month</th><th>invoices</th><th>revenue</th></tr></thead>
  <tbody>
    <tr><th>0</th><td>2026-01</td><td>412</td><td>38210.50</td></tr>
    <tr><th>1</th><td>2026-02</td><td>389</td><td>36104.00</td></tr>
    <tr><th>2</th><td>2026-03</td><td>451</td><td>42987.25</td></tr>
    <tr><th>3</th><td>2026-04</td><td>478</td><td>45120.75</td></tr>
  </tbody>
</table>
</div>`;

/** The figure a stubbed run "draws": what matplotlib's SVG backend would hand a kernel. */
const REVENUE_CHART = `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="240" viewBox="0 0 460 240">
<rect width="460" height="240" fill="#ffffff"/>
<text x="230" y="22" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#111827">Revenue by month</text>
<line x1="50" y1="200" x2="440" y2="200" stroke="#9ca3af"/><line x1="50" y1="40" x2="50" y2="200" stroke="#9ca3af"/>
<rect x="75" y="78" width="60" height="122" fill="#2563eb"/><rect x="170" y="85" width="60" height="115" fill="#2563eb"/>
<rect x="265" y="63" width="60" height="137" fill="#2563eb"/><rect x="360" y="56" width="60" height="144" fill="#2563eb"/>
<g font-family="sans-serif" font-size="11" fill="#374151" text-anchor="middle">
<text x="105" y="216">2026-01</text><text x="200" y="216">2026-02</text><text x="295" y="216">2026-03</text><text x="390" y="216">2026-04</text>
</g></svg>`;

/**
 * A notebook as a repository would hold it: the first two code cells
 * committed with their outputs, the chart cell never run — so the pane
 * has outputs to draw before anything runs, and a run has something to add.
 */
const REVENUE_NOTEBOOK = `${JSON.stringify(
  {
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '# Monthly revenue\n',
          '\n',
          'Invoices and revenue per month from the billing export, for the **quarterly review**.',
        ],
      },
      {
        cell_type: 'code',
        execution_count: 1,
        metadata: {},
        outputs: [{ output_type: 'stream', name: 'stdout', text: ['Loaded 4 months\n'] }],
        source: [
          'import pandas as pd\n',
          '\n',
          'df = pd.read_csv("data/revenue.csv")\n',
          'print(f"Loaded {len(df)} months")',
        ],
      },
      {
        cell_type: 'code',
        execution_count: 2,
        metadata: {},
        outputs: [
          {
            output_type: 'execute_result',
            execution_count: 2,
            metadata: {},
            data: { 'text/html': REVENUE_TABLE, 'text/plain': '     month  invoices   revenue' },
          },
        ],
        source: ['df.head()'],
      },
      { cell_type: 'markdown', metadata: {}, source: ['## Trend'] },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: [
          'import matplotlib.pyplot as plt\n',
          '\n',
          'plt.bar(df["month"], df["revenue"])\n',
          'plt.title("Revenue by month")',
        ],
      },
    ],
    metadata: {
      kernelspec: { display_name: 'Python 3 (ipykernel)', language: 'python', name: 'python3' },
      language_info: { name: 'python' },
    },
    nbformat: 4,
    nbformat_minor: 5,
  },
  null,
  1
)}\n`;

/**
 * A notebook's kernel, stubbed (`workspaces/kernel/*`): no Python here,
 * so a cell "runs" by what its code says — a `print("…")` prints its
 * text, `.head()` shows the table, a `plt.` cell draws the chart, a
 * `raise X("…")` raises, `%pip install …` says what it installed — with
 * the execution count kept per kernel as a real one keeps it. One kernel
 * per (scope, checkout, notebook), started by its first cell.
 */
function runCellStub(kernel, code) {
  kernel.count += 1;
  const outputs = [];
  const raised = /raise (\w+)\((?:"|')(.*?)(?:"|')\)/.exec(code);
  if (raised) {
    outputs.push({
      output_type: 'error',
      ename: raised[1],
      evalue: raised[2],
      traceback: [
        'Traceback (most recent call last):',
        `  File "<cell ${kernel.count}>", line 1, in <module>`,
        `${raised[1]}: ${raised[2]}`,
      ],
    });
    return { outputs, executionCount: kernel.count, succeeded: false };
  }
  const installed = /^%pip install (.+)$/m.exec(code);
  if (installed) {
    outputs.push({
      output_type: 'stream',
      name: 'stdout',
      text: `Collecting ${installed[1]}\nSuccessfully installed ${installed[1]}\n`,
    });
  }
  const printed = /print\(f?(?:"|')(.*?)(?:"|')\)/.exec(code);
  if (printed) {
    const text = printed[1].replace('{len(df)}', '4');
    outputs.push({ output_type: 'stream', name: 'stdout', text: `${text}\n` });
  }
  if (code.includes('.head()')) {
    outputs.push({
      output_type: 'execute_result',
      execution_count: kernel.count,
      metadata: {},
      data: { 'text/html': REVENUE_TABLE, 'text/plain': '     month  invoices   revenue' },
    });
  }
  if (code.includes('plt.')) {
    outputs.push({
      output_type: 'display_data',
      metadata: {},
      data: { 'image/svg+xml': REVENUE_CHART, 'text/plain': '<Figure size 640x480 with 1 Axes>' },
    });
  }
  return { outputs, executionCount: kernel.count, succeeded: true };
}

function handleKernel(op, body, response) {
  const scope = scopeOf(body);
  const workspace = scope.workspaces.get(body.id ?? '');
  if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
  if (!/\.ipynb$/.test(body.path ?? '')) return error(response, 400, 'bad_path');
  workspace.kernels = workspace.kernels ?? new Map();
  const kernel = workspace.kernels.get(body.path);
  const view = { engine: 'builtin', python: '3.11.2' };
  switch (op) {
    case 'status':
      return json(response, 200, { running: Boolean(kernel), kernel: kernel ? view : null });
    case 'interrupt':
      return json(response, 200, { interrupted: Boolean(kernel) });
    case 'close':
      workspace.kernels.delete(body.path);
      return json(response, 200, { closed: Boolean(kernel) });
    case 'execute': {
      if (typeof body.code !== 'string') return error(response, 400, 'bad_request');
      const live = kernel ?? { count: 0 };
      workspace.kernels.set(body.path, live);
      return json(response, 200, {
        kernel: view,
        started: !kernel,
        ...runCellStub(live, body.code),
        timedOut: false,
        unreadableEnv: [],
      });
    }
    default:
      return error(response, 404, 'unknown_operation');
  }
}

const FILES = {
  'notebooks/revenue.ipynb': REVENUE_NOTEBOOK,
  'package.json': `{
  "name": "billing-service",
  "version": "2.4.1",
  "private": true,
  "scripts": {
    "test": "vitest run",
    "start": "node dist/index.js"
  }
}
`,
  'README.md': `# Billing service

Invoices, dunning and the nightly jobs.

## Running it

    pnpm install
    pnpm start
`,
  'src/billing.ts': `import { sleep } from './util';

const MAX_ATTEMPTS = 5;

export interface InvoiceJob {
  id: string;
  attempts: number;
}

export async function retryInvoice(job: InvoiceJob) {
  const attempt = job.attempts + 1;
  if (attempt > MAX_ATTEMPTS) {
    return { status: 'failed', reason: 'max attempts reached' };
  }
  await sleep(backoff(attempt));
  return run(job, attempt);
}

function backoff(attempt: number): number {
  return Math.min(60_000, 500 * 2 ** attempt);
}
`,
  'src/index.ts': `import { retryInvoice } from './billing';

export { retryInvoice };
`,
};

/** A commit made from the pane: the counter behind its short hash. */
let commitCounter = 0;

/** scope key → { workspaces: Map<id, workspace>, env: Map<name, variable> } */
const scopes = new Map();

function scopeOf(body) {
  const key = body.subject;
  if (!scopes.has(key)) scopes.set(key, { workspaces: new Map(), env: new Map() });
  return scopes.get(key);
}

/**
 * The message service the app mails through (lib/message-service), for
 * what the suite asks of it: a token for any assertion, and a send that
 * is accepted and kept, so a spec can read the mail its person was sent
 * (`GET /messages/sent?to=<address>`: the last one, its values filled in
 * nowhere — `data` is as the app sent it, and `assertion` is what the
 * app signed for the token that carried it, for a spec to check against
 * the app's published keys).
 */
const mailSent = new Map();
/** The assertion each token was given for. */
const mailTokens = new Map();
async function handleMessages(request, url, response) {
  if (request.method === 'POST' && url.pathname === '/messages/api/auth/token') {
    const body = await readBody(request);
    if (typeof body.assertion !== 'string')
      return json(response, 400, { error: 'invalid_request' });
    const token = `e2e-mail-${randomUUID()}`;
    mailTokens.set(token, body.assertion);
    return json(response, 200, {
      access_token: token,
      token_type: 'Bearer',
      expires_in: 3600,
    });
  }
  if (request.method === 'POST' && url.pathname === '/messages/api/message') {
    const assertion = mailTokens.get((request.headers.authorization ?? '').slice('Bearer '.length));
    if (!assertion) return json(response, 401, { success: false, error: 'Unauthorized' });
    const body = await readBody(request);
    mailSent.set(String(body.to).toLowerCase(), { ...body, assertion });
    return json(response, 202, {
      success: true,
      messageId: `mail-${mailSent.size}`,
      status: 'pending',
    });
  }
  if (request.method === 'GET' && url.pathname === '/messages/sent') {
    const mail = mailSent.get((url.searchParams.get('to') ?? '').toLowerCase());
    return mail ? json(response, 200, mail) : json(response, 404, { error: 'nothing sent' });
  }
  return json(response, 404, { error: 'not found' });
}

function json(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  });
  response.end(payload);
}

function error(response, status, type, message) {
  json(response, status, { error: { type, message } });
}

/**
 * A chat's tool script (apps/worker-sandbox's tool-scripts.ts), stood in
 * for: the program runs here, in this process, with the same `tools` and
 * `run` objects and the same wire — `started`, a `call` line for each
 * tool it asks for, answered by the app on `scripts/tools/answer`, then
 * `done`. Asked to stop (`scripts/tools/stop`, or its time limit), the
 * program is told the way the harness tells it: its calls reject and it
 * returns what it has. `run.step(name, fn)` is the harness's too: a
 * `step` line as it starts and ends, and a step the caller sent a kept
 * value for (`saved`) hands that back without running. The real worker's isolation is its own tests' to
 * show; what the suite walks is the app's side: the calls it makes for
 * the script, the stop it sends, and what it draws.
 */
/** The longest a tool script may run: eight hours, as the worker's own limit. */
const TOOL_SCRIPT_MAX_TIMEOUT_MS = 8 * 60 * 60 * 1000;
const toolScriptRuns = new Map();

async function runToolScript(body, response) {
  const runId = randomUUID();
  const waiting = new Map();
  const run = { stopped: false, reason: null };
  let stopped = null;
  const stoppedError = () => {
    const error = new Error(`${run.reason}; no more tool calls are made.`);
    error.name = 'ScriptStopped';
    return error;
  };
  const stop = (why, reason) => {
    if (run.stopped) return;
    stopped = why;
    run.stopped = true;
    run.reason = reason;
    for (const settle of waiting.values()) settle(null);
    waiting.clear();
  };
  toolScriptRuns.set(runId, {
    subject: body.subject,
    waiting,
    stop: () => stop('stopped', 'The script was stopped'),
  });
  // What the caller asks for only inside the worker's own bounds; anything
  // else gets the default. Written as a comparison so the bound is plain
  // to a reader and to the code scan alike.
  let timeoutMs = 120000;
  if (
    typeof body.timeoutMs === 'number' &&
    body.timeoutMs >= 1000 &&
    body.timeoutMs <= TOOL_SCRIPT_MAX_TIMEOUT_MS
  ) {
    timeoutMs = body.timeoutMs;
  }
  const clock = setTimeout(() => stop('time', 'The script reached its time limit'), timeoutMs);
  response.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
  const say = (message) => response.write(`${JSON.stringify(message)}\n`);
  say({ type: 'started', runId });
  let next = 0;
  const saved = body.saved && typeof body.saved === 'object' ? body.saved : {};
  let inStep = null;
  run.step = async (label, work) => {
    const name = String(label);
    const said = (state, more = {}) =>
      say({ type: 'step', runId, key: name, name, state, ...more });
    if (Object.hasOwn(saved, name)) {
      said('kept');
      return saved[name];
    }
    if (run.stopped) throw stoppedError();
    said('working');
    inStep = name;
    try {
      const value = await work();
      said('done', { value: value ?? null });
      return value;
    } catch (thrown) {
      said('failed', { error: thrown instanceof Error ? thrown.message : String(thrown) });
      throw thrown;
    } finally {
      inStep = null;
    }
  };
  const tools = new Proxy(
    {},
    {
      get: (_, tool) => (args) =>
        new Promise((resolve, reject) => {
          if (run.stopped) return reject(stoppedError());
          const id = next++;
          waiting.set(id, (result) =>
            result === null
              ? reject(stoppedError())
              : result.isError
                ? reject(new Error(result.text))
                : resolve({ text: result.text ?? '', data: result.data ?? null })
          );
          say({
            type: 'call',
            runId,
            id,
            tool,
            args: args ?? {},
            ...(inStep ? { step: inStep } : {}),
          });
        }),
    }
  );
  const printed = [];
  const outcome = { exitCode: 0, stderr: '' };
  let returned;
  try {
    const AsyncFunction = (async () => {}).constructor;
    const program = new AsyncFunction('tools', 'run', 'console', String(body.code ?? ''));
    returned = await program(tools, run, { log: (...parts) => printed.push(parts.join(' ')) });
  } catch (thrown) {
    outcome.exitCode = 1;
    outcome.stderr = thrown instanceof Error ? (thrown.stack ?? thrown.message) : String(thrown);
  }
  clearTimeout(clock);
  toolScriptRuns.delete(runId);
  say({
    type: 'done',
    ...outcome,
    signal: null,
    stdout: printed.join('\n'),
    timedOut: stopped === 'time',
    interrupted: stopped === 'stopped',
    truncated: false,
    durationMs: 1,
    timeoutMs,
    stopped,
    calls: next,
    ...(returned === undefined ? {} : { returned }),
    networkIsolated: true,
    uidIsolated: true,
  });
  response.end();
}

function answerToolScript(body, response) {
  const run = toolScriptRuns.get(body.runId);
  const waiting = run?.subject === body.subject ? run.waiting.get(body.id) : undefined;
  if (!waiting) return error(response, 404, 'not_found');
  run.waiting.delete(body.id);
  waiting(body.result ?? {});
  json(response, 200, { ok: true });
}

function stopToolScript(body, response) {
  const run = toolScriptRuns.get(body.runId);
  if (!run || run.subject !== body.subject) return error(response, 404, 'not_found');
  run.stop();
  json(response, 200, { ok: true });
}

function wire(workspace) {
  const rest = { ...workspace };
  delete rest.files;
  return rest;
}

function envWire(variable) {
  return { ...variable };
}

function readBody(request) {
  return new Promise((resolve) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}

function readText(request) {
  return new Promise((resolve) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

function setVariable(scope, name, value) {
  if (!ENV_NAME.test(name) || RESERVED.has(name)) {
    return `${name} is not a usable variable name.`;
  }
  if (typeof value !== 'string' || !value) return `${name}: a value is required.`;
  const now = new Date().toISOString();
  const existing = scope.env.get(name);
  scope.env.set(name, {
    id: existing?.id ?? randomUUID(),
    name,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    lastUsedAt: existing?.lastUsedAt ?? null,
  });
  return null;
}

/**
 * Code space services, stood in for: the organization's image rules
 * (seeded like migration 122 does) and the services a
 * project "runs" — no engine, a start just reads running at a made-up
 * address, which is enough to exercise the admin page and the tools'
 * plumbing.
 */
const RULE_SEED = [
  ['docker.io/library/postgres', 'PostgreSQL (official image)'],
  ['docker.io/pgvector/pgvector', 'PostgreSQL with the vector extension'],
  ['docker.io/library/redis', 'Redis (official image)'],
  ['docker.io/valkey/valkey', 'Valkey, the Redis fork'],
  ['docker.io/library/mysql', 'MySQL (official image)'],
  ['docker.io/library/mariadb', 'MariaDB (official image)'],
  ['docker.io/library/mongo', 'MongoDB (official image)'],
  ['docker.io/library/rabbitmq', 'RabbitMQ (official image)'],
  ['mcr.microsoft.com/mssql/server', 'SQL Server on Linux'],
  ['mcr.microsoft.com/azure-storage/azurite', 'Azurite, the Azure Storage emulator'],
];
// One organization per deployment: one set of rules, seeded on first read.
let orgRules = null;
function rulesOf() {
  let rules = orgRules;
  if (!rules) {
    rules = new Map();
    for (const [pattern, note] of RULE_SEED) {
      const id = randomUUID();
      const now = new Date().toISOString();
      rules.set(id, { id, pattern, note, registryUsername: null, createdAt: now, updatedAt: now });
    }
    orgRules = rules;
  }
  return rules;
}

/** The worker's normalizeImageRule, in miniature: enough for what the page types. */
function normalizeRule(raw) {
  // A loop, not /\/+$/, which backtracks on long runs of slashes.
  let value = String(raw ?? '').trim();
  while (value.endsWith('/')) value = value.slice(0, -1);
  if (!value || /\s/.test(value)) return { error: 'A rule is required.' };
  if (value.includes('*') && !value.endsWith('/*')) {
    return {
      error: 'A wildcard is only `/*` at the end of a rule, for everything under a namespace.',
    };
  }
  const wildcard = value.endsWith('/*');
  if (wildcard) value = value.slice(0, -2);
  let dropped = null;
  if (!wildcard) {
    const at = value.indexOf('@');
    if (at >= 0) {
      dropped = 'the digest';
      value = value.slice(0, at);
    }
    const lastSlash = value.lastIndexOf('/');
    const colon = value.lastIndexOf(':');
    if (colon > lastSlash && !(lastSlash < 0 && value.includes('.'))) {
      dropped = `the tag ${value.slice(colon + 1)}`;
      value = value.slice(0, colon);
    }
  }
  const segments = value.toLowerCase().split('/');
  let host = 'docker.io';
  if (
    segments.length > 1 &&
    (segments[0].includes('.') || segments[0].includes(':') || segments[0] === 'localhost')
  ) {
    host = segments.shift();
  } else if (
    segments.length === 1 &&
    (segments[0].includes('.') || /^localhost(:\d+)?$/.test(segments[0]))
  ) {
    if (wildcard)
      return { error: 'A whole registry is just its host; `/*` belongs after a namespace.' };
    return { pattern: segments[0], dropped: null };
  }
  if (segments.some((segment) => !/^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/.test(segment))) {
    return {
      error:
        'A repository path is lower-case letters, digits and single dots, dashes or underscores between them.',
    };
  }
  if (host === 'docker.io' && segments.length === 1 && !wildcard) segments.unshift('library');
  return { pattern: `${host}/${segments.join('/')}${wildcard ? '/*' : ''}`, dropped };
}

function handleRules(op, body, response) {
  const rules = rulesOf();
  switch (op) {
    case 'list':
      return json(response, 200, {
        rules: [...rules.values()].sort((a, b) => a.pattern.localeCompare(b.pattern)),
      });
    case 'restore': {
      let added = 0;
      for (const [pattern, note] of RULE_SEED) {
        if ([...rules.values()].some((rule) => rule.pattern === pattern)) continue;
        const id = randomUUID();
        const now = new Date().toISOString();
        rules.set(id, {
          id,
          pattern,
          note,
          registryUsername: null,
          createdAt: now,
          updatedAt: now,
        });
        added += 1;
      }
      return json(response, 200, { added, rules: [...rules.values()] });
    }
    case 'delete': {
      if (!rules.has(body.id ?? '')) return error(response, 404, 'not_found', 'No such rule.');
      rules.delete(body.id);
      return json(response, 200, { deleted: true, id: body.id });
    }
    case 'set': {
      const normalized = normalizeRule(body.pattern);
      if (normalized.error) return error(response, 400, 'bad_request', normalized.error);
      const username =
        typeof body.registryUsername === 'string' ? body.registryUsername.trim() : '';
      const secret = typeof body.registrySecret === 'string' ? body.registrySecret : '';
      if ((username && !secret) || (!username && secret)) {
        return error(
          response,
          400,
          'bad_request',
          'A registry credential is a username and a secret together.'
        );
      }
      const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;
      const duplicate = [...rules.values()].find(
        (rule) => rule.pattern === normalized.pattern && rule.id !== body.id
      );
      if (duplicate)
        return error(response, 409, 'exists', 'A rule for that pattern already exists.');
      const now = new Date().toISOString();
      if (body.id) {
        const existing = rules.get(body.id);
        if (!existing) return error(response, 404, 'not_found', 'No such rule.');
        existing.pattern = normalized.pattern;
        existing.note = note;
        existing.updatedAt = now;
        if (username) existing.registryUsername = username;
        else if (body.clearCredential === true) existing.registryUsername = null;
        return json(response, 200, { rule: existing, dropped: normalized.dropped });
      }
      const id = randomUUID();
      const rule = {
        id,
        pattern: normalized.pattern,
        note,
        registryUsername: username || null,
        createdAt: now,
        updatedAt: now,
      };
      rules.set(id, rule);
      return json(response, 201, { rule, dropped: normalized.dropped });
    }
    default:
      return error(response, 404, 'unknown_operation');
  }
}

function handleServices(op, body, response) {
  if (op.startsWith('rules/')) return handleRules(op.slice('rules/'.length), body, response);
  const scope = scopeOf(body);
  scope.services ??= new Map();
  const wireService = (service) => ({ ...service });
  switch (op) {
    case 'list':
      return json(response, 200, { services: [...scope.services.values()].map(wireService) });
    case 'start': {
      const name = String(body.name ?? '');
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(name))
        return error(
          response,
          400,
          'bad_request',
          'A service name is lower-case letters, digits and dashes.'
        );
      if (scope.services.has(name))
        return error(response, 409, 'exists', `A service named ${name} is already running.`);
      const normalized = normalizeRule(String(body.image ?? ''));
      if (normalized.error) return error(response, 400, 'bad_request', normalized.error);
      const allowed = [...rulesOf().values()].some((rule) =>
        rule.pattern.endsWith('/*')
          ? normalized.pattern.startsWith(rule.pattern.slice(0, -1))
          : rule.pattern.includes('/')
            ? rule.pattern === normalized.pattern
            : normalized.pattern.startsWith(`${rule.pattern}/`)
      );
      if (!allowed)
        return error(
          response,
          403,
          'not_allowed',
          `${body.image} is not an image this organization allows.`
        );
      const now = new Date().toISOString();
      const service = {
        id: randomUUID(),
        name,
        image:
          normalized.pattern +
          (normalized.dropped?.startsWith('the tag ')
            ? `:${normalized.dropped.slice(8)}`
            : ':latest'),
        status: 'running',
        error: null,
        host: `172.20.0.${scope.services.size + 2}`,
        ports: normalized.pattern.includes('postgres')
          ? [5432]
          : normalized.pattern.includes('redis')
            ? [6379]
            : [],
        exportNames: Object.keys(body.exports ?? {}).sort(),
        createdAt: now,
        lastUsedAt: now,
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      };
      scope.services.set(name, service);
      return json(response, 201, { service: wireService(service) });
    }
    case 'stop': {
      const service = scope.services.get(String(body.name ?? ''));
      if (!service) return error(response, 404, 'not_found', 'No such service — see the list.');
      scope.services.delete(service.name);
      return json(response, 200, { service: { ...service, status: 'stopped', host: null } });
    }
    case 'logs': {
      const service = scope.services.get(String(body.name ?? ''));
      if (!service) return error(response, 404, 'not_found', 'No such service — see the list.');
      const at = new Date(Date.parse(service.createdAt) + 1000)
        .toISOString()
        .replace('Z', '000000Z');
      return json(response, 200, {
        service: wireService(service),
        logs: `${at} database system is ready to accept connections`,
        truncated: false,
        count: 1,
        lastAt: at,
      });
    }
    case 'tail': {
      // Two stamped lines per service, and one more each time the page
      // follows, so a tail that asks for what came after its last stamp
      // sees the stream move.
      const entries = [];
      for (const service of scope.services.values()) {
        service.tailTicks = (service.tailTicks ?? 0) + 1;
        const base = Date.parse(service.createdAt);
        const lines = ['starting up', 'database system is ready to accept connections'];
        for (let tick = 3; tick <= service.tailTicks + 1; tick += 1)
          lines.push(`checkpoint ${tick - 2}`);
        lines.forEach((line, index) => {
          const at = new Date(base + index * 1000).toISOString().replace('Z', '000000Z');
          entries.push({ service: service.name, at, line });
        });
      }
      const since = typeof body.since === 'string' ? body.since : null;
      const kept = entries
        .filter((entry) => !since || entry.at > since)
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
      return json(response, 200, { entries: kept, truncated: false, unreadable: [] });
    }
    default:
      return error(response, 404, 'unknown_operation');
  }
}

/**
 * A language server, scripted: `lsp/languages` says the worker has a
 * TypeScript one; `lsp/open` starts a session for a ready workspace;
 * messages sent to it get the answers below on the session's events
 * stream (a diagnostic on open, a hover, a completion list, a definition
 * in another file), the way the real worker relays a real server's.
 */
const lspSessions = new Map();

function lspEmit(session, message) {
  const text = JSON.stringify(message);
  if (session.stream) session.stream.write(`data: ${text}\n\n`);
  else session.backlog.push(text);
}

function lspAnswer(session, message, rootUri) {
  const { id, method, params } = message;
  switch (method) {
    case 'textDocument/didOpen':
      lspEmit(session, {
        jsonrpc: '2.0',
        method: 'textDocument/publishDiagnostics',
        params: {
          uri: params.textDocument.uri,
          diagnostics: [
            {
              range: { start: { line: 2, character: 6 }, end: { line: 2, character: 18 } },
              severity: 2,
              source: 'stub-ls',
              message: "'MAX_ATTEMPTS' is declared but its value is never read.",
            },
          ],
        },
      });
      return;
    case 'textDocument/hover':
      lspEmit(session, {
        jsonrpc: '2.0',
        id,
        result: {
          contents: {
            kind: 'markdown',
            value: '```typescript\nconst MAX_ATTEMPTS: 5\n```\n\nFrom the stub language server.',
          },
        },
      });
      return;
    case 'textDocument/completion':
      lspEmit(session, {
        jsonrpc: '2.0',
        id,
        result: {
          isIncomplete: false,
          items: [
            {
              label: 'retryInvoice',
              kind: 3,
              detail: 'function retryInvoice(job: InvoiceJob): Promise<void>',
              sortText: '0',
            },
            { label: 'retries', kind: 6, detail: 'let retries: number', sortText: '1' },
          ],
        },
      });
      return;
    case 'textDocument/definition':
      lspEmit(session, {
        jsonrpc: '2.0',
        id,
        result: [
          {
            uri: `${rootUri}/src/index.ts`,
            range: { start: { line: 0, character: 9 }, end: { line: 0, character: 21 } },
          },
        ],
      });
      return;
    default:
      if (id !== undefined && id !== null) {
        lspEmit(session, {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `The stub server has no ${method}.` },
        });
      }
  }
}

function handleLsp(op, body, response) {
  const scope = scopeOf(body);
  if (op === 'languages') return json(response, 200, { languages: ['typescript'] });
  if (op === 'open') {
    const workspace = scope.workspaces.get(body.id ?? '');
    if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
    if (workspace.status !== 'ready')
      return error(response, 409, 'not_ready', 'That workspace is still cloning.');
    if (body.server !== 'typescript')
      return error(response, 404, 'server_unavailable', 'This worker has no such language server.');
    const rootUri = `file:///workspaces/stub/${workspace.id}`;
    const existing = [...lspSessions.values()].find(
      (session) => session.workspaceId === workspace.id && session.clientId === body.clientId
    );
    const session = existing ?? {
      id: randomUUID(),
      workspaceId: workspace.id,
      clientId: body.clientId,
      rootUri,
      backlog: [],
      stream: null,
    };
    lspSessions.set(session.id, session);
    return json(response, 200, {
      id: session.id,
      server: 'typescript',
      workspaceId: workspace.id,
      rootUri,
      capabilities: {
        textDocumentSync: 1,
        hoverProvider: true,
        completionProvider: { triggerCharacters: ['.'], resolveProvider: false },
        definitionProvider: true,
      },
      serverInfo: { name: 'stub-ls', version: '0' },
      reused: Boolean(existing),
    });
  }
  const session = lspSessions.get(body.session ?? '');
  if (!session) return error(response, 404, 'not_found', 'No such language server session.');
  switch (op) {
    case 'send': {
      const message = body.message;
      if (!message || message.jsonrpc !== '2.0')
        return error(response, 400, 'bad_message', 'A message is a JSON-RPC 2.0 object.');
      if (['initialize', 'initialized', 'shutdown', 'exit'].includes(message.method))
        return error(response, 400, 'bad_message', `${message.method} is the worker’s to send.`);
      lspAnswer(session, message, session.rootUri);
      return json(response, 202, { sent: true });
    }
    case 'events': {
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      });
      response.write(': open\n\n');
      session.stream = response;
      for (const text of session.backlog.splice(0)) response.write(`data: ${text}\n\n`);
      response.on('close', () => {
        if (session.stream === response) session.stream = null;
      });
      return;
    }
    case 'close':
      lspSessions.delete(session.id);
      return json(response, 200, { closed: true });
    default:
      return error(response, 404, 'unknown_operation');
  }
}

/**
 * The files watch, stood in for: every stream open on a workspace hears
 * what the stub's own write, rm and mv do to it, as the worker's reads it
 * off the disk (apps/worker-sandbox files-watch.ts), and `git-discard` as
 * HEAD having moved.
 */
const fileWatchers = new Map();

function handleWatch(body, response) {
  const workspace = scopeOf(body).workspaces.get(body.id ?? '');
  if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
  if (workspace.status !== 'ready') return error(response, 409, 'not_ready');
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
  });
  response.write('data: {"type":"ready"}\n\n');
  const watchers = fileWatchers.get(workspace.id) ?? new Set();
  fileWatchers.set(workspace.id, watchers);
  watchers.add(response);
  response.on('close', () => watchers.delete(response));
}

function filesChanged(workspace, changes) {
  const event = {
    type: 'changed',
    added: [],
    changed: [],
    deleted: [],
    folders: [],
    head: false,
    more: false,
    ...changes,
  };
  for (const watcher of fileWatchers.get(workspace.id) ?? [])
    watcher.write(`data: ${JSON.stringify(event)}\n\n`);
}

function handleWorkspaces(op, body, response) {
  if (op === 'watch') return handleWatch(body, response);
  if (op.startsWith('lsp/')) return handleLsp(op.slice('lsp/'.length), body, response);
  if (op.startsWith('kernel/')) return handleKernel(op.slice('kernel/'.length), body, response);
  const scope = scopeOf(body);
  switch (op) {
    case 'clone': {
      if (
        !/^https:\/\/(bitbucket\.org|github\.com)\/.+\.git$/.test(body.cloneUrl ?? '') ||
        !body.gitProxy?.base
      ) {
        return error(response, 400, 'bad_request');
      }
      const now = new Date();
      const workspace = {
        id: randomUUID(),
        provider: body.provider,
        repoFullName: body.repoFullName,
        parentId: null,
        branch: body.branch || '(default)',
        status: 'cloning',
        error: null,
        sizeBytes: 0,
        createdAt: now.toISOString(),
        lastUsedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
        /** Uploaded bytes by path; never on the wire, only counted. */
        files: new Map(),
      };
      scope.workspaces.set(workspace.id, workspace);
      // A repository named "fails" clones badly, so the page's failure
      // state can be looked at too.
      setTimeout(() => {
        if (!scope.workspaces.has(workspace.id)) return;
        if (/\/fails$/.test(workspace.repoFullName)) {
          workspace.status = 'failed';
          workspace.error = 'repository not found';
        } else {
          workspace.status = 'ready';
          workspace.branch = body.branch || 'main';
          workspace.sizeBytes = 4_321_000;
        }
      }, CLONE_MS);
      return json(response, 200, { workspace: wire(workspace) });
    }
    case 'worktree': {
      // A worktree of a ready clone: a workspace of its own, ready at once,
      // on the branch the chat asked for.
      const base = scope.workspaces.get(body.baseId ?? '');
      if (!base || base.parentId) return error(response, 404, 'not_found');
      if (base.status !== 'ready') return error(response, 409, 'not_ready');
      const existing = [...scope.workspaces.values()].find(
        (candidate) => candidate.parentId === base.id && candidate.branch === body.branch
      );
      if (existing) return json(response, 200, { workspace: wire(existing) });
      const now = new Date();
      const workspace = {
        ...base,
        id: randomUUID(),
        parentId: base.id,
        branch: body.branch,
        status: 'ready',
        createdAt: now.toISOString(),
        lastUsedAt: now.toISOString(),
        files: new Map(),
      };
      scope.workspaces.set(workspace.id, workspace);
      return json(response, 200, { workspace: wire(workspace) });
    }
    case 'list':
      return json(response, 200, { workspaces: [...scope.workspaces.values()].map(wire) });
    case 'get': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      return json(response, 200, { workspace: wire(workspace) });
    }
    case 'ls': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      if (workspace.status !== 'ready')
        return error(response, 409, 'not_ready', 'That workspace is still cloning.');
      const path = body.path ?? '';
      if (!TREE[path] && !workspace.extraEntries?.has(path)) {
        return error(response, 404, 'not_found', `${path} is not a directory.`);
      }
      const entries = pathsIn(path, workspace).map((entry) => ({
        ...entry,
        ignored: entry.ignored === true,
      }));
      return json(response, 200, { path, entries });
    }
    case 'download': {
      // A file as its bytes; a folder (or '' — the checkout) as a zip of
      // every file under it, the fixture's and the overlay's alike, as
      // the worker's `zip -r` would make it (node_modules included).
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      if (workspace.status !== 'ready')
        return error(response, 409, 'not_ready', 'That workspace is still cloning.');
      const path = typeof body.path === 'string' ? body.path.replace(/^\/+|\/+$/g, '') : '';
      const entry = path ? entryAt(path, workspace) : { kind: 'dir' };
      if (!entry) return error(response, 404, 'not_found', `No such file or folder: ${path}`);
      const bytesOf = (file) => workspace.files.get(file) ?? Buffer.from(FILES[file] ?? '', 'utf8');
      if (entry.kind === 'file') {
        const bytes = bytesOf(path);
        response.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': String(bytes.byteLength),
          'x-sandbox-kind': 'file',
        });
        response.end(bytes);
        return;
      }
      const prefix = path ? `${path}/` : '';
      const files = allFilePaths(workspace).filter((file) => file.startsWith(prefix));
      if (files.length === 0)
        return error(
          response,
          404,
          'not_found',
          `${path || 'The checkout'} has no files to download.`
        );
      const zip = new JSZip();
      for (const file of files) zip.file(file, bytesOf(file));
      void zip.generateAsync({ type: 'nodebuffer' }).then((bytes) => {
        response.writeHead(200, { 'content-type': 'application/zip', 'x-sandbox-kind': 'dir' });
        response.end(bytes);
      });
      return;
    }
    case 'find': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      if (workspace.status !== 'ready')
        return error(response, 409, 'not_ready', 'That workspace is still cloning.');
      const glob = typeof body.glob === 'string' ? body.glob : '';
      if (!glob) return error(response, 400, 'bad_request', 'A glob is required.');
      const max = typeof body.max === 'number' ? Math.max(1, Math.floor(body.max)) : 200;
      const matcher = globToRegExp(glob);
      const paths = allFilePaths(workspace)
        .filter((path) => matcher.test(path))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return json(response, 200, { paths: paths.slice(0, max), truncated: paths.length > max });
    }
    case 'rm': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      const path = body.path ?? '';
      const entry = entryAt(path, workspace);
      if (!entry) return error(response, 404, 'not_found', `No such file or folder: ${path}`);
      workspace.removed = workspace.removed ?? new Set();
      workspace.removed.add(path);
      workspace.files.delete(path);
      filesChanged(workspace, { deleted: [path] });
      return json(response, 200, { path, deleted: true });
    }
    case 'mv': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      const from = body.from ?? '';
      const to = body.to ?? '';
      const entry = entryAt(from, workspace);
      if (!entry) return error(response, 404, 'not_found', `No such file or folder: ${from}`);
      if (entryAt(to, workspace))
        return error(response, 409, 'move_conflict', `${to} already exists.`);
      workspace.removed = workspace.removed ?? new Set();
      workspace.removed.add(from);
      workspace.extraEntries = workspace.extraEntries ?? new Map();
      const toDir = folderOf(to);
      if (!workspace.extraEntries.has(toDir)) workspace.extraEntries.set(toDir, []);
      workspace.extraEntries
        .get(toDir)
        .push({ path: to, kind: entry.kind, sizeBytes: entry.sizeBytes });
      if (workspace.files.has(from)) {
        workspace.files.set(to, workspace.files.get(from));
        workspace.files.delete(from);
      } else if (FILES[from] !== undefined) {
        workspace.files.set(to, Buffer.from(FILES[from], 'utf8'));
      }
      filesChanged(workspace, { added: [to], deleted: [from] });
      return json(response, 200, { from, to });
    }
    case 'git-discard': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      workspace.removed = new Set();
      workspace.extraEntries = new Map();
      workspace.files = new Map();
      filesChanged(workspace, { head: true });
      return json(response, 200, { branch: workspace.branch });
    }
    case 'git-diff': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      if (workspace.status !== 'ready')
        return error(response, 409, 'not_ready', 'That workspace is still cloning.');
      const files = [{ path: 'src/billing.ts', added: 3, deleted: 1, status: 'modified' }];
      // A path the tree's own rm/mv removed reads as deleted here too,
      // same as the real worker's undetected-rename behaviour (no -M
      // passed to `git diff`, so a rename shows as a delete of the old
      // path plus a new untracked one) — but only for a path HEAD
      // actually had; removing one only ever created through this same
      // overlay (write, or mv's destination) leaves no trace, same as a
      // real `git diff` never lists an untracked file's removal.
      for (const path of workspace.removed ?? []) {
        if (wasTracked(path)) files.push({ path, added: 0, deleted: 1, status: 'deleted' });
      }
      return json(response, 200, {
        branch: workspace.branch,
        diff: body.statOnly ? '' : SAMPLE_DIFF,
        files,
        truncated: false,
      });
    }
    case 'read': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      if (workspace.status !== 'ready')
        return error(response, 409, 'not_ready', 'That workspace is still cloning.');
      const path = body.path ?? '';
      if (workspace.removed?.has(path))
        return error(response, 404, 'not_found', `No such file: ${path}`);
      const uploaded = workspace.files.get(path);
      const text = uploaded ? uploaded.toString('utf8') : FILES[path];
      if (text === undefined) return error(response, 404, 'not_found', `No such file: ${path}`);
      const lines = text.split('\n');
      return json(response, 200, {
        path,
        text,
        sizeBytes: Buffer.byteLength(text, 'utf8'),
        totalLines: lines.length,
        startLine: 1,
        endLine: lines.length,
      });
    }
    case 'write': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      const path = body.path ?? '';
      const created = !entryAt(path, workspace);
      const bytes = Buffer.from(body.content ?? '', 'utf8');
      workspace.files.set(path, bytes);
      if (created) {
        workspace.removed?.delete(path);
        const dir = folderOf(path);
        ensureDirChain(workspace, dir);
        workspace.extraEntries = workspace.extraEntries ?? new Map();
        if (!workspace.extraEntries.has(dir)) workspace.extraEntries.set(dir, []);
        workspace.extraEntries.get(dir).push({ path, kind: 'file', sizeBytes: bytes.byteLength });
      }
      filesChanged(workspace, created ? { added: [path] } : { changed: [path] });
      return json(response, 200, { path, created, sizeBytes: bytes.byteLength });
    }
    case 'mkdir': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      const path = body.path ?? '';
      if (!path) return error(response, 400, 'bad_path', 'A folder path is required.');
      const existing = entryAt(path, workspace);
      if (existing) {
        if (existing.kind !== 'dir')
          return error(response, 409, 'bad_path', `${path} already exists.`);
        return json(response, 200, { path, created: false });
      }
      ensureDirChain(workspace, path);
      return json(response, 200, { path, created: true });
    }
    case 'git-status': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      return json(response, 200, {
        branch: workspace.branch,
        status: ' M src/billing.ts',
        diffStat: ' src/billing.ts | 4 +++-',
      });
    }
    case 'git-commit': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      if (!body.message || !body.author?.name) return error(response, 400, 'bad_request');
      if (body.newBranch) workspace.branch = body.newBranch;
      commitCounter += 1;
      const commit = `c0ffee${String(commitCounter).padStart(2, '0')}`;
      workspace.commits = workspace.commits ?? [];
      workspace.commits.push({ commit, message: body.message, branch: workspace.branch });
      return json(response, 200, { branch: workspace.branch, commit });
    }
    case 'git-push': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      if (!body.gitProxy?.base) return error(response, 400, 'bad_request');
      const remoteBranch = body.branch || workspace.branch;
      return json(response, 200, {
        branch: workspace.branch,
        remoteBranch,
        output: `To bitbucket.org:acme/billing-service.git\n * [new branch] ${workspace.branch} -> ${remoteBranch}`,
      });
    }
    case 'git-show': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
      const found = (workspace.commits ?? []).find((entry) => entry.commit.startsWith(body.commit));
      if (!found) return error(response, 404, 'not_found', 'No such commit.');
      return json(response, 200, {
        branch: workspace.branch,
        commit: {
          sha: found.commit.padEnd(40, '0'),
          shortSha: found.commit,
          subject: found.message.split('\n')[0],
          body: '',
          author: body.author?.name ?? 'E2E Dev',
          date: new Date().toISOString(),
          parents: [],
        },
        pushed: false,
        inHead: found.branch === workspace.branch,
        diff: body.statOnly ? '' : SAMPLE_DIFF,
        files: [{ path: 'src/billing.ts', added: 3, deleted: 1, status: 'modified' }],
        truncated: false,
      });
    }
    case 'delete': {
      const workspace = scope.workspaces.get(body.id ?? '');
      if (!workspace) return error(response, 404, 'not_found');
      scope.workspaces.delete(workspace.id);
      // A clone takes its worktrees with it.
      for (const [id, candidate] of scope.workspaces) {
        if (candidate.parentId === workspace.id) scope.workspaces.delete(id);
      }
      return json(response, 200, {
        deleted: true,
        id: workspace.id,
        repoFullName: workspace.repoFullName,
      });
    }
    default:
      return error(response, 404, 'unknown_operation');
  }
}

function handleEnv(op, body, response) {
  const scope = scopeOf(body);
  switch (op) {
    case 'list':
      return json(response, 200, { variables: [...scope.env.values()].map(envWire) });
    case 'set': {
      const failure = setVariable(scope, body.name ?? '', body.value);
      if (failure) return error(response, 400, 'bad_request', failure);
      return json(response, 200, { variable: envWire(scope.env.get(body.name)) });
    }
    case 'replace': {
      const values = body.values && typeof body.values === 'object' ? body.values : null;
      if (!values) return error(response, 400, 'bad_request', 'values must be an object.');
      for (const [name, value] of Object.entries(values)) {
        if (!ENV_NAME.test(name) || RESERVED.has(name)) {
          return error(response, 400, 'bad_request', `${name} is not a usable variable name.`);
        }
        if (typeof value !== 'string' || !value) {
          return error(response, 400, 'bad_request', `${name}: a value is required.`);
        }
      }
      for (const name of [...scope.env.keys()]) if (!(name in values)) scope.env.delete(name);
      for (const [name, value] of Object.entries(values)) setVariable(scope, name, value);
      return json(response, 200, { variables: [...scope.env.values()].map(envWire) });
    }
    case 'delete': {
      if (!scope.env.has(body.name ?? '')) return error(response, 404, 'not_found');
      scope.env.delete(body.name);
      return json(response, 200, { deleted: true, name: body.name });
    }
    default:
      return error(response, 404, 'unknown_operation');
  }
}

const BITBUCKET = {
  workspaces: [
    { slug: 'acme', name: 'Acme' },
    { slug: 'acme-labs', name: 'Acme Labs' },
  ],
  projects: {
    acme: [
      { key: 'BILL', name: 'Billing' },
      { key: 'NOTIF', name: 'Notifications' },
    ],
    'acme-labs': [{ key: 'LAB', name: 'Experiments' }],
  },
  repos: [
    {
      full_name: 'acme/billing-service',
      name: 'billing-service',
      project: { key: 'BILL' },
      mainbranch: { name: 'main' },
      updated_on: '2026-08-20T00:00:00Z',
    },
    {
      full_name: 'acme/notifications-gateway',
      name: 'notifications-gateway',
      project: { key: 'NOTIF' },
      mainbranch: { name: 'develop' },
      updated_on: '2026-09-01T00:00:00Z',
    },
    {
      full_name: 'acme-labs/prototype',
      name: 'prototype',
      project: { key: 'LAB' },
      mainbranch: { name: 'main' },
      updated_on: '2026-07-01T00:00:00Z',
    },
  ],
};

const README = `# Billing service

Invoices, dunning and the nightly jobs.

## Running it

- \`pnpm install\`
- \`pnpm test\`
`;

/**
 * Pipelines setup per repository, for the project page's Pipelines
 * section: the switch, the repository's variables and one deployment
 * environment's. Keyed by full_name; the pipelines spec seeds a project
 * on a repository of its own per Playwright project, so the three never
 * share a row.
 */
const PIPELINES = new Map();
let nextVariableNumber = 1;

function pipelinesOf(fullName) {
  if (!PIPELINES.has(fullName)) {
    PIPELINES.set(fullName, {
      enabled: false,
      /** bitbucket-pipelines.yml once committed from the page; null before. */
      configFile: null,
      // Two runs, as Bitbucket lists them newest first: the latest failed
      // on a branch, the one before passed on main.
      runs: [
        {
          uuid: '{run-0002}',
          build_number: 2,
          state: { name: 'COMPLETED', result: { name: 'FAILED' } },
          target: { ref_name: 'feature/retry-invoices', commit: { hash: 'abc123def456' } },
          creator: { display_name: 'E2E Dev' },
          created_on: '2026-09-22T14:05:00Z',
          duration_in_seconds: 312,
        },
        {
          uuid: '{run-0001}',
          build_number: 1,
          state: { name: 'COMPLETED', result: { name: 'SUCCESSFUL' } },
          target: { ref_name: 'main', commit: { hash: '0123456789ab' } },
          creator: {},
          created_on: '2026-09-21T09:30:00Z',
          duration_in_seconds: 95,
        },
      ],
      variables: [],
      environments: [
        {
          uuid: '{e1e1e1e1-0000-4000-8000-000000000001}',
          name: 'Production',
          environment_type: { name: 'Production' },
          rank: 2,
          variables: [],
        },
      ],
    });
  }
  return PIPELINES.get(fullName);
}

/** The variable endpoints, on the repository's list or an environment's. */
function handlePipelineVariables(request, response, list, uuid) {
  if (!uuid) {
    if (request.method === 'GET') {
      return json(response, 200, {
        values: list.map((variable) =>
          variable.secured ? { ...variable, value: undefined } : variable
        ),
      });
    }
    if (request.method === 'POST') {
      void readBody(request).then((body) => {
        if (list.some((variable) => variable.key === body.key)) {
          return error(response, 409, 'variable_exists', 'Variable already exists');
        }
        const created = {
          uuid: `{aaaaaaaa-0000-4000-8000-${String(nextVariableNumber++).padStart(12, '0')}}`,
          key: body.key,
          value: body.value ?? '',
          secured: body.secured === true,
          type: 'pipeline_variable',
        };
        list.push(created);
        json(response, 200, created.secured ? { ...created, value: undefined } : created);
      });
      return;
    }
    return error(response, 405, 'method_not_allowed');
  }
  const index = list.findIndex((variable) => variable.uuid === decodeURIComponent(uuid));
  if (index === -1) return error(response, 404, 'not_found');
  if (request.method === 'DELETE') {
    list.splice(index, 1);
    response.writeHead(204);
    return response.end();
  }
  if (request.method === 'PUT') {
    void readBody(request).then((body) => {
      const current = list[index];
      const updated = {
        ...current,
        key: body.key ?? current.key,
        secured: body.secured ?? current.secured,
        ...(body.value !== undefined ? { value: body.value } : {}),
      };
      list[index] = updated;
      json(response, 200, updated.secured ? { ...updated, value: undefined } : updated);
    });
    return;
  }
  return error(response, 405, 'method_not_allowed');
}

/**
 * GitHub Actions per repository, for the Actions page: the switch, the
 * workflow files, the repository's variables and secret names, one
 * environment with a variable of its own, and two runs. Keyed by full_name;
 * the Actions spec seeds a project on a repository of its own per
 * Playwright project (`acme/actions-demo-*`), so none share a row. A
 * secret's value is write-only on GitHub, so only names live here.
 */
const GITHUB_ACTIONS = new Map();

/**
 * The key GitHub seals secrets to: a secret arrives as a libsodium sealed
 * box (the app's lib/code/sealed-box.ts). This stand-in opens each one as
 * GitHub would, and refuses one that does not open — so a secret saved in
 * the browser suite was really sealed to this key — then keeps its name
 * and forgets its value, as GitHub never gives one back.
 */
const SECRET_KEY = nacl.box.keyPair();
const SECRET_KEY_ID = 'stub-key-1';

function opensSealed(base64) {
  const sealed = new Uint8Array(Buffer.from(String(base64 ?? ''), 'base64'));
  if (sealed.length < 48) return false;
  const ephemeral = sealed.subarray(0, 32);
  const both = new Uint8Array(64);
  both.set(ephemeral, 0);
  both.set(SECRET_KEY.publicKey, 32);
  const nonce = blake2b(both, { dkLen: 24 });
  return nacl.box.open(sealed.subarray(32), nonce, ephemeral, SECRET_KEY.secretKey) !== null;
}

/** The secrets endpoints of one set: the names, the sealing key, and putting or deleting one. */
function handleActionsSecrets(request, response, names, name) {
  if (!name) {
    return json(response, 200, {
      total_count: names.length,
      secrets: names.map((secret) => ({ name: secret })),
    });
  }
  if (name === 'public-key') {
    return json(response, 200, {
      key_id: SECRET_KEY_ID,
      key: Buffer.from(SECRET_KEY.publicKey).toString('base64'),
    });
  }
  const wanted = decodeURIComponent(name);
  if (request.method === 'PUT') {
    void readBody(request).then((body) => {
      if (body.key_id !== SECRET_KEY_ID || !opensSealed(body.encrypted_value)) {
        return error(response, 422, 'unprocessable', 'The secret is not sealed to the key.');
      }
      const existed = names.includes(wanted);
      if (!existed) names.push(wanted);
      response.writeHead(existed ? 204 : 201);
      response.end();
    });
    return;
  }
  if (request.method === 'DELETE') {
    const at = names.indexOf(wanted);
    if (at < 0) return error(response, 404, 'not_found', 'Not Found');
    names.splice(at, 1);
    response.writeHead(204);
    return response.end();
  }
  return error(response, 405, 'method_not_allowed');
}

function actionsOf(fullName) {
  if (!GITHUB_ACTIONS.has(fullName)) {
    GITHUB_ACTIONS.set(fullName, {
      enabled: false,
      workflows: new Map(),
      variables: [],
      secrets: ['DEPLOY_TOKEN'],
      environments: [{ name: 'production', variables: [], secrets: [] }],
      // Newest first, across every branch, as GitHub lists them: the
      // space page's Actions tab (code-pipelines-tab.spec.ts) reads them
      // all, a branch's Runs tab the same list.
      runs: [
        {
          id: 9003,
          name: 'CI',
          display_title: 'Split the invoice exporter',
          status: 'in_progress',
          conclusion: null,
          head_branch: 'develop',
          run_started_at: '2026-09-23T08:00:00Z',
          updated_at: '2026-09-23T08:01:00Z',
          actor: { login: 'grace' },
        },
        {
          id: 9002,
          name: 'CI',
          display_title: 'Retry failed invoices',
          status: 'completed',
          conclusion: 'failure',
          head_branch: 'feature/retry-invoices',
          run_started_at: '2026-09-22T14:05:00Z',
          updated_at: '2026-09-22T14:07:12Z',
          actor: { login: 'ada' },
        },
        {
          id: 9001,
          name: 'Deploy',
          display_title: 'Release 2.0',
          status: 'completed',
          conclusion: 'success',
          head_branch: 'main',
          run_started_at: '2026-09-21T09:30:00Z',
          updated_at: '2026-09-21T09:34:05Z',
          actor: { login: 'ada' },
        },
      ],
    });
  }
  return GITHUB_ACTIONS.get(fullName);
}

/** The variables endpoints of one set: list, create, change, delete. */
function handleActionsVariables(request, response, list, name) {
  if (!name) {
    if (request.method === 'GET') {
      return json(response, 200, { total_count: list.length, variables: list });
    }
    if (request.method === 'POST') {
      void readBody(request).then((body) => {
        if (list.some((variable) => variable.name === body.name)) {
          return error(response, 409, 'variable_exists', 'Variable already exists');
        }
        list.push({ name: body.name, value: body.value ?? '' });
        json(response, 201, {});
      });
      return;
    }
    return error(response, 405, 'method_not_allowed');
  }
  const index = list.findIndex((variable) => variable.name === decodeURIComponent(name));
  if (index === -1) return error(response, 404, 'not_found', 'Not Found');
  if (request.method === 'DELETE') {
    list.splice(index, 1);
    response.writeHead(204);
    return response.end();
  }
  if (request.method === 'PATCH') {
    void readBody(request).then((body) => {
      list[index] = { name: body.name ?? list[index].name, value: body.value ?? list[index].value };
      response.writeHead(204);
      response.end();
    });
    return;
  }
  return error(response, 405, 'method_not_allowed');
}

/**
 * Self-hosted runners for the Targets page (ci-targets.spec.ts), on an
 * organization or workspace named `e2e-ci-*`: two on each host. GitHub's
 * through a GitHub App's installation token (the JWT is not checked, as
 * nothing here holds the App's public key; the token it returns is what
 * the runner list requires); Bitbucket's from the workspace's runners
 * endpoint, to the token its token endpoint gives the code hosts' test
 * OAuth consumer (e2e/support/code-host.ts) by client credentials.
 */
const BITBUCKET_CONSUMER = `Basic ${Buffer.from('e2e-bitbucket-client:e2e-bitbucket-secret').toString('base64')}`;
const BITBUCKET_CONSUMER_TOKEN = 'bb_e2e_consumer';
const CI_RUNNERS = {
  github: [
    {
      id: 101,
      name: 'workers-02',
      os: 'linux',
      status: 'online',
      busy: true,
      labels: [{ name: 'self-hosted' }, { name: 'Linux' }, { name: 'onprem-workers' }],
    },
    {
      id: 102,
      name: 'build-mac-01',
      os: 'macos',
      status: 'online',
      busy: false,
      labels: [{ name: 'self-hosted' }, { name: 'macOS' }, { name: 'ARM64' }],
    },
  ],
  bitbucket: [
    {
      uuid: '{e2e-runner-1}',
      name: 'workers-01',
      labels: ['self.hosted', 'linux', 'onprem-workers'],
      state: { status: 'ONLINE' },
    },
    {
      uuid: '{e2e-runner-2}',
      name: 'dmz-edge-01',
      labels: ['self.hosted', 'linux', 'dmz'],
      state: { status: 'OFFLINE' },
    },
  ],
  labs: [
    {
      uuid: '{e2e-runner-3}',
      name: 'labs-01',
      labels: ['self.hosted', 'linux', 'labs'],
      state: { status: 'ONLINE' },
    },
  ],
};

function handleCiRunners(request, url, response) {
  const gh = /^\/github\/orgs\/(e2e-ci-[^/]+)\/(installation|actions\/runners)$/.exec(url.pathname);
  if (gh && gh[2] === 'installation')
    return json(response, 200, { id: 9001, account: { login: gh[1] } });
  if (
    request.method === 'POST' &&
    url.pathname === '/github/app/installations/9001/access_tokens'
  ) {
    return json(response, 201, {
      token: 'ghs_e2e_installation',
      expires_at: '2099-01-01T00:00:00Z',
    });
  }
  if (gh && gh[2] === 'actions/runners') {
    if (request.headers.authorization !== 'Bearer ghs_e2e_installation')
      return error(response, 401, 'unauthorized');
    return json(response, 200, {
      total_count: CI_RUNNERS.github.length,
      runners: CI_RUNNERS.github,
    });
  }
  if (request.method === 'POST' && url.pathname === '/bitbucket/site/oauth2/access_token') {
    void readText(request).then((body) => {
      if (new URLSearchParams(body).get('grant_type') !== 'client_credentials')
        return json(response, 400, { error: 'unsupported_grant_type' });
      if (request.headers.authorization !== BITBUCKET_CONSUMER)
        return json(response, 400, { error: 'invalid_client' });
      return json(response, 200, {
        access_token: BITBUCKET_CONSUMER_TOKEN,
        token_type: 'bearer',
        expires_in: 7200,
        scopes: 'runner',
      });
    });
    return;
  }
  if (
    /^\/bitbucket\/2\.0\/workspaces\/e2e-ci-[^/]+\/pipelines-config\/runners$/.test(url.pathname)
  ) {
    if (request.headers.authorization !== `Bearer ${BITBUCKET_CONSUMER_TOKEN}`)
      return error(response, 401, 'unauthorized');
    // A second workspace has a runner of its own, so the page can show each account's count.
    return json(response, 200, {
      pagelen: 100,
      values: url.pathname.includes('/e2e-ci-labs/') ? CI_RUNNERS.labs : CI_RUNNERS.bitbucket,
    });
  }
  // The workspace's webhooks, as the Targets page reads them with the
  // service account: none registered. Registering one is not stood in for
  // (the press comes back refused), so nothing is kept here.
  if (
    request.method === 'GET' &&
    /^\/bitbucket\/2\.0\/workspaces\/e2e-ci-[^/]+\/hooks$/.test(url.pathname)
  ) {
    if (request.headers.authorization !== `Bearer ${BITBUCKET_CONSUMER_TOKEN}`)
      return error(response, 401, 'unauthorized');
    return json(response, 200, { pagelen: 100, values: [] });
  }
  // What Bitbucket says each event a workspace webhook can ask for is.
  if (request.method === 'GET' && url.pathname === '/bitbucket/2.0/hook_events/workspace') {
    return json(response, 200, {
      pagelen: 100,
      values: [
        {
          event: 'repo:commit_status_updated',
          category: 'Repository',
          label: 'Build status updated',
          description: 'Whenever a build status is updated',
        },
      ],
    });
  }
  return null;
}

/** GitHub's REST API as far as the Actions page and its chat tools reach. */
function handleGitHubActions(request, url, response) {
  const path = url.pathname.slice('/github'.length);
  const match = /^\/repos\/([^/]+)\/([^/]+)\/(.*)$/.exec(path);
  if (!match) return error(response, 404, 'not_found', 'Not Found');
  const state = actionsOf(`${match[1]}/${match[2]}`);
  const rest = match[3];
  if (rest === 'actions/permissions') {
    if (request.method === 'GET') {
      return json(response, 200, { enabled: state.enabled, allowed_actions: 'all' });
    }
    if (request.method === 'PUT') {
      void readBody(request).then((body) => {
        state.enabled = body.enabled === true;
        response.writeHead(204);
        response.end();
      });
      return;
    }
  }
  if (rest === 'actions/runs') {
    return json(response, 200, { total_count: state.runs.length, workflow_runs: state.runs });
  }
  const repoVariables = /^actions\/variables(?:\/([^/]+))?$/.exec(rest);
  if (repoVariables)
    return handleActionsVariables(request, response, state.variables, repoVariables[1]);
  const repoSecrets = /^actions\/secrets(?:\/([^/]+))?$/.exec(rest);
  if (repoSecrets) return handleActionsSecrets(request, response, state.secrets, repoSecrets[1]);
  // The branches the Environments page offers to assign.
  if (rest === 'branches') {
    return json(
      response,
      200,
      ['main', 'develop', 'release/2.0'].map((name, index) => ({
        name,
        commit: { sha: `${index}a1b2c3d4e5f6`.padEnd(40, '0') },
      }))
    );
  }
  // One environment: whether it is there, and making it.
  const oneEnvironment = /^environments\/([^/]+)$/.exec(rest);
  if (oneEnvironment) {
    const name = decodeURIComponent(oneEnvironment[1]);
    const found = state.environments.find((entry) => entry.name === name);
    if (request.method === 'PUT') {
      if (!found) state.environments.push({ name, variables: [], secrets: [] });
      return json(response, 200, { name });
    }
    return found ? json(response, 200, { name }) : error(response, 404, 'not_found', 'Not Found');
  }
  if (rest === 'environments') {
    return json(response, 200, {
      total_count: state.environments.length,
      environments: state.environments.map((environment) => ({ name: environment.name })),
    });
  }
  const environment = /^environments\/([^/]+)\/(variables|secrets)(?:\/([^/]+))?$/.exec(rest);
  if (environment) {
    const found = state.environments.find(
      (entry) => entry.name === decodeURIComponent(environment[1])
    );
    if (!found) return error(response, 404, 'not_found', 'Not Found');
    if (environment[2] === 'secrets') {
      return handleActionsSecrets(request, response, found.secrets, environment[3]);
    }
    return handleActionsVariables(request, response, found.variables, environment[3]);
  }
  const workflowDir = /^contents\/\.github\/workflows$/.exec(rest);
  if (workflowDir) {
    if (state.workflows.size === 0) return error(response, 404, 'not_found', 'Not Found');
    return json(
      response,
      200,
      [...state.workflows.keys()].map((name) => ({
        type: 'file',
        name,
        path: `.github/workflows/${name}`,
      }))
    );
  }
  const workflowFile = /^contents\/\.github\/workflows\/([^/]+)$/.exec(rest);
  if (workflowFile) {
    const name = decodeURIComponent(workflowFile[1]);
    if (request.method === 'GET') {
      const text = state.workflows.get(name);
      if (text === undefined) return error(response, 404, 'not_found', 'Not Found');
      return json(response, 200, {
        type: 'file',
        name,
        sha: `sha-${name}`,
        content: Buffer.from(text, 'utf8').toString('base64'),
      });
    }
    if (request.method === 'PUT') {
      void readBody(request).then((body) => {
        state.workflows.set(name, Buffer.from(body.content ?? '', 'base64').toString('utf8'));
        json(response, 201, { content: { sha: `sha-${name}` }, commit: { sha: 'c0ffee' } });
      });
      return;
    }
  }
  return error(response, 404, 'not_found', 'Not Found');
}

/**
 * The pipeline builder's repositories (`acme/pipeline-demo-*`,
 * pipeline-builder.spec.ts): their branches, the pull requests opened on
 * them, and a commit through the src endpoint kept on the branch it names
 * — so the file the builder puts on its own branch is not on main until
 * the pull request merges. The rest (variables, environments, the file on
 * main) is handleBitbucket's, by repository.
 */
const PIPELINE_DEMO = new Map();

/** A demo repository's UUID: fixed per name, as Bitbucket's is per repository. */
function pipelineDemoUuid(fullName) {
  const hex = Buffer.from(fullName).toString('hex').padEnd(12, '0').slice(-12);
  return `{00000000-0000-4000-8000-${hex}}`;
}

/** What develop has that main lacks, newest first, as Bitbucket lists commits. */
const PIPELINE_DEMO_COMMITS = [
  {
    hash: '8e41c2a9f0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5',
    message: 'Show the intake status on the case page',
    author: { raw: 'Priya Shah <priya@example.test>', user: { display_name: 'Priya Shah' } },
  },
  {
    hash: '71c0b3e9f0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5',
    message: 'Retry the address lookup once on a timeout',
    author: { raw: 'Jordan Lee <jordan@example.test>', user: { display_name: 'Jordan Lee' } },
  },
];

/**
 * Bitbucket Pipelines' OpenID Connect, stood in for: the stub signs a
 * step's token with a key of its own and publishes the key at the
 * workspace's issuer, `…/workspaces/{workspace}/pipelines-config/identity/oidc/keys.json`.
 * `POST /e2e/bitbucket-step-token` hands a spec the token a step would hold
 * in $BITBUCKET_STEP_OIDC_TOKEN (deployments.spec.ts).
 */
const OIDC_KEY = generateKeyPairSync('rsa', { modulusLength: 2048 });
const OIDC_JWK = {
  ...OIDC_KEY.publicKey.export({ format: 'jwk' }),
  kid: 'e2e-oidc',
  alg: 'RS256',
  use: 'sig',
};
const base64url = (value) => Buffer.from(value).toString('base64url');

function bitbucketStepToken(origin, body) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', kid: 'e2e-oidc', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({
      iss: `${origin}/bitbucket/2.0/workspaces/${body.workspace ?? 'acme'}/pipelines-config/identity/oidc`,
      aud: 'ari:cloud:bitbucket::workspace/e2e',
      sub: `${body.repositoryUuid}:{step}`,
      repositoryUuid: body.repositoryUuid,
      branchName: body.branchName ?? 'main',
      iat: now,
      exp: now + 300,
    })
  );
  const signature = signWith('sha256', Buffer.from(`${header}.${payload}`), OIDC_KEY.privateKey);
  return `${header}.${payload}.${signature.toString('base64url')}`;
}

/** The commit a merge makes on a demo repository's destination branch. */
const PIPELINE_DEMO_MERGE_COMMIT = 'c0ffee5d4c3b';

function pipelineDemoOf(fullName) {
  if (!PIPELINE_DEMO.has(fullName)) {
    PIPELINE_DEMO.set(fullName, {
      branches: new Map([
        ['main', 'a1b2c3d4e5f6'],
        ['develop', 'f6e5d4c3b2a1'],
      ]),
      files: new Map(),
      // A repository named `…-watched-…` starts with a pull request open,
      // develop into main, for a chat to watch (pr-watch.spec.ts); one
      // named `…-watched-merged-…` with that pull request merged already.
      pulls: fullName.includes('-watched-')
        ? [
            {
              id: 1,
              title: 'Cap invoice retries',
              description: '',
              ...(fullName.includes('-watched-merged-')
                ? { state: 'MERGED', merge_commit: { hash: PIPELINE_DEMO_MERGE_COMMIT } }
                : { state: 'OPEN' }),
              source: { branch: { name: 'develop' }, commit: { hash: 'f6e5d4c3b2a1' } },
              destination: { branch: { name: 'main' } },
              author: { display_name: 'E2E Dev' },
              updated_on: '2026-09-01T00:00:00Z',
              links: { html: { href: `https://bitbucket.org/${fullName}/pull-requests/1` } },
            },
          ]
        : [],
    });
  }
  return PIPELINE_DEMO.get(fullName);
}

function handlePipelineDemo(request, url, response) {
  const found = /^\/bitbucket\/2\.0\/repositories\/(acme)\/(pipeline-demo-[^/]+)(?:\/(.*))?$/.exec(
    url.pathname
  );
  if (!found) return null;
  const fullName = `${found[1]}/${found[2]}`;
  const state = pipelineDemoOf(fullName);
  const rest = found[3] ?? '';
  // The repository itself, with the UUID its step tokens name it by.
  if (rest === '' && request.method === 'GET') {
    return json(response, 200, {
      uuid: pipelineDemoUuid(fullName),
      full_name: fullName,
      name: found[2],
      project: { key: 'DEMO' },
      mainbranch: { name: 'main' },
      updated_on: '2026-09-01T00:00:00Z',
    });
  }
  // What develop has that main lacks: `commits?include=develop&exclude=main`.
  if (rest === 'commits' && request.method === 'GET') {
    const include = url.searchParams.get('include');
    const exclude = url.searchParams.get('exclude');
    const merged = state.pulls.some(
      (pr) =>
        pr.state === 'MERGED' &&
        pr.source?.branch?.name === include &&
        pr.destination?.branch?.name === exclude
    );
    return json(response, 200, {
      values: include === 'develop' && exclude === 'main' && !merged ? PIPELINE_DEMO_COMMITS : [],
    });
  }
  // A pull request's build statuses: one pipeline, still running.
  const statuses = /^pullrequests\/(\d+)\/statuses$/.exec(rest);
  if (statuses && request.method === 'GET') {
    if (!state.pulls.some((p) => p.id === Number(statuses[1]))) {
      return error(response, 404, 'not_found');
    }
    return json(response, 200, {
      values: [{ key: 'pipeline', name: 'Pipeline', state: 'INPROGRESS' }],
    });
  }
  const pull = /^pullrequests\/(\d+)(\/merge)?$/.exec(rest);
  if (pull) {
    const pr = state.pulls.find((p) => p.id === Number(pull[1]));
    if (!pr) return error(response, 404, 'not_found');
    if (pull[2] && request.method === 'POST') {
      pr.state = 'MERGED';
      // The commit the merge made on the destination branch, as Bitbucket's answer names it.
      pr.merge_commit = { hash: PIPELINE_DEMO_MERGE_COMMIT };
      return json(response, 200, pr);
    }
    return json(response, 200, pr);
  }
  const match = [null, found[1], found[2], rest];
  if (!['refs/branches', 'pullrequests', 'src'].includes(rest)) return null;
  if (match[3] === 'refs/branches' && request.method === 'POST') {
    // A branch made from a commit, as Bitbucket's refs/branches POST does.
    void readBody(request).then((body) => {
      const name = body.name ?? '';
      const hash = body.target?.hash ?? '';
      if (!name || !hash) return error(response, 400, 'bad_request', 'name and target.hash');
      if (state.branches.has(name)) return error(response, 400, 'bad_request', `${name} exists`);
      state.branches.set(name, hash);
      json(response, 201, { name, target: { hash } });
    });
    return;
  }
  if (match[3] === 'refs/branches') {
    return json(response, 200, {
      values: [...state.branches].map(([name, hash]) => ({ name, target: { hash } })),
    });
  }
  if (match[3] === 'pullrequests' && request.method === 'GET') {
    const wanted = (url.searchParams.get('state') ?? 'OPEN').toUpperCase();
    return json(response, 200, { values: state.pulls.filter((pr) => pr.state === wanted) });
  }
  if (match[3] === 'pullrequests' && request.method === 'POST') {
    void readBody(request).then((body) => {
      const id = state.pulls.length + 1;
      const pr = {
        id,
        title: body.title ?? '',
        description: body.description ?? '',
        state: 'OPEN',
        source: body.source,
        destination: body.destination,
        author: { display_name: 'E2E Dev' },
        updated_on: new Date().toISOString(),
        links: { html: { href: `https://bitbucket.org/${fullName}/pull-requests/${id}` } },
      };
      state.pulls.push(pr);
      json(response, 201, pr);
    });
    return;
  }
  if (match[3] === 'src' && request.method === 'POST') {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const branch = form.get('branch') ?? 'main';
      const parents = form.get('parents');
      if (!state.branches.has(branch)) {
        // Bitbucket makes a branch it does not know from the parent named.
        if (!parents) return error(response, 400, 'bad_request', `No branch ${branch}`);
        state.branches.set(branch, parents);
      }
      state.files.set(branch, form.get('bitbucket-pipelines.yml') ?? '');
      state.branches.set(branch, `c${String(state.files.size).padStart(11, '0')}`);
      if (branch === 'main') pipelinesOf(fullName).configFile = state.files.get(branch);
      response.writeHead(201);
      response.end();
    });
    return;
  }
  return null;
}

function handleBitbucket(request, url, response) {
  const path = url.pathname.slice('/bitbucket/2.0'.length);
  const pipelinesConfig = /^\/repositories\/([^/]+)\/([^/]+)\/pipelines_config$/.exec(path);
  if (pipelinesConfig) {
    const state = pipelinesOf(`${pipelinesConfig[1]}/${pipelinesConfig[2]}`);
    if (request.method === 'PUT') {
      void readBody(request).then((body) => {
        state.enabled = body.enabled === true;
        json(response, 200, { enabled: state.enabled });
      });
      return;
    }
    return json(response, 200, { enabled: state.enabled });
  }
  const runs = /^\/repositories\/([^/]+)\/([^/]+)\/pipelines$/.exec(path);
  if (runs) {
    const state = pipelinesOf(`${runs[1]}/${runs[2]}`);
    if (request.method === 'POST') {
      // A run started from the page: pending, newest, by the person.
      void readBody(request).then((body) => {
        const target = body.target ?? {};
        const run = {
          uuid: `{run-${String(state.runs.length + 1).padStart(4, '0')}}`,
          build_number: state.runs.length + 1,
          state: { name: 'PENDING', stage: { name: 'PENDING' } },
          target: {
            ref_type: target.ref_type ?? 'branch',
            ref_name: target.ref_name ?? 'main',
            ...(target.selector ? { selector: target.selector } : {}),
          },
          creator: { display_name: 'E2E Dev' },
          created_on: new Date().toISOString(),
        };
        state.runs.unshift(run);
        json(response, 201, run);
      });
      return;
    }
    return json(response, 200, { values: state.runs });
  }
  // The branches the Environments page offers to assign, on any repository
  // (the pipeline-demo ones keep their own, in handlePipelineDemo).
  if (/^\/repositories\/[^/]+\/[^/]+\/refs\/branches$/.test(path) && request.method === 'GET') {
    return json(response, 200, {
      values: [
        { name: 'main', target: { hash: 'a1b2c3d4e5f6' } },
        { name: 'develop', target: { hash: 'f6e5d4c3b2a1' } },
      ],
    });
  }
  const repoVariables =
    /^\/repositories\/([^/]+)\/([^/]+)\/pipelines_config\/variables(?:\/([^/]+))?$/.exec(path);
  if (repoVariables) {
    const state = pipelinesOf(`${repoVariables[1]}/${repoVariables[2]}`);
    return handlePipelineVariables(request, response, state.variables, repoVariables[3]);
  }
  const environments = /^\/repositories\/([^/]+)\/([^/]+)\/environments$/.exec(path);
  if (environments) {
    const state = pipelinesOf(`${environments[1]}/${environments[2]}`);
    if (request.method === 'POST') {
      // A deployment environment made from the Variables tab.
      void readBody(request).then((body) => {
        const made = {
          uuid: `{${randomUUID()}}`,
          name: String(body.name ?? ''),
          environment_type: { name: body.environment_type?.name ?? 'Test' },
          rank: state.environments.length + 3,
          variables: [],
        };
        state.environments.push(made);
        json(response, 201, { uuid: made.uuid, name: made.name });
      });
      return;
    }
    return json(response, 200, {
      values: state.environments.map((environment) => {
        const rest = { ...environment };
        delete rest.variables;
        return rest;
      }),
    });
  }
  const environmentVariables =
    /^\/repositories\/([^/]+)\/([^/]+)\/deployments_config\/environments\/([^/]+)\/variables(?:\/([^/]+))?$/.exec(
      path
    );
  if (environmentVariables) {
    const state = pipelinesOf(`${environmentVariables[1]}/${environmentVariables[2]}`);
    const environment = state.environments.find(
      (candidate) => candidate.uuid === decodeURIComponent(environmentVariables[3])
    );
    if (!environment) return error(response, 404, 'not_found');
    return handlePipelineVariables(
      request,
      response,
      environment.variables,
      environmentVariables[4]
    );
  }
  // The membership listing the app reads (bare /workspaces is deprecated
  // and refuses newer tokens): workspace_access rows wrapping each workspace.
  if (path === '/user/workspaces') {
    return json(response, 200, {
      values: BITBUCKET.workspaces.map((workspace) => ({ administrator: true, workspace })),
    });
  }
  const projects = /^\/workspaces\/([^/]+)\/projects$/.exec(path);
  if (projects) {
    return json(response, 200, { values: BITBUCKET.projects[projects[1]] ?? [] });
  }
  const repos = /^\/repositories\/([^/]+)$/.exec(path);
  if (repos) {
    const q = url.searchParams.get('q') ?? '';
    const name = /name ~ "([^"]*)"/.exec(q)?.[1]?.toLowerCase() ?? '';
    const project = /project\.key = "([^"]*)"/.exec(q)?.[1] ?? '';
    return json(response, 200, {
      values: BITBUCKET.repos.filter(
        (repo) =>
          repo.full_name.startsWith(`${repos[1]}/`) &&
          (!name || repo.name.includes(name)) &&
          (!project || repo.project.key === project)
      ),
    });
  }
  const one = /^\/repositories\/([^/]+)\/([^/]+)$/.exec(path);
  if (one) {
    const [, workspace, slug] = one;
    const fullName = `${workspace}/${slug}`;
    if (request.method === 'POST') {
      // Repository creation: the new-project form's "Create new
      // repository" tab. An empty repo — no mainbranch until something
      // is pushed to it, same as the real, freshly created thing.
      // Re-creating the same full_name replaces it rather than refusing,
      // so re-running the suite against a stub left over from a previous
      // run behaves the same as a clean one.
      void readBody(request).then((body) => {
        const created = {
          full_name: fullName,
          name: body.name || slug,
          project: { key: body.project?.key ?? '' },
          updated_on: new Date().toISOString(),
        };
        const existing = BITBUCKET.repos.findIndex((entry) => entry.full_name === fullName);
        if (existing === -1) BITBUCKET.repos.push(created);
        else BITBUCKET.repos[existing] = created;
        json(response, 200, created);
      });
      return;
    }
    const repo = BITBUCKET.repos.find((entry) => entry.full_name === fullName);
    if (repo) return json(response, 200, repo);
    // The pipelines spec's repositories: one per Playwright project, kept
    // out of the browsable list so the new-project form's counts hold.
    if (workspace === 'acme' && slug.startsWith('pipelines-demo-')) {
      return json(response, 200, {
        full_name: fullName,
        name: slug,
        project: { key: 'BILL' },
        mainbranch: { name: 'main' },
        updated_on: '2026-09-01T00:00:00Z',
      });
    }
    return error(response, 404, 'not_found');
  }
  // A file committed from the page: the src endpoint's form post, the
  // file keyed by its path beside `message` and `branch`. 201, no body.
  const commit = /^\/repositories\/([^/]+)\/([^/]+)\/src$/.exec(path);
  if (commit && request.method === 'POST') {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const state = pipelinesOf(`${commit[1]}/${commit[2]}`);
      const text = form.get('bitbucket-pipelines.yml');
      if (typeof text === 'string') state.configFile = text;
      response.writeHead(201);
      response.end();
    });
    return;
  }
  const listing = /^\/repositories\/([^/]+)\/([^/]+)\/src\/([^/]+)\/(.*)$/.exec(path);
  if (listing && (listing[4] === '' || listing[4].endsWith('/'))) {
    const dir = decodeURIComponent(listing[4].replace(/\/$/, ''));
    const entries = TREE[dir];
    if (!entries) return error(response, 404, 'not_found');
    return json(response, 200, {
      values: entries.map((entry) =>
        entry.kind === 'dir'
          ? { type: 'commit_directory', path: entry.path }
          : { type: 'commit_file', path: entry.path, size: entry.sizeBytes }
      ),
    });
  }
  const file = /^\/repositories\/([^/]+)\/([^/]+)\/src\/([^/]+)\/(.+)$/.exec(path);
  if (file) {
    const name = decodeURIComponent(file[4]);
    if (name === 'bitbucket-pipelines.yml') {
      const state = pipelinesOf(`${file[1]}/${file[2]}`);
      if (state.configFile === null) return error(response, 404, 'not_found');
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      return response.end(state.configFile);
    }
    if (name !== 'README.md') return error(response, 404, 'not_found');
    const payload = README;
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    return response.end(payload);
  }
  return error(response, 404, 'not_found');
}

/**
 * Jira administration's custom field option endpoints, stood in for: the
 * app is pointed here with JIRA_ADMIN_API_BASE_URL, so applying a change
 * request from its review page runs against real wire shapes without
 * Atlassian. One option list per (site, field, context), seeded on first
 * read; the specs use a fresh site id per run, so a rerun against a stub
 * left running never sees the last run's options.
 */
const JIRA_OPTIONS = new Map();
let nextOptionId = 20000;

function jiraOptions(key) {
  if (!JIRA_OPTIONS.has(key)) {
    JIRA_OPTIONS.set(key, [
      { id: '10001', value: 'Customer', disabled: false },
      { id: '10002', value: 'Partner', disabled: false },
      { id: '10003', value: 'Legacy', disabled: false },
    ]);
  }
  return JIRA_OPTIONS.get(key);
}

function jiraError(response, status, message) {
  json(response, status, { errorMessages: [message], errors: {} });
}

/**
 * Spaces, per site: what creating one from a change request writes. A new
 * space's Administrators role starts with the group Jira's defaults would
 * put there, so applying has a member it must not add twice; components and
 * versions are refused twice by name, as Jira refuses them.
 */
const JIRA_SPACES = new Map();
let nextSpaceId = 30000;

function jiraSpaces(cloudId) {
  if (!JIRA_SPACES.has(cloudId)) {
    JIRA_SPACES.set(cloudId, new Map(seededSpaces().map((space) => [space.key, space])));
  }
  return JIRA_SPACES.get(cloudId);
}

/**
 * The company-managed spaces every site starts with: OPS, with its roles,
 * components and schemes (what a template is saved from), and HR, which
 * shares a screen with it. Their work types are the site's, read live.
 */
function seededSpaces() {
  const group = (groupId, name) => ({
    type: 'atlassian-group-role-actor',
    actorGroup: { name, displayName: name, groupId },
  });
  const base = {
    projectTypeKey: 'software',
    assigneeType: 'UNASSIGNED',
    style: 'classic',
    simplified: false,
    versions: [],
    seeded: true,
  };
  return [
    {
      ...base,
      id: '10000',
      key: 'OPS',
      name: 'Operations',
      lead: { accountId: 'acct-dana', displayName: 'Dana Admin' },
      components: [
        {
          id: '50001',
          name: 'Backend',
          description: 'Services and jobs',
          assigneeType: 'PROJECT_DEFAULT',
        },
        { id: '50002', name: 'Reports', assigneeType: 'PROJECT_LEAD' },
      ],
      roles: {
        10002: [group('g-admins', 'ops-admins')],
        10001: [group('g-users', 'jira-software-users')],
      },
    },
    {
      ...base,
      id: '10100',
      key: 'HELP',
      name: 'Help desk',
      projectTypeKey: 'service_desk',
      lead: { accountId: 'acct-dana', displayName: 'Dana Admin' },
      issueTypes: [
        { id: '10011', name: 'Incident', subtask: false },
        { id: '10012', name: 'Service request', subtask: false },
      ],
      components: [],
      roles: {},
    },
    {
      ...base,
      id: '10300',
      key: 'HR',
      name: 'People',
      lead: { accountId: 'acct-dana', displayName: 'Dana Admin' },
      components: [],
      roles: { 10002: [group('g-hr', 'hr-admins')] },
    },
  ];
}

/** A space as GET /project/{key} answers it: a seeded one with the site's live work types. */
function spaceWire(cloudId, space) {
  if (!space.seeded || space.issueTypes) return space;
  const issueTypes = jiraWorkTypeSite(cloudId).types.map(({ id, name, subtask }) => ({
    id,
    name,
    subtask,
  }));
  return { ...space, issueTypes };
}

const ROLE_NAMES = { 10002: 'Administrators', 10001: 'Developers' };

function handleJiraSpaces(request, url, response, cloudId, path) {
  const spaces = jiraSpaces(cloudId);
  if (request.method === 'GET' && path === '/rest/api/3/projectvalidate/key') {
    const key = url.searchParams.get('key') ?? '';
    return json(response, 200, {
      errorMessages: [],
      errors: spaces.has(key)
        ? { projectKey: 'A project with that project key already exists.' }
        : {},
    });
  }
  if (path === '/rest/api/3/project' && request.method === 'POST') {
    void readBody(request).then((body) => {
      if (spaces.has(body.key)) {
        return jiraError(response, 400, 'A project with that project key already exists.');
      }
      const space = {
        id: String(nextSpaceId++),
        key: body.key,
        name: body.name,
        created: body,
        components: [],
        versions: [],
        roles: {
          10002: [
            {
              type: 'atlassian-group-role-actor',
              actorGroup: { name: 'ops-admins', displayName: 'ops-admins', groupId: 'g-admins' },
            },
          ],
        },
      };
      spaces.set(body.key, space);
      json(response, 201, { id: Number(space.id), key: space.key });
    });
    return;
  }
  const one = /^\/rest\/api\/3\/project\/([^/]+)$/.exec(path);
  if (one && request.method === 'GET') {
    const space =
      spaces.get(one[1]) ?? [...spaces.values()].find((candidate) => candidate.id === one[1]);
    return space
      ? json(response, 200, spaceWire(cloudId, space))
      : jiraError(response, 404, 'No project.');
  }
  // Indexing a project asks for one of its issues first, to see that the
  // person can read it: a seeded space has none, an unknown one is
  // refused. A search of the person's words is the Library's. Any other
  // search is not the stub's to answer.
  if (path === '/rest/api/3/search/jql' && request.method === 'POST') {
    void readBody(request).then((body) => {
      // The Library's live search: the person's words, as Jira's own text
      // search. One issue comes back, named for the words asked.
      const words = /^text ~ "([^"]*)" ORDER BY updated DESC$/.exec(String(body.jql ?? ''));
      if (words) {
        return json(response, 200, {
          issues: [
            {
              key: 'OPS-7',
              fields: {
                summary: `Runbook for ${words[1]}`,
                status: { name: 'In Progress' },
                project: { name: 'Operations' },
                updated: new Date().toISOString(),
              },
            },
          ],
          isLast: true,
        });
      }
      const named = /^project = "([^"]*)"$/.exec(String(body.jql ?? ''));
      if (!named) return jiraError(response, 404, 'The stub does not answer that path.');
      if (!spaces.has(named[1])) {
        return jiraError(
          response,
          400,
          `The value '${named[1]}' does not exist for the field 'project'.`
        );
      }
      json(response, 200, { issues: [], isLast: true });
    });
    return;
  }
  const roleList = /^\/rest\/api\/3\/project\/([^/]+)\/role$/.exec(path);
  if (roleList && request.method === 'GET') {
    const space = spaces.get(roleList[1]);
    if (!space) return jiraError(response, 404, 'No project.');
    return json(
      response,
      200,
      Object.fromEntries(
        Object.entries(ROLE_NAMES).map(([id, name]) => [
          name,
          `https://stub.atlassian.net/rest/api/3/project/${space.id}/role/${id}`,
        ])
      )
    );
  }
  const schemeOf =
    /^\/rest\/api\/3\/project\/([^/]+)\/(permissionscheme|notificationscheme|issuesecuritylevelscheme)$/.exec(
      path
    );
  if (schemeOf && request.method === 'GET') {
    if (!spaces.get(schemeOf[1])) return jiraError(response, 404, 'No project.');
    const schemes = {
      permissionscheme: { id: 15, name: 'Internal permissions' },
      notificationscheme: { id: 16, name: 'Quiet notifications' },
    };
    const scheme = schemes[schemeOf[2]];
    return scheme
      ? json(response, 200, scheme)
      : jiraError(response, 404, 'No issue security scheme.');
  }
  const listing = /^\/rest\/api\/3\/project\/([^/]+)\/(components|versions)$/.exec(path);
  if (listing && request.method === 'GET') {
    const space = spaces.get(listing[1]);
    return space ? json(response, 200, space[listing[2]]) : jiraError(response, 404, 'No project.');
  }
  if (
    (path === '/rest/api/3/component' || path === '/rest/api/3/version') &&
    request.method === 'POST'
  ) {
    void readBody(request).then((body) => {
      const component = path.endsWith('/component');
      const space = component
        ? spaces.get(body.project)
        : [...spaces.values()].find((candidate) => candidate.id === String(body.projectId));
      if (!space) return jiraError(response, 404, 'No project.');
      const list = component ? space.components : space.versions;
      if (list.some((item) => item.name.toLowerCase() === String(body.name).toLowerCase())) {
        return jiraError(response, 400, `${body.name} already exists in this project.`);
      }
      const row = { id: String(nextSpaceId++), ...body };
      list.push(row);
      json(response, 201, row);
    });
    return;
  }
  const role = /^\/rest\/api\/3\/project\/([^/]+)\/role\/(\d+)$/.exec(path);
  if (role) {
    const space = spaces.get(role[1]);
    if (!space) return jiraError(response, 404, 'No project.');
    const actors = (space.roles[role[2]] ??= []);
    if (request.method === 'GET') return json(response, 200, { id: Number(role[2]), actors });
    if (request.method === 'POST') {
      void readBody(request).then((body) => {
        const groups = [
          ...(body.groupId ?? []).map((groupId) => ({ groupId, name: groupId })),
          ...(body.group ?? []).map((name) => ({ groupId: '', name })),
        ];
        for (const group of groups) {
          const held = actors.some(
            (actor) =>
              actor.actorGroup &&
              ((group.groupId && actor.actorGroup.groupId === group.groupId) ||
                actor.actorGroup.name === group.name)
          );
          // Jira refuses a member twice; so does the stub, so a double add fails loudly.
          if (held) return jiraError(response, 400, `Group ${group.name} is already a member.`);
          actors.push({ type: 'atlassian-group-role-actor', actorGroup: group });
        }
        for (const accountId of body.user ?? []) {
          if (actors.some((actor) => actor.actorUser?.accountId === accountId)) {
            return jiraError(response, 400, `User ${accountId} is already a member.`);
          }
          actors.push({ type: 'atlassian-user-role-actor', actorUser: { accountId } });
        }
        json(response, 200, { id: Number(role[2]), actors });
      });
      return;
    }
  }
  return jiraError(response, 404, 'The stub does not answer that path.');
}

/**
 * Custom fields and screens, per site, for putting a field on a space: a
 * field search, creating a field (which, as Jira does since CHANGE-3019,
 * comes with a context for every space), its contexts and their projects,
 * and OPS's three screens and their tabs. A field is refused twice on a
 * screen, as Jira refuses it.
 */
const JIRA_FIELDS = new Map();
let nextFieldId = 10500;
let nextContextId = 20000;
let nextTabId = 430;

function jiraFieldSite(cloudId) {
  if (!JIRA_FIELDS.has(cloudId)) {
    JIRA_FIELDS.set(cloudId, {
      // Source, a select list with a context of OPS's own (10200, its
      // options the three every context starts with) beside the global
      // one, for proposing option changes (lib/mcp-tools/jira-admin/changes.ts).
      fields: [
        {
          id: 'customfield_10100',
          name: 'Source',
          schema: {
            type: 'option',
            custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select',
          },
          searcherKey: 'com.atlassian.jira.plugin.system.customfieldtypes:multiselectsearcher',
          isLocked: false,
        },
      ],
      contexts: new Map([
        [
          'customfield_10100',
          [
            {
              id: '10199',
              name: 'Default Configuration Scheme for Source',
              isGlobalContext: true,
              isAnyIssueType: true,
              projectIds: [],
            },
            {
              id: '10200',
              name: 'Ops context',
              isGlobalContext: false,
              isAnyIssueType: true,
              projectIds: ['10000'],
            },
          ],
        ],
      ]),
      screens: new Map([
        [
          '40',
          {
            name: 'OPS: Edit/View',
            tabs: [
              { id: '400', name: 'Field Tab', fields: [] },
              { id: '401', name: 'Details', fields: [] },
            ],
          },
        ],
        ['41', { name: 'OPS: Create', tabs: [{ id: '410', name: 'Field Tab', fields: [] }] }],
        ['42', { name: 'Shared bug screen', tabs: [{ id: '420', name: 'Details', fields: [] }] }],
      ]),
    });
  }
  return JIRA_FIELDS.get(cloudId);
}

/** Jira's own fields a screen can show, beside the site's custom ones. */
const SYSTEM_FIELDS = { priority: 'Priority', labels: 'Labels' };

function fieldName(site, id) {
  return SYSTEM_FIELDS[id] ?? site.fields.find((field) => field.id === id)?.name ?? id;
}

function paged(url, all) {
  const startAt = Number(url.searchParams.get('startAt') ?? '0');
  const maxResults = Number(url.searchParams.get('maxResults') ?? '50');
  const values = all.slice(startAt, startAt + maxResults);
  return {
    startAt,
    maxResults,
    total: all.length,
    isLast: startAt + values.length >= all.length,
    values,
  };
}

function handleJiraFields(request, url, response, cloudId, path) {
  const site = jiraFieldSite(cloudId);
  if (path === '/rest/api/3/field/search' && request.method === 'GET') {
    const query = (url.searchParams.get('query') ?? '').toLowerCase();
    return json(
      response,
      200,
      paged(
        url,
        site.fields.filter((field) => field.name.toLowerCase().includes(query))
      )
    );
  }
  if (path === '/rest/api/3/field' && request.method === 'POST') {
    void readBody(request).then((body) => {
      const field = {
        id: `customfield_${nextFieldId++}`,
        name: body.name,
        description: body.description,
        schema: { type: 'option', custom: body.type },
        searcherKey: body.searcherKey,
      };
      site.fields.push(field);
      site.contexts.set(field.id, [
        {
          id: String(nextContextId++),
          name: `Default Configuration Scheme for ${body.name}`,
          isGlobalContext: true,
          isAnyIssueType: true,
          projectIds: [],
        },
      ]);
      json(response, 201, field);
    });
    return;
  }
  const contexts = /^\/rest\/api\/3\/field\/([^/]+)\/context(\/projectmapping)?$/.exec(path);
  if (contexts) {
    const list = site.contexts.get(contexts[1]);
    if (!list) return jiraError(response, 404, 'The custom field was not found.');
    if (request.method === 'GET' && contexts[2]) {
      return json(
        response,
        200,
        paged(
          url,
          list.flatMap((context) =>
            context.isGlobalContext
              ? [{ contextId: context.id, isGlobalContext: true }]
              : context.projectIds.map((projectId) => ({ contextId: context.id, projectId }))
          )
        )
      );
    }
    if (request.method === 'GET') {
      return json(
        response,
        200,
        paged(
          url,
          list.map(({ id, name, isGlobalContext, isAnyIssueType }) => ({
            id,
            name,
            isGlobalContext,
            isAnyIssueType,
          }))
        )
      );
    }
    if (request.method === 'POST' && !contexts[2]) {
      void readBody(request).then((body) => {
        const projectIds = body.projectIds ?? [];
        if (list.some((context) => context.projectIds.some((id) => projectIds.includes(id)))) {
          return jiraError(
            response,
            400,
            'A project is already assigned to a context of this field.'
          );
        }
        const context = {
          id: String(nextContextId++),
          name: body.name,
          isGlobalContext: projectIds.length === 0,
          isAnyIssueType: (body.issueTypeIds ?? []).length === 0,
          projectIds,
          issueTypeIds: body.issueTypeIds ?? [],
        };
        list.push(context);
        // A new context starts with no options (the 1b fixtures seed three).
        JIRA_OPTIONS.set(`${cloudId}|${contexts[1]}|${context.id}`, []);
        json(response, 201, context);
      });
      return;
    }
  }
  const on = /^\/rest\/api\/3\/field\/([^/]+)\/screens$/.exec(path);
  if (on && request.method === 'GET') {
    const holding = [...site.screens.entries()].flatMap(([id, screen]) => {
      const tab = screen.tabs.find((candidate) => candidate.fields.includes(on[1]));
      return tab
        ? [{ id: Number(id), name: screen.name, tab: { id: Number(tab.id), name: tab.name } }]
        : [];
    });
    return json(response, 200, paged(url, holding));
  }
  const available = /^\/rest\/api\/3\/screens\/([^/]+)\/availableFields$/.exec(path);
  if (available && request.method === 'GET') {
    const screen = site.screens.get(available[1]);
    if (!screen) return jiraError(response, 404, 'The screen was not found.');
    const shown = new Set(screen.tabs.flatMap((tab) => tab.fields));
    return json(
      response,
      200,
      [...Object.keys(SYSTEM_FIELDS), ...site.fields.map((field) => field.id)]
        .filter((id) => !shown.has(id))
        .map((id) => ({ id, name: fieldName(site, id) }))
    );
  }
  const tabs = /^\/rest\/api\/3\/screens\/([^/]+)\/tabs(?:\/([^/]+)\/fields)?$/.exec(path);
  if (tabs) {
    const screen = site.screens.get(tabs[1]);
    if (!screen) return jiraError(response, 404, 'The screen was not found.');
    if (request.method === 'GET' && !tabs[2]) {
      return json(
        response,
        200,
        screen.tabs.map((tab) => ({ id: Number(tab.id), name: tab.name }))
      );
    }
    const tab = screen.tabs.find((candidate) => candidate.id === tabs[2]);
    if (!tab) return jiraError(response, 404, 'The screen tab was not found.');
    if (request.method === 'GET') {
      return json(
        response,
        200,
        tab.fields.map((id) => ({ id, name: fieldName(site, id) }))
      );
    }
    if (request.method === 'POST') {
      void readBody(request).then((body) => {
        if (screen.tabs.some((candidate) => candidate.fields.includes(body.fieldId))) {
          return jiraError(response, 400, 'The field is already on the screen.');
        }
        tab.fields.push(body.fieldId);
        json(response, 200, { id: body.fieldId, name: body.fieldId });
      });
      return;
    }
  }
  // Changes to a screen (lib/jira-admin/screen-changes.ts): a field off a
  // tab or moved on it, a tab added or renamed, the screen renamed.
  const tabField =
    /^\/rest\/api\/3\/screens\/([^/]+)\/tabs\/([^/]+)\/fields\/([^/]+)(\/move)?$/.exec(path);
  if (tabField) {
    const screen = site.screens.get(tabField[1]);
    const tab = screen?.tabs.find((candidate) => candidate.id === tabField[2]);
    if (!screen || !tab) return jiraError(response, 404, 'The screen tab was not found.');
    const index = tab.fields.indexOf(tabField[3]);
    if (index < 0) return jiraError(response, 404, 'The field is not on the screen tab.');
    if (request.method === 'DELETE' && !tabField[4]) {
      tab.fields.splice(index, 1);
      response.statusCode = 204;
      return response.end();
    }
    if (request.method === 'POST' && tabField[4]) {
      void readBody(request).then((body) => {
        const [field] = tab.fields.splice(index, 1);
        const at =
          body.position === 'First'
            ? 0
            : body.position === 'Last'
              ? tab.fields.length
              : body.position === 'Earlier'
                ? Math.max(0, index - 1)
                : Math.min(tab.fields.length, index + 1);
        tab.fields.splice(at, 0, field);
        response.statusCode = 204;
        response.end();
      });
      return;
    }
  }
  const tabOne = /^\/rest\/api\/3\/screens\/([^/]+)\/tabs\/([^/]+)$/.exec(path);
  if (tabOne && request.method === 'PUT') {
    const screen = site.screens.get(tabOne[1]);
    const tab = screen?.tabs.find((candidate) => candidate.id === tabOne[2]);
    if (!tab) return jiraError(response, 404, 'The screen tab was not found.');
    void readBody(request).then((body) => {
      tab.name = body.name;
      json(response, 200, { id: Number(tab.id), name: tab.name });
    });
    return;
  }
  const tabList = /^\/rest\/api\/3\/screens\/([^/]+)\/tabs$/.exec(path);
  if (tabList && request.method === 'POST') {
    const screen = site.screens.get(tabList[1]);
    if (!screen) return jiraError(response, 404, 'The screen was not found.');
    void readBody(request).then((body) => {
      if (screen.tabs.some((tab) => tab.name.toLowerCase() === String(body.name).toLowerCase())) {
        return jiraError(response, 400, 'A tab with that name already exists.');
      }
      const tab = { id: String(nextTabId++), name: body.name, fields: [] };
      screen.tabs.push(tab);
      json(response, 200, { id: Number(tab.id), name: tab.name });
    });
    return;
  }
  if (path === '/rest/api/3/screens' && request.method === 'GET') {
    const ids = url.searchParams.getAll('id');
    return json(
      response,
      200,
      paged(
        url,
        [...site.screens.entries()]
          .filter(([id]) => ids.length === 0 || ids.includes(id))
          .map(([id, screen]) => ({ id: Number(id), name: screen.name }))
      )
    );
  }
  const screenOne = /^\/rest\/api\/3\/screens\/([^/]+)$/.exec(path);
  if (screenOne && request.method === 'PUT') {
    const screen = site.screens.get(screenOne[1]);
    if (!screen) return jiraError(response, 404, 'The screen was not found.');
    void readBody(request).then((body) => {
      screen.name = body.name;
      json(response, 200, { id: Number(screenOne[1]), name: screen.name });
    });
    return;
  }
  return jiraError(response, 404, 'The stub does not answer that path.');
}

/**
 * Work types and the schemes a space runs on, per site, for adding a work
 * type to OPS (lib/jira-admin/work-type.ts): the site's work types and
 * icons, OPS's work type, screens and workflow schemes with their
 * mappings, and the bulk workflow scheme read and update, which carries a
 * version Jira bumps on every change. And a service desk's request types,
 * for HELP (lib/jira-admin/request-type.ts): the create takes the JSM
 * grant, through the same stand-in.
 */
const JIRA_WORK_TYPES = new Map();
let nextWorkTypeId = 10050;
let nextRequestTypeId = 11000;

function jiraWorkTypeSite(cloudId) {
  if (!JIRA_WORK_TYPES.has(cloudId)) {
    JIRA_WORK_TYPES.set(cloudId, {
      types: [
        { id: '10001', name: 'Task', subtask: false, hierarchyLevel: 0, avatarId: 10318 },
        { id: '10002', name: 'Bug', subtask: false, hierarchyLevel: 0, avatarId: 10303 },
      ],
      // Scheme 11, OPS's — and HR's, so a proposal names HR.
      issueTypeScheme: { id: '11', name: 'OPS work types', issueTypeIds: ['10001', '10002'] },
      screensScheme: {
        id: '12',
        name: 'OPS screens',
        mappings: [
          { issueTypeId: '10002', screenSchemeId: '31' },
          { issueTypeId: 'default', screenSchemeId: '30' },
        ],
      },
      workflowScheme: {
        id: '13',
        name: 'OPS workflows',
        version: { id: 'v-1', versionNumber: 1 },
        defaultWorkflow: { id: 'wf-simple', name: 'Simple workflow' },
        workflowsForIssueTypes: [
          { workflow: { id: 'wf-bug', name: 'Bug workflow' }, issueTypeIds: ['10002'] },
        ],
      },
      requestTypes: [],
    });
  }
  return JIRA_WORK_TYPES.get(cloudId);
}

function handleJiraWorkTypes(request, url, response, cloudId, path) {
  const site = jiraWorkTypeSite(cloudId);
  if (path === '/rest/api/3/issuetype' && request.method === 'GET') {
    return json(response, 200, site.types);
  }
  if (path === '/rest/api/3/issuetype' && request.method === 'POST') {
    void readBody(request).then((body) => {
      if (site.types.some((type) => type.name.toLowerCase() === String(body.name).toLowerCase())) {
        return jiraError(response, 409, 'An issue type with this name already exists.');
      }
      const type = {
        id: String(nextWorkTypeId++),
        name: body.name,
        description: body.description,
        subtask: body.hierarchyLevel === -1,
        hierarchyLevel: body.hierarchyLevel ?? 0,
        avatarId: 10300,
      };
      site.types.push(type);
      json(response, 201, type);
    });
    return;
  }
  const typeOne = /^\/rest\/api\/3\/issuetype\/([^/]+)$/.exec(path);
  if (typeOne && request.method === 'PUT') {
    const type = site.types.find((candidate) => candidate.id === typeOne[1]);
    if (!type) return jiraError(response, 404, 'The issue type was not found.');
    void readBody(request).then((body) => {
      if (body.avatarId !== undefined) type.avatarId = body.avatarId;
      if (body.name) type.name = body.name;
      if (body.description !== undefined) type.description = body.description;
      json(response, 200, type);
    });
    return;
  }
  if (path === '/rest/api/3/avatar/issuetype/system' && request.method === 'GET') {
    return json(response, 200, {
      system: [
        { id: '10303', fileName: '10303_bug.png', urls: { '48x48': 'https://stub/bug.png' } },
        { id: '10315', fileName: '10315_story.png', urls: { '48x48': 'https://stub/story.png' } },
        { id: '10318', fileName: '10318_task.png', urls: { '48x48': 'https://stub/task.png' } },
      ],
    });
  }
  if (path === '/rest/api/3/project/search' && request.method === 'GET') {
    return json(
      response,
      200,
      paged(url, [
        { id: '10000', key: 'OPS' },
        { id: '10300', key: 'HR' },
      ])
    );
  }
  if (path === '/rest/api/3/issuetypescheme/project' && request.method === 'GET') {
    const scheme = site.issueTypeScheme;
    const wanted = url.searchParams.getAll('projectId');
    const projectIds = ['10000', '10300'].filter((id) => wanted.includes(id));
    return json(
      response,
      200,
      paged(
        url,
        projectIds.length > 0
          ? [{ issueTypeScheme: { id: scheme.id, name: scheme.name }, projectIds }]
          : []
      )
    );
  }
  if (path === '/rest/api/3/issuetypescheme/mapping' && request.method === 'GET') {
    const scheme = site.issueTypeScheme;
    return json(
      response,
      200,
      paged(
        url,
        scheme.issueTypeIds.map((issueTypeId) => ({ issueTypeSchemeId: scheme.id, issueTypeId }))
      )
    );
  }
  const addToScheme = /^\/rest\/api\/3\/issuetypescheme\/([^/]+)\/issuetype$/.exec(path);
  if (addToScheme && request.method === 'PUT') {
    if (addToScheme[1] !== site.issueTypeScheme.id) {
      return jiraError(response, 404, 'The issue type scheme was not found.');
    }
    void readBody(request).then((body) => {
      for (const id of body.issueTypeIds ?? []) {
        if (site.issueTypeScheme.issueTypeIds.includes(id)) {
          return jiraError(response, 400, 'The issue type is already in the scheme.');
        }
        site.issueTypeScheme.issueTypeIds.push(id);
      }
      response.statusCode = 204;
      response.end();
    });
    return;
  }
  if (path === '/rest/api/3/issuetypescreenscheme/project' && request.method === 'GET') {
    const scheme = site.screensScheme;
    return json(response, 200, {
      values: [
        { issueTypeScreenScheme: { id: scheme.id, name: scheme.name }, projectIds: ['10000'] },
      ],
    });
  }
  if (path === '/rest/api/3/issuetypescreenscheme/mapping' && request.method === 'GET') {
    const scheme = site.screensScheme;
    return json(
      response,
      200,
      paged(
        url,
        scheme.mappings.map((mapping) => ({ issueTypeScreenSchemeId: scheme.id, ...mapping }))
      )
    );
  }
  const screensMapping = /^\/rest\/api\/3\/issuetypescreenscheme\/([^/]+)\/mapping$/.exec(path);
  if (screensMapping && request.method === 'PUT') {
    if (screensMapping[1] !== site.screensScheme.id) {
      return jiraError(response, 404, 'The issue type screen scheme was not found.');
    }
    void readBody(request).then((body) => {
      for (const mapping of body.issueTypeMappings ?? []) {
        if (site.screensScheme.mappings.some((held) => held.issueTypeId === mapping.issueTypeId)) {
          return jiraError(response, 400, 'The issue type is mapped already.');
        }
        site.screensScheme.mappings.push({
          issueTypeId: mapping.issueTypeId,
          screenSchemeId: mapping.screenSchemeId,
        });
      }
      response.statusCode = 204;
      response.end();
    });
    return;
  }
  if (path === '/rest/api/3/screenscheme' && request.method === 'GET') {
    // OPS creates on its own screen and edits and views on the shared bug
    // screen, which HR's work type screen scheme (14) uses too.
    const schemes = {
      30: {
        name: 'OPS screen scheme',
        screens: { create: 41, default: 42 },
        issueTypeScreenSchemes: [{ id: '12' }],
      },
      31: {
        name: 'Bug screen scheme',
        screens: { default: 42 },
        issueTypeScreenSchemes: [{ id: '12' }, { id: '14' }],
      },
    };
    const ids = url.searchParams.getAll('id');
    const expand = url.searchParams.get('expand') === 'issueTypeScreenSchemes';
    return json(response, 200, {
      isLast: true,
      values: Object.entries(schemes)
        .filter(([id]) => (ids.length > 0 ? ids.includes(id) : expand))
        .map(([id, scheme]) => ({
          id: Number(id),
          name: scheme.name,
          screens: scheme.screens,
          ...(expand ? { issueTypeScreenSchemes: scheme.issueTypeScreenSchemes } : {}),
        })),
    });
  }
  const screensProjects = /^\/rest\/api\/3\/issuetypescreenscheme\/([^/]+)\/project$/.exec(path);
  if (screensProjects && request.method === 'GET') {
    const projects = {
      12: [{ id: '10000', key: 'OPS' }],
      14: [{ id: '10300', key: 'HR' }],
    };
    return json(response, 200, paged(url, projects[screensProjects[1]] ?? []));
  }
  if (path === '/rest/api/3/issuetypescheme' && request.method === 'GET') {
    const scheme = site.issueTypeScheme;
    const ids = url.searchParams.getAll('id');
    return json(
      response,
      200,
      paged(url, ids.includes(scheme.id) ? [{ id: scheme.id, name: scheme.name }] : [])
    );
  }
  if (path === '/rest/api/3/issuetypescreenscheme' && request.method === 'GET') {
    const scheme = site.screensScheme;
    const ids = url.searchParams.getAll('id');
    return json(
      response,
      200,
      paged(url, ids.includes(scheme.id) ? [{ id: scheme.id, name: scheme.name }] : [])
    );
  }
  const workflowScheme = /^\/rest\/api\/3\/workflowscheme\/(\d+)(\/projectUsages)?$/.exec(path);
  if (workflowScheme && request.method === 'GET') {
    const scheme = site.workflowScheme;
    if (workflowScheme[1] !== scheme.id) {
      return jiraError(response, 404, 'The workflow scheme was not found.');
    }
    // OPS and HR run on it.
    return workflowScheme[2]
      ? json(response, 200, {
          workflowSchemeId: scheme.id,
          projects: { values: [{ id: '10000' }, { id: '10300' }] },
        })
      : json(response, 200, { id: Number(scheme.id), name: scheme.name });
  }
  if (path === '/rest/api/3/workflowscheme/project' && request.method === 'GET') {
    const scheme = site.workflowScheme;
    return json(response, 200, {
      values: [{ workflowScheme: { id: scheme.id, name: scheme.name }, projectIds: ['10000'] }],
    });
  }
  if (path === '/rest/api/3/workflowscheme/read' && request.method === 'POST') {
    void readBody(request).then((body) => {
      const scheme = site.workflowScheme;
      json(
        response,
        200,
        (body.workflowSchemeIds ?? []).includes(scheme.id)
          ? [
              {
                id: scheme.id,
                name: scheme.name,
                version: scheme.version,
                defaultWorkflow: scheme.defaultWorkflow,
                workflowsForIssueTypes: scheme.workflowsForIssueTypes,
              },
            ]
          : []
      );
    });
    return;
  }
  if (path === '/rest/api/3/workflowscheme/update' && request.method === 'POST') {
    void readBody(request).then((body) => {
      const scheme = site.workflowScheme;
      if (body.id !== scheme.id)
        return jiraError(response, 404, 'The workflow scheme was not found.');
      if (body.version?.versionNumber !== scheme.version.versionNumber) {
        return jiraError(response, 409, 'The workflow scheme has changed since it was read.');
      }
      const known = new Map([
        ['wf-bug', 'Bug workflow'],
        ['wf-simple', 'Simple workflow'],
        ['wf-incident', 'Incident workflow'],
      ]);
      scheme.workflowsForIssueTypes = (body.workflowsForIssueTypes ?? []).map((item) => ({
        workflow: { id: item.workflowId, name: known.get(item.workflowId) ?? item.workflowId },
        issueTypeIds: item.issueTypeIds,
      }));
      scheme.version = {
        id: `v-${scheme.version.versionNumber + 1}`,
        versionNumber: scheme.version.versionNumber + 1,
      };
      json(response, 200, {});
    });
    return;
  }
  if (path === '/rest/api/3/workflows/search' && request.method === 'GET') {
    const query = (url.searchParams.get('queryString') ?? '').toLowerCase();
    const all = [
      { id: 'wf-bug', name: 'Bug workflow' },
      { id: 'wf-simple', name: 'Simple workflow' },
      { id: 'wf-incident', name: 'Incident workflow' },
    ];
    return json(
      response,
      200,
      paged(
        url,
        all.filter((wf) => wf.name.toLowerCase().includes(query))
      )
    );
  }
  // The service desk for HELP, on the servicedeskapi.
  const desk = /^\/rest\/servicedeskapi\/servicedesk\/([^/]+)$/.exec(path);
  if (desk && request.method === 'GET') {
    if (desk[1] !== 'HELP' && desk[1] !== '3') return jiraError(response, 404, 'No service desk.');
    return json(response, 200, {
      id: '3',
      projectId: '10100',
      projectKey: 'HELP',
      projectName: 'Help desk',
    });
  }
  // One fixed request type with a form that carries required, enumerated
  // fields (id 9001 on desk 3), for the create-request card.
  const typeForm = /^\/rest\/servicedeskapi\/servicedesk\/3\/requesttype\/9001(\/field)?$/.exec(
    path
  );
  if (typeForm && request.method === 'GET') {
    if (!typeForm[1]) return json(response, 200, { id: '9001', name: 'Report an incident' });
    return json(response, 200, {
      requestTypeFields: [
        { fieldId: 'summary', name: 'Summary', required: true, jiraSchema: { type: 'string' } },
        { fieldId: 'description', name: 'Description', required: false },
        {
          fieldId: 'customfield_10010',
          name: 'Impact',
          required: true,
          jiraSchema: { type: 'option' },
          validValues: [
            { value: '20001', label: 'Single user' },
            { value: '20002', label: 'Whole site' },
          ],
        },
        {
          fieldId: 'components',
          name: 'Components',
          required: false,
          jiraSchema: { type: 'array', items: 'component' },
          validValues: [
            { value: '10042', label: 'Billing' },
            { value: '10043', label: 'Platform' },
          ],
        },
        {
          fieldId: 'priority',
          name: 'Priority',
          required: false,
          jiraSchema: { type: 'priority' },
          validValues: [
            { value: '2', label: 'High' },
            { value: '3', label: 'Medium' },
          ],
        },
      ],
    });
  }
  const requestTypes = /^\/rest\/servicedeskapi\/servicedesk\/([^/]+)\/requesttype$/.exec(path);
  if (requestTypes) {
    if (requestTypes[1] !== '3') return jiraError(response, 404, 'No service desk.');
    if (request.method === 'GET') {
      const query = (url.searchParams.get('searchQuery') ?? '').toLowerCase();
      return json(response, 200, {
        isLastPage: true,
        values: site.requestTypes.filter((type) => type.name.toLowerCase().includes(query)),
      });
    }
    if (request.method === 'POST') {
      if (request.headers['x-experimentalapi'] !== 'opt-in') {
        return json(response, 412, {
          errorMessage: 'This API is experimental; opt in with X-ExperimentalApi.',
        });
      }
      void readBody(request).then((body) => {
        if (
          site.requestTypes.some(
            (type) => type.name.toLowerCase() === String(body.name).toLowerCase()
          )
        ) {
          return json(response, 400, {
            errorMessage: 'A request type with this name already exists.',
          });
        }
        const type = {
          id: String(nextRequestTypeId++),
          name: body.name,
          description: body.description ?? '',
          helpText: body.helpText ?? '',
          issueTypeId: body.issueTypeId,
          groupIds: [],
          icon: { id: '10527' },
        };
        site.requestTypes.push(type);
        json(response, 200, type);
      });
      return;
    }
  }
  return jiraError(response, 404, 'The stub does not answer that path.');
}

/**
 * The Automation REST API, stood in for: reached through
 * JIRA_AUTOMATION_API_BASE_URL on the person's Atlassian API token, which
 * the delegate sends as HTTP Basic (email:token). A token that does not
 * look like one (ATATT…) is refused with a 401, the way Atlassian refuses
 * a revoked one — so the token route's "check it through the delegate"
 * step has something to check against. Two rules per site, in memory.
 */
const AUTOMATION = new Map();
let nextRuleId = 100;

function automationSite(cloudId) {
  if (!AUTOMATION.has(cloudId)) {
    AUTOMATION.set(cloudId, {
      lastAuthorization: null,
      rules: new Map([
        [
          'rule-1',
          {
            uuid: 'rule-1',
            name: 'Escalate outages',
            state: 'ENABLED',
            description: 'Pages on-call',
            labels: ['ops'],
            ruleScopeARIs: [`ari:cloud:jira:${cloudId}:project/10000`],
            created: 1700000000000,
            updated: 1700000000000,
            authorAccountId: 'acct-1',
            actor: { type: 'ACCOUNT_ID', actor: 'acct-1' },
            trigger: { id: 't-1', type: 'jira.issue.event.trigger:created', value: {} },
            components: [
              { id: 'c-1', type: 'jira.issue.comment', value: { comment: 'Paging' }, children: [] },
            ],
          },
        ],
        [
          'rule-2',
          {
            uuid: 'rule-2',
            name: 'Nightly tidy',
            state: 'DISABLED',
            description: '',
            labels: [],
            ruleScopeARIs: [],
            created: 1700000000000,
            updated: 1700000000000,
            authorAccountId: 'acct-1',
            actor: { type: 'ACCOUNT_ID', actor: 'acct-1' },
            trigger: { id: 't-2', type: 'jira.schedule.trigger', value: {} },
            components: [],
          },
        ],
      ]),
    });
  }
  return AUTOMATION.get(cloudId);
}

function summaryOfRule(rule) {
  const { trigger, components, ...summary } = rule;
  void trigger;
  void components;
  return summary;
}

function handleAutomation(request, url, response) {
  // The real path shape, product then site: …/automation/public/jira/{cloudId}/rest/v1/….
  const match = /^\/automation\/jira\/([^/]+)(\/.*)$/.exec(url.pathname);
  if (!match) return json(response, 404, { message: 'The stub does not answer that path.' });
  const [, cloudId, path] = match;
  const site = automationSite(cloudId);
  // The test reads what the delegate sent, without a token of its own.
  if (path === '/__last-authorization' && request.method === 'GET') {
    return json(response, 200, { authorization: site.lastAuthorization });
  }
  const authorization = request.headers.authorization ?? '';
  site.lastAuthorization = authorization;
  const basic = /^Basic (.+)$/.exec(authorization);
  const decoded = basic ? Buffer.from(basic[1], 'base64').toString('utf8') : '';
  const token = decoded.includes(':') ? decoded.slice(decoded.indexOf(':') + 1) : '';
  if (!decoded.includes('@') || !token.startsWith('ATATT')) {
    return json(response, 401, { message: 'Unauthorized; scope does not match' });
  }
  if (path === '/rest/v1/rule/summary' && (request.method === 'GET' || request.method === 'POST')) {
    const answer = (filter) => {
      const rules = [...site.rules.values()]
        .filter((rule) => !filter.state || rule.state === filter.state)
        .filter((rule) => !filter.scope || rule.ruleScopeARIs.includes(filter.scope))
        .map(summaryOfRule);
      json(response, 200, { data: rules, links: {} });
    };
    if (request.method === 'GET') return answer({});
    void readBody(request).then((body) => answer(body ?? {}));
    return;
  }
  if (path === '/rest/v1/rule' && request.method === 'POST') {
    void readBody(request).then((body) => {
      const rule = body?.rule;
      if (!rule || !rule.name || !rule.trigger || !Array.isArray(rule.components)) {
        return json(response, 400, { message: 'A rule needs a name, a trigger and components.' });
      }
      const uuid = `rule-${nextRuleId++}`;
      site.rules.set(uuid, { ...rule, uuid, created: Date.now(), updated: Date.now() });
      json(response, 201, { ruleUuid: uuid });
    });
    return;
  }
  const one = /^\/rest\/v1\/rule\/([^/?]+)(\/state)?(?:\?.*)?$/.exec(path);
  if (one) {
    const rule = site.rules.get(one[1]);
    if (!rule) return json(response, 404, { message: 'Rule not found.' });
    if (request.method === 'GET' && !one[2]) {
      return json(response, 200, { rule, connections: [] });
    }
    if (request.method === 'PUT' && one[2]) {
      void readBody(request).then((body) => {
        rule.state = body?.value === 'DISABLED' ? 'DISABLED' : 'ENABLED';
        rule.updated = Date.now();
        json(response, 200, {});
      });
      return;
    }
    if (request.method === 'PUT' && !one[2]) {
      void readBody(request).then((body) => {
        if (!body?.rule) return json(response, 400, { message: 'A rule is required.' });
        site.rules.set(rule.uuid, { ...body.rule, uuid: rule.uuid, updated: Date.now() });
        json(response, 200, { ruleUuid: rule.uuid });
      });
      return;
    }
  }
  const run = /^\/rest\/v1\/rule\/manual\/([^/]+)\/invocation$/.exec(path);
  if (run && request.method === 'POST') {
    const rule = site.rules.get(run[1]);
    if (!rule) return json(response, 404, { message: 'Rule not found.' });
    void readBody(request).then((body) => {
      // One answer per object, keyed by its ARI — built as entries, so a
      // caller-chosen key is never written onto an object as a property.
      const objects = Array.isArray(body?.objects) ? body.objects : [];
      const answers = Object.fromEntries(
        objects.filter((object) => typeof object === 'string').map((object) => [object, 'SUCCESS'])
      );
      json(response, 200, answers);
    });
    return;
  }
  return json(response, 404, { message: 'The stub does not answer that path.' });
}

/**
 * The site's own lookups a space proposal makes (lib/jira-admin/people.ts,
 * lib/jira-admin/space-config.ts): its project roles, its people and
 * groups, and its schemes by id — the ones OPS runs on.
 */
const JIRA_PEOPLE = [
  {
    accountId: 'acct-dana',
    accountType: 'atlassian',
    displayName: 'Dana Admin',
    emailAddress: 'dana@example.com',
    active: true,
  },
];
const JIRA_GROUPS = [
  { groupId: 'g-admins', name: 'ops-admins' },
  { groupId: 'g-users', name: 'jira-software-users' },
  { groupId: 'g-hr', name: 'hr-admins' },
];

function handleJiraSite(request, url, response, path) {
  if (request.method !== 'GET') return jiraError(response, 405, 'Method not allowed.');
  if (path === '/rest/api/3/role') {
    return json(
      response,
      200,
      Object.entries(ROLE_NAMES).map(([id, name]) => ({ id: Number(id), name }))
    );
  }
  if (path === '/rest/api/3/user') {
    const person = JIRA_PEOPLE.find(
      (candidate) => candidate.accountId === url.searchParams.get('accountId')
    );
    return person ? json(response, 200, person) : jiraError(response, 404, 'No user.');
  }
  if (path === '/rest/api/3/user/search') {
    const query = (url.searchParams.get('query') ?? '').toLowerCase();
    return json(
      response,
      200,
      JIRA_PEOPLE.filter(
        (person) =>
          person.displayName.toLowerCase().includes(query) ||
          person.emailAddress.toLowerCase().startsWith(query)
      )
    );
  }
  if (path === '/rest/api/3/group/bulk') {
    const names = url.searchParams.getAll('groupName');
    return json(
      response,
      200,
      paged(
        url,
        JIRA_GROUPS.filter((group) => names.includes(group.name))
      )
    );
  }
  // OPS is on the system default field configuration: no scheme row.
  if (path === '/rest/api/3/fieldconfigurationscheme/project') {
    return json(response, 200, paged(url, []));
  }
  const scheme = /^\/rest\/api\/3\/(permissionscheme|notificationscheme)\/(\d+)$/.exec(path);
  if (scheme) {
    const known = { permissionscheme: '15', notificationscheme: '16' };
    return scheme[2] === known[scheme[1]]
      ? json(response, 200, { id: Number(scheme[2]) })
      : jiraError(response, 404, 'No such scheme.');
  }
  return jiraError(response, 404, 'The stub does not answer that path.');
}

/**
 * Tickets a project's deliverable is tied to (lib/projects/ticket-cards.ts):
 * one in Jira, one in Service Management. Any other key is Jira's 404, as
 * for a ticket the person may not open.
 */
const JIRA_TICKETS = new Map([
  [
    'ENG-789',
    {
      summary: 'Login fails on Safari',
      status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    },
  ],
  [
    'HELP-12',
    {
      summary: 'Cannot reset my password',
      status: { name: 'Waiting for customer', statusCategory: { key: 'new' } },
    },
  ],
]);

function handleJiraAdmin(request, url, response) {
  const ticket = /^\/jira\/[^/]+\/rest\/api\/3\/issue\/([^/]+)$/.exec(url.pathname);
  if (ticket && request.method === 'GET') {
    const fields = JIRA_TICKETS.get(decodeURIComponent(ticket[1]));
    return fields
      ? json(response, 200, { key: ticket[1], fields })
      : jiraError(response, 404, 'Issue does not exist or you do not have permission to see it.');
  }
  const siteLookups =
    /^\/jira\/[^/]+(\/rest\/api\/3\/(?:role|user|user\/search|group\/bulk|fieldconfigurationscheme\/project|permissionscheme\/\d+|notificationscheme\/\d+))$/.exec(
      url.pathname
    );
  if (siteLookups) return handleJiraSite(request, url, response, siteLookups[1]);
  const workTypes =
    /^\/jira\/([^/]+)(\/rest\/api\/3\/(?:issuetype|avatar|issuetypescheme|issuetypescreenscheme|screenscheme|workflowscheme|workflows|project\/search)(?:\/.*)?|\/rest\/servicedeskapi\/.*)$/.exec(
      url.pathname
    );
  if (workTypes) return handleJiraWorkTypes(request, url, response, workTypes[1], workTypes[2]);
  const site =
    /^\/jira\/([^/]+)(\/rest\/api\/3\/(?:project|projectvalidate|component|version|search)(?:\/.*)?)$/.exec(
      url.pathname
    );
  if (site) return handleJiraSpaces(request, url, response, site[1], site[2]);
  const match =
    /^\/jira\/([^/]+)\/rest\/api\/3\/field\/([^/]+)\/context\/([^/]+)\/option(\/move)?$/.exec(
      url.pathname
    );
  const fields = /^\/jira\/([^/]+)(\/rest\/api\/3\/(?:field|screens)(?:\/.*)?)$/.exec(url.pathname);
  if (!match && fields) return handleJiraFields(request, url, response, fields[1], fields[2]);
  if (!match) return jiraError(response, 404, 'The stub does not answer that path.');
  const [, cloudId, fieldId, contextId, move] = match;
  const options = jiraOptions(`${cloudId}|${fieldId}|${contextId}`);
  const sameLevel = (a, b) => (a.optionId ?? null) === (b.optionId ?? null);

  if (request.method === 'GET' && !move) {
    const startAt = Number(url.searchParams.get('startAt') ?? '0');
    const maxResults = Number(url.searchParams.get('maxResults') ?? '100');
    const values = options.slice(startAt, startAt + maxResults);
    return json(response, 200, {
      startAt,
      maxResults,
      total: options.length,
      isLast: startAt + values.length >= options.length,
      values,
    });
  }
  void readBody(request).then((body) => {
    if (request.method === 'POST' && !move) {
      const created = [];
      for (const option of body.options ?? []) {
        const candidate = { value: option.value, optionId: option.optionId };
        if (
          options.some(
            (existing) => sameLevel(existing, candidate) && existing.value === option.value
          )
        ) {
          return jiraError(response, 400, `The option ${option.value} already exists.`);
        }
        const row = {
          id: String(nextOptionId++),
          value: option.value,
          disabled: option.disabled === true,
          ...(option.optionId ? { optionId: option.optionId } : {}),
        };
        options.push(row);
        created.push(row);
      }
      return json(response, 200, { options: created });
    }
    if (request.method === 'PUT' && !move) {
      const updates = body.options ?? [];
      // Jira's rule: any unknown id and nothing is updated.
      if (updates.some((update) => !options.some((option) => option.id === update.id))) {
        return jiraError(response, 404, 'One or more options were not found.');
      }
      for (const update of updates) {
        const option = options.find((candidate) => candidate.id === update.id);
        if (typeof update.value === 'string') option.value = update.value;
        if (typeof update.disabled === 'boolean') option.disabled = update.disabled;
      }
      return json(response, 200, {
        options: updates.map((update) => options.find((option) => option.id === update.id)),
      });
    }
    if (request.method === 'PUT' && move) {
      const ids = body.customFieldOptionIds ?? [];
      const moving = ids.map((id) => options.find((option) => option.id === id));
      if (moving.some((option) => !option)) {
        return jiraError(response, 404, 'One or more options were not found.');
      }
      const rest = options.filter((option) => !ids.includes(option.id));
      const ordered = body.position === 'Last' ? [...rest, ...moving] : [...moving, ...rest];
      options.splice(0, options.length, ...ordered);
      response.writeHead(204);
      return response.end();
    }
    return jiraError(response, 405, 'Method not allowed.');
  });
}

/**
 * Mistral OCR, one call per file. The file's own bytes decide how long it
 * takes: one that says SLOW is held for a few seconds, so a spec can see a
 * read in flight; any other file answers at once.
 */
async function handleMistralOcr(request, response) {
  if (request.method !== 'POST') return error(response, 405, 'method_not_allowed');
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  const document = body.document ?? {};
  const dataUrl = document.document_url ?? document.image_url ?? '';
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  if (bytes.includes('SLOW')) await new Promise((resolve) => setTimeout(resolve, 6000));
  const name = bytes.toString('utf8').match(/^[^\n]*/)?.[0] ?? '';
  // A photo of a car: read, and nothing in it to read.
  const markdown = bytes.includes('NOTEXT')
    ? ''
    : `# Scanned ${name.replace(/SLOW\s*/, '').trim()}\n\nTotal due: 1,250.00`;
  return json(response, 200, {
    pages: [{ index: 0, markdown }],
    usage_info: { pages_processed: 2 },
  });
}

/**
 * The web-search connector's Responses API, stood in for (the org's
 * web-search base URL points at /openai/v1): one search call and a cited
 * answer, in the shape Azure returns, echoing the query so a spec can see
 * its own words came back. A key of "bad-key" is refused as Azure refuses
 * one, so the failure path is drawn too.
 */
async function handleWebSearchResponses(request, response) {
  if (request.method !== 'POST') return error(response, 405, 'method_not_allowed');
  if (request.headers['api-key'] === 'bad-key') {
    return json(response, 401, {
      error: { code: '401', message: 'Access denied due to invalid subscription key.' },
    });
  }
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  const query = typeof body.input === 'string' ? body.input : '';
  return json(response, 200, {
    status: 'completed',
    output: [
      { type: 'web_search_call', status: 'completed', action: { type: 'search', query } },
      {
        type: 'message',
        content: [
          {
            type: 'output_text',
            text: `Stub search result for: ${query}`,
            annotations: [
              {
                type: 'url_citation',
                url: 'https://example.org/stub-source',
                title: 'Stub source',
              },
            ],
          },
        ],
      },
    ],
  });
}

/**
 * Microsoft Fabric, stood in for (the app is pointed at /fabric with
 * FABRIC_API_BASE_URL; the connect flow is the suite's own fake
 * OAuth). Stateless and the same for everyone: one workspace holding a
 * notebook, a data pipeline and a lakehouse with two tables. Asking for a
 * definition starts a long-running operation, as Fabric does: 202 with an
 * operation id that carries when it started, Running (with a percentage)
 * until FABRIC_DEFINITION_MS have passed, then Succeeded with the
 * definition as its result — so a spec sees the wait, then the arrival.
 */
const FABRIC_DEFINITION_MS = Number(process.env.FABRIC_STUB_DEFINITION_MS ?? '4000');
const FABRIC_WORKSPACE = '0f0f0f0f-0000-4000-8000-00000000f001';
const FABRIC_NOTEBOOK = '0f0f0f0f-0000-4000-8000-00000000f002';
const FABRIC_PIPELINE = '0f0f0f0f-0000-4000-8000-00000000f003';
const FABRIC_LAKEHOUSE = '0f0f0f0f-0000-4000-8000-00000000f004';
const FABRIC_ITEMS = [
  {
    id: FABRIC_NOTEBOOK,
    displayName: 'Load orders',
    type: 'Notebook',
    description: 'Bronze to silver',
  },
  { id: FABRIC_PIPELINE, displayName: 'Nightly load', type: 'DataPipeline', description: '' },
  { id: FABRIC_LAKEHOUSE, displayName: 'Bronze', type: 'Lakehouse', description: '' },
  {
    id: '0f0f0f0f-0000-4000-8000-00000000f005',
    displayName: 'Revenue',
    type: 'Report',
    description: '',
  },
].map((item) => ({ ...item, workspaceId: FABRIC_WORKSPACE }));
const FABRIC_NOTEBOOK_IPYNB = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { language_info: { name: 'python' } },
  cells: [
    { cell_type: 'markdown', metadata: {}, source: ['# Load orders\n', 'Bronze to silver.'] },
    {
      cell_type: 'code',
      metadata: {},
      execution_count: null,
      outputs: [],
      source: ['df = spark.read.table("bronze.orders")\n', 'df.write.saveAsTable("silver.orders")'],
    },
  ],
});
const FABRIC_PIPELINE_JSON = JSON.stringify({
  properties: {
    activities: [
      { name: 'Copy orders', type: 'Copy', dependsOn: [] },
      {
        name: 'Run Load orders',
        type: 'TridentNotebook',
        dependsOn: [{ activity: 'Copy orders', dependencyConditions: ['Succeeded'] }],
      },
    ],
  },
});

function fabricDefinition(kind) {
  const [path, text] =
    kind === 'notebook'
      ? ['notebook-content.ipynb', FABRIC_NOTEBOOK_IPYNB]
      : ['pipeline-content.json', FABRIC_PIPELINE_JSON];
  return {
    definition: {
      ...(kind === 'notebook' ? { format: 'ipynb' } : {}),
      parts: [
        { path, payload: Buffer.from(text).toString('base64'), payloadType: 'InlineBase64' },
        {
          path: '.platform',
          payload: Buffer.from('{"metadata":{"type":"Notebook"}}').toString('base64'),
          payloadType: 'InlineBase64',
        },
      ],
    },
  };
}

function handleFabric(request, url, response) {
  const path = url.pathname.replace(/^\/fabric\/v1/, '');
  if (!request.headers.authorization) return json(response, 401, { errorCode: 'Unauthorized' });
  if (request.method === 'GET' && path === '/workspaces') {
    return json(response, 200, {
      value: [
        { id: FABRIC_WORKSPACE, displayName: 'Sales Analytics', type: 'Workspace', capacityId: '' },
      ],
    });
  }
  if (request.method === 'GET' && path === `/workspaces/${FABRIC_WORKSPACE}`) {
    return json(response, 200, {
      id: FABRIC_WORKSPACE,
      displayName: 'Sales Analytics',
      type: 'Workspace',
    });
  }
  if (request.method === 'GET' && path === `/workspaces/${FABRIC_WORKSPACE}/items`) {
    const type = url.searchParams.get('type');
    return json(response, 200, {
      value: FABRIC_ITEMS.filter((item) => !type || item.type === type),
    });
  }
  if (
    request.method === 'GET' &&
    path === `/workspaces/${FABRIC_WORKSPACE}/lakehouses/${FABRIC_LAKEHOUSE}/tables`
  ) {
    return json(response, 200, {
      data: [
        {
          name: 'orders',
          type: 'Managed',
          format: 'Delta',
          location: 'abfss://onelake/Tables/orders',
        },
        {
          name: 'customers',
          type: 'Managed',
          format: 'Delta',
          location: 'abfss://onelake/Tables/customers',
        },
      ],
    });
  }
  const getDefinition = path.match(
    new RegExp(`^/workspaces/${FABRIC_WORKSPACE}/(notebooks|dataPipelines)/([^/]+)/getDefinition$`)
  );
  if (request.method === 'POST' && getDefinition) {
    const kind = getDefinition[1] === 'notebooks' ? 'notebook' : 'pipeline';
    const operationId = `${kind}.${Date.now()}`;
    response.writeHead(202, {
      Location: `${url.origin}/fabric/v1/operations/${operationId}`,
      'x-ms-operation-id': operationId,
      'Retry-After': '1',
    });
    response.end();
    return;
  }
  const operation = path.match(/^\/operations\/(notebook|pipeline)\.(\d+)(\/result)?$/);
  if (request.method === 'GET' && operation) {
    const elapsed = Date.now() - Number(operation[2]);
    const done = elapsed >= FABRIC_DEFINITION_MS;
    if (operation[3]) {
      return done
        ? json(response, 200, fabricDefinition(operation[1]))
        : json(response, 400, { errorCode: 'OperationNotSucceeded', message: 'Not finished yet.' });
    }
    return json(response, 200, {
      status: done ? 'Succeeded' : 'Running',
      percentComplete: done
        ? 100
        : Math.min(95, Math.round((elapsed / FABRIC_DEFINITION_MS) * 100)),
    });
  }
  return json(response, 404, { errorCode: 'EntityNotFound', message: 'Not found.' });
}

/**
 * Power BI, stood in for (the app is pointed at /powerbi with
 * POWERBI_API_BASE_URL; the connect flow is the suite's own fake
 * OAuth). Stateless and the same for everyone: one workspace, Finance,
 * holding the report Revenue (one page, a card of [Total Revenue], and a
 * report filter keeping Sales[Region] to North), a dashboard with one tile
 * from it, and the semantic model both sit on; and one installed app. The
 * report exports as a .pbix whose layout says all that. A DAX query is
 * answered the JSON way only (the Arrow call is refused, as Power BI
 * refuses it for a model that does not support it), with the same two
 * rows whatever was asked.
 */
const POWERBI_WORKSPACE = '0b0b0b0b-0000-4000-8000-00000000b001';
const POWERBI_REPORT = '0b0b0b0b-0000-4000-8000-00000000b002';
const POWERBI_MODEL = '0b0b0b0b-0000-4000-8000-00000000b003';
const POWERBI_DASHBOARD = '0b0b0b0b-0000-4000-8000-00000000b004';
const POWERBI_APP = '0b0b0b0b-0000-4000-8000-00000000b005';
const POWERBI_REPORT_BODY = {
  id: POWERBI_REPORT,
  name: 'Revenue',
  reportType: 'PowerBIReport',
  datasetId: POWERBI_MODEL,
  webUrl: `https://app.powerbi.com/groups/${POWERBI_WORKSPACE}/reports/${POWERBI_REPORT}`,
};
const POWERBI_MODEL_BODY = {
  id: POWERBI_MODEL,
  name: 'Sales model',
  configuredBy: 'dana@contoso.com',
};
const POWERBI_TILES = [
  { id: 'tile-1', title: 'Total revenue', reportId: POWERBI_REPORT, datasetId: POWERBI_MODEL },
];
const powerbiRegion = (source) => ({
  Column: { Expression: { SourceRef: source }, Property: 'Region' },
});
const POWERBI_LAYOUT = {
  filters: JSON.stringify([
    {
      expression: powerbiRegion({ Entity: 'Sales' }),
      type: 'Categorical',
      filter: {
        Version: 2,
        From: [{ Name: 's', Entity: 'Sales', Type: 0 }],
        Where: [
          {
            Condition: {
              In: {
                Expressions: [powerbiRegion({ Source: 's' })],
                Values: [[{ Literal: { Value: "'North'" } }]],
              },
            },
          },
        ],
      },
    },
  ]),
  sections: [
    {
      name: 'ReportSection1',
      displayName: 'Overview',
      ordinal: 0,
      filters: '[]',
      visualContainers: [
        {
          config: JSON.stringify({
            name: 'card-1',
            singleVisual: {
              visualType: 'card',
              projections: { Values: [{ queryRef: 'Sales.Total Revenue' }] },
              prototypeQuery: {
                From: [{ Name: 's', Entity: 'Sales' }],
                Select: [
                  {
                    Measure: {
                      Expression: { SourceRef: { Source: 's' } },
                      Property: 'Total Revenue',
                    },
                    Name: 'Sales.Total Revenue',
                  },
                ],
              },
            },
          }),
          filters: '[]',
        },
      ],
    },
  ],
};

async function powerbiReportFile() {
  const zip = new JSZip();
  zip.file('Report/Layout', Buffer.from(JSON.stringify(POWERBI_LAYOUT), 'utf16le'));
  return zip.generateAsync({ type: 'nodebuffer' });
}

function handlePowerBi(request, url, response) {
  const path = url.pathname.replace(/^\/powerbi\/v1\.0\/myorg/, '');
  const list = (value) => json(response, 200, { value });
  if (!request.headers.authorization) {
    return json(response, 401, { error: { code: 'TokenExpired', message: 'No token.' } });
  }
  const workspace = `/groups/${POWERBI_WORKSPACE}`;
  const dataset = `${workspace}/datasets/${POWERBI_MODEL}`;
  if (request.method === 'POST' && path === `${dataset}/executeDaxQueries`) {
    return json(response, 400, {
      error: { code: 'NotSupported', message: 'This model does not take Arrow queries.' },
    });
  }
  if (request.method === 'POST' && path === `${dataset}/executeQueries`) {
    return powerbiRows(response);
  }
  if (request.method !== 'GET') {
    return json(response, 405, { error: { code: 'MethodNotAllowed', message: 'Read-only.' } });
  }
  if (path === '/groups') {
    return list([{ id: POWERBI_WORKSPACE, name: 'Finance', isOnDedicatedCapacity: true }]);
  }
  if (path === `${workspace}/reports`) return list([POWERBI_REPORT_BODY]);
  if (path === `${workspace}/reports/${POWERBI_REPORT}`) {
    return json(response, 200, POWERBI_REPORT_BODY);
  }
  if (path === `${workspace}/reports/${POWERBI_REPORT}/pages`) {
    return list([{ name: 'ReportSection1', displayName: 'Overview', order: 0 }]);
  }
  if (path === `${workspace}/reports/${POWERBI_REPORT}/Export`) {
    void powerbiReportFile().then((file) => {
      response.writeHead(200, {
        'content-type': 'application/zip',
        'content-length': file.length,
      });
      response.end(file);
    });
    return;
  }
  if (path === `${workspace}/dashboards`) {
    return list([{ id: POWERBI_DASHBOARD, displayName: 'Executive' }]);
  }
  if (path === `${workspace}/dashboards/${POWERBI_DASHBOARD}`) {
    return json(response, 200, { id: POWERBI_DASHBOARD, displayName: 'Executive' });
  }
  if (path === `${workspace}/dashboards/${POWERBI_DASHBOARD}/tiles`) return list(POWERBI_TILES);
  if (path === `${workspace}/datasets`) return list([POWERBI_MODEL_BODY]);
  if (path === dataset) return json(response, 200, POWERBI_MODEL_BODY);
  if (path === `${dataset}/refreshes`) {
    return list([{ status: 'Completed', endTime: '2026-11-28T04:00:00Z' }]);
  }
  if (path === `${dataset}/parameters`) return list([]);
  if (path === '/apps') {
    return list([
      { id: POWERBI_APP, name: 'Finance app', publishedBy: 'Dana', workspaceId: POWERBI_WORKSPACE },
    ]);
  }
  if (path === `/apps/${POWERBI_APP}/reports`) return list([POWERBI_REPORT_BODY]);
  if (path === `/apps/${POWERBI_APP}/dashboards`) {
    return list([{ id: POWERBI_DASHBOARD, displayName: 'Executive' }]);
  }
  if (path === `/apps/${POWERBI_APP}/dashboards/${POWERBI_DASHBOARD}/tiles`) {
    return list(POWERBI_TILES);
  }
  return json(response, 404, { error: { code: 'ItemNotFound', message: 'Not found.' } });
}

/** The stand-in model's rows: revenue by region, whatever the query. */
function powerbiRows(response) {
  return json(response, 200, {
    results: [
      {
        tables: [
          {
            rows: [
              { 'Sales[Region]': 'North', '[Total Revenue]': 1250000 },
              { 'Sales[Region]': 'South', '[Total Revenue]': 830000 },
            ],
          },
        ],
      },
    ],
  });
}

/**
 * Atlassian's gateway (ATLASSIAN_API_BASE_URL), for what the suite asks of
 * it on a person's own Jira or Confluence grant. Jira is the same fake site
 * Jira administration reads under `/jira` (handleJiraAdmin), so a Jira
 * project picker and a change request see the same projects; Confluence
 * answers the one page the act-preview gallery edits, as v2's
 * `GET /pages/{id}` describes it. Anything else is the gateway's 404.
 */
const CONFLUENCE_PAGES = new Map([
  [
    '98765',
    {
      id: '98765',
      status: 'current',
      title: 'Team handbook',
      spaceId: '65538',
      version: { number: 4 },
    },
  ],
]);

function handleAtlassian(request, url, response) {
  const jira = /^\/atlassian\/ex\/jira(\/.*)$/.exec(url.pathname);
  if (jira) {
    const onSite = new URL(url);
    onSite.pathname = `/jira${jira[1]}`;
    return handleJiraAdmin(request, onSite, response);
  }
  const page = /^\/atlassian\/ex\/confluence\/[^/]+\/wiki\/api\/v2\/pages\/([^/]+)$/.exec(
    url.pathname
  );
  if (request.method === 'GET' && page && CONFLUENCE_PAGES.has(page[1])) {
    return json(response, 200, CONFLUENCE_PAGES.get(page[1]));
  }
  return json(response, 404, {
    errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found', detail: null }],
  });
}

/**
 * Microsoft Graph (MICROSOFT_GRAPH_BASE_URL), for the reads a preview card
 * makes to name what it acts on: the act-preview gallery's message, mail
 * folder and OneNote section. `$select` and `$expand` are not read; each
 * item answers with the fields its card names. Anything else is Graph's 404.
 */
const GRAPH_ITEMS = new Map([
  // SharePoint's site search (sharepoint_find_sites): the one site there is.
  [
    '/sites',
    {
      value: [
        {
          id: 'contoso.sharepoint.com,site-1,web-1',
          displayName: 'Intranet',
          webUrl: 'https://contoso.sharepoint.com/sites/intranet',
        },
      ],
    },
  ],
  ['/me/messages/AAMk', { id: 'AAMk', subject: 'Q3 invoices' }],
  ['/me/mailFolders/archive', { id: 'archive', displayName: 'Archive' }],
  [
    '/me/onenote/sections/sec-1',
    {
      id: 'sec-1',
      displayName: 'Retros',
      parentNotebook: { id: 'nb-1', displayName: 'Team notebook' },
    },
  ],
]);

/**
 * The Intranet site's one library, for a project's SharePoint folder
 * (lib/projects/sharepoint-folder.ts): its top holds a "Projects" folder
 * and a file, and "Projects" is empty. Keyed by the decoded path.
 */
const SHAREPOINT_SITE = 'contoso.sharepoint.com,site-1,web-1';
const SHAREPOINT_DOCS = 'https://contoso.sharepoint.com/sites/intranet/Shared%20Documents';
const SHAREPOINT_PROJECTS = {
  id: 'folder-projects',
  name: 'Projects',
  webUrl: `${SHAREPOINT_DOCS}/Projects`,
  folder: { childCount: 0 },
  parentReference: { driveId: 'drive-docs', path: '/drives/drive-docs/root:' },
};
const SHAREPOINT_LIBRARY = new Map([
  [`/sites/${SHAREPOINT_SITE}`, { id: SHAREPOINT_SITE, displayName: 'Intranet' }],
  [`/sites/${SHAREPOINT_SITE}/drives`, { value: [{ id: 'drive-docs', name: 'Documents' }] }],
  ['/drives/drive-docs', { name: 'Documents', sharePointIds: { siteId: SHAREPOINT_SITE } }],
  [
    '/drives/drive-docs/root',
    { id: 'root-docs', name: 'root', webUrl: SHAREPOINT_DOCS, folder: { childCount: 2 }, root: {} },
  ],
  [
    '/drives/drive-docs/root/children',
    { value: [SHAREPOINT_PROJECTS, { id: 'file-handbook', name: 'Handbook.docx', file: {} }] },
  ],
  ['/drives/drive-docs/items/folder-projects', SHAREPOINT_PROJECTS],
  // The library's columns: three a file's details may fill, and ones left to people or SharePoint.
  [
    '/drives/drive-docs/list/columns',
    {
      value: [
        { name: 'Title', displayName: 'Title', text: {} },
        {
          name: 'DocType',
          displayName: 'Document type',
          choice: { choices: ['Brief', 'Contract', 'Report'] },
        },
        { name: 'Client', displayName: 'Client', text: {} },
        { name: 'ReviewDate', displayName: 'Review by', dateTime: {} },
        { name: 'Owner', displayName: 'Owner', personOrGroup: {} },
        { name: 'Modified', displayName: 'Modified', readOnly: true, dateTime: {} },
      ],
    },
  ],
  ['/drives/drive-docs/items/folder-projects/children', { value: [] }],
]);

/** The fields written to a library file, by its item id (file names are a test's own). */
const SHAREPOINT_FIELDS = new Map();
/**
 * What was put in the library, by item id: the item as the library took
 * it and its bytes, so a file can be read back (a file's details are
 * written from the upload in hand, or from SharePoint by whichever
 * request looks at the project first).
 */
const SHAREPOINT_FILES = new Map();

// One file there from the start, for a chat to bring in, change and save back
// (artifact-save-back.spec.ts, the only spec that writes it).
SHAREPOINT_FILES.set('file-rota', {
  item: {
    id: 'file-rota',
    name: 'Rota.csv',
    size: 30,
    webUrl: `${SHAREPOINT_DOCS}/Rota.csv`,
    file: { mimeType: 'text/csv' },
    cTag: 'c:1',
    parentReference: { driveId: 'drive-docs', id: 'root-docs' },
  },
  bytes: Buffer.from('Week,On call\nWeek 1,Ada\nWeek 2,Grace\n'),
  versions: [
    {
      id: '1.0',
      at: '2026-01-01T09:00:00.000Z',
      by: 'Ada Lovelace',
      bytes: Buffer.from('Week,On call\nWeek 1,Ada\nWeek 2,Grace\n'),
    },
  ],
});

/** A write to a file kept there: its bytes, a new version, and a content tag that moves on. */
function writeVersion(file, bytes, by) {
  file.versions ??= [];
  file.bytes = bytes;
  file.item.size = bytes.length;
  file.item.cTag = `c:${Number(String(file.item.cTag ?? 'c:0').slice(2)) + 1}`;
  file.versions.push({
    id: `${file.versions.length + 1}.0`,
    at: new Date().toISOString(),
    by: typeof by === 'string' ? by : 'E2E Tester',
    bytes,
  });
}

function handleGraph(request, url, response) {
  const path = url.pathname.replace(/^\/graph\/v1\.0/, '');
  if (!request.headers.authorization) {
    return json(response, 401, {
      error: { code: 'InvalidAuthenticationToken', message: 'Access token is empty.' },
    });
  }
  if (request.method === 'GET' && GRAPH_ITEMS.has(path)) {
    return json(response, 200, GRAPH_ITEMS.get(path));
  }
  const library = decodeURIComponent(path);
  if (request.method === 'GET' && SHAREPOINT_LIBRARY.has(library)) {
    return json(response, 200, SHAREPOINT_LIBRARY.get(library));
  }
  // A file's fields in the library: kept as written, for a spec to read back.
  const fields = /^\/drives\/drive-docs\/items\/([^:/]+)\/listItem\/fields$/.exec(library);
  if (fields && request.method === 'PATCH') {
    void readBody(request).then((body) => {
      SHAREPOINT_FIELDS.set(fields[1], { ...SHAREPOINT_FIELDS.get(fields[1]), ...body });
      json(response, 200, SHAREPOINT_FIELDS.get(fields[1]));
    });
    return;
  }
  if (fields && request.method === 'GET') {
    return json(response, 200, SHAREPOINT_FIELDS.get(fields[1]) ?? {});
  }
  // A file put there before: its item, and its bytes inline.
  const kept = /^\/drives\/drive-docs\/items\/([^:/]+?)(\/content)?$/.exec(library);
  const file = kept ? SHAREPOINT_FILES.get(kept[1]) : undefined;
  if (request.method === 'GET' && file) {
    if (!kept[2]) return json(response, 200, file.item);
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': file.bytes.length,
    });
    return response.end(file.bytes);
  }
  // A file written over in place: the same item, its bytes the new ones.
  if (request.method === 'PUT' && file && kept[2]) {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      // `x-stub-reset` starts the file's history over, for a spec to leave it as it found it.
      if (request.headers['x-stub-reset']) file.versions = [];
      writeVersion(file, Buffer.concat(chunks), request.headers['x-stub-author']);
      json(response, 200, file.item);
    });
    return;
  }
  // Its versions, newest first, and one of them brought back as the newest.
  const history = /^\/drives\/drive-docs\/items\/([^:/]+)\/versions$/.exec(library);
  const historied = history ? SHAREPOINT_FILES.get(history[1]) : undefined;
  if (request.method === 'GET' && historied) {
    const versions = historied.versions ?? [];
    return json(response, 200, {
      value: versions
        .map(({ id, at, by, bytes }) => ({
          id,
          lastModifiedDateTime: at,
          lastModifiedBy: { user: { displayName: by } },
          size: bytes.length,
        }))
        .reverse(),
    });
  }
  const restore = /^\/drives\/drive-docs\/items\/([^:/]+)\/versions\/([^/]+)\/restoreVersion$/.exec(
    library
  );
  const restored = restore ? SHAREPOINT_FILES.get(restore[1]) : undefined;
  if (request.method === 'POST' && restored) {
    request.resume();
    const version = (restored.versions ?? []).find((entry) => entry.id === restore[2]);
    if (!version) return json(response, 404, { error: { code: 'itemNotFound' } });
    writeVersion(restored, version.bytes, 'Restored');
    response.writeHead(204);
    return response.end();
  }
  // A larger file, or one moved in the background, goes up in a session:
  // the address to send its pieces to is this stub's own.
  const session = /^\/drives\/drive-docs\/items\/([^:/]+):\/([^:/]+):\/createUploadSession$/.exec(
    library
  );
  if (request.method === 'POST' && session) {
    request.resume();
    return json(response, 200, {
      uploadUrl: `http://${request.headers.host}/graph-upload/${encodeURIComponent(session[2])}`,
    });
  }
  // A file put in a folder of the library: taken under its own name.
  const put = /^\/drives\/drive-docs\/items\/([^:/]+):\/([^:/]+):\/content$/.exec(library);
  if (request.method === 'PUT' && put) {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const bytes = Buffer.concat(chunks);
      const item = {
        id: `file-${put[2]}`,
        name: put[2],
        size: bytes.length,
        webUrl: `${SHAREPOINT_DOCS}/Projects/${encodeURIComponent(put[2])}`,
        file: {},
      };
      SHAREPOINT_FILES.set(item.id, { item, bytes });
      json(response, 201, item);
    });
    return;
  }
  return json(response, 404, {
    error: {
      code: 'ErrorItemNotFound',
      message: 'The specified object was not found in the store.',
    },
  });
}

/**
 * Azure AI Speech (AZURE_SPEECH_API_BASE_URL, laid out as a custom
 * endpoint is): the voice catalog, which the server reads when the voice
 * service is checked. Synthesis and transcription are answered at the
 * browser edge by the voice specs (e2e/support/voice.ts's mockVendor), so
 * the server never asks the stub for them.
 */
const AZURE_VOICES = [
  {
    ShortName: 'en-US-AvaMultilingualNeural',
    DisplayName: 'Ava Multilingual',
    LocalName: 'Ava Multilingual',
    Gender: 'Female',
    Locale: 'en-US',
    SecondaryLocaleList: ['en-GB', 'fr-FR'],
    VoiceTag: { VoicePersonalities: ['Friendly', 'Positive'], TailoredScenarios: ['Conversation'] },
  },
  {
    ShortName: 'en-GB-SoniaNeural',
    DisplayName: 'Sonia',
    LocalName: 'Sonia',
    Gender: 'Female',
    Locale: 'en-GB',
  },
];

function handleAzureSpeech(request, url, response) {
  if (!request.headers['ocp-apim-subscription-key']) return json(response, 401, {});
  if (
    request.method === 'GET' &&
    url.pathname === '/azure-speech/tts/cognitiveservices/voices/list'
  ) {
    return json(response, 200, AZURE_VOICES);
  }
  return json(response, 404, {});
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://stub.internal');
  // The worker's /health names what it can do (apps/worker-sandbox
  // features.ts); the app resolves each organization's features from this
  // and the organization's own settings.
  if (request.method === 'GET' && url.pathname === '/health')
    return json(response, 200, {
      ok: true,
      capabilities: {
        browser: true,
        charts: true,
        workspaces: true,
        services: true,
        scripts: 'isolated',
        toolScripts: 'isolated',
      },
    });
  // Mistral OCR, stood in for: the org's OCR connector points its base URL here.
  if (url.pathname === '/mistral/v1/ocr') return handleMistralOcr(request, response);
  // The web-search connector's Responses API, stood in for.
  if (url.pathname === '/openai/v1/responses') return handleWebSearchResponses(request, response);
  // Bitbucket, stood in for: the app is pointed here with
  // BITBUCKET_API_BASE_URL, so the picker's browsing and a project page's
  // README are exercised without the network.
  // CI runners for the Targets page, on e2e-ci-* organizations and workspaces.
  if (
    /^\/(github\/orgs\/e2e-ci-|github\/app\/installations\/|bitbucket\/2\.0\/workspaces\/e2e-ci-|bitbucket\/2\.0\/hook_events\/workspace$|bitbucket\/site\/oauth2\/access_token$)/.test(
      url.pathname
    )
  ) {
    if (handleCiRunners(request, url, response) !== null) return;
    return error(response, 404, 'not_found', 'Not Found');
  }
  if (
    /^\/bitbucket\/2\.0\/workspaces\/[^/]+\/pipelines-config\/identity\/oidc\/keys\.json$/.test(
      url.pathname
    )
  ) {
    return json(response, 200, { keys: [OIDC_JWK] });
  }
  if (request.method === 'POST' && url.pathname === '/e2e/bitbucket-step-token') {
    void readBody(request).then((body) => {
      if (typeof body.repositoryUuid !== 'string') return error(response, 400, 'bad_request');
      json(response, 200, { token: bitbucketStepToken(`http://${request.headers.host}`, body) });
    });
    return;
  }
  if (url.pathname.startsWith('/bitbucket/2.0/repositories/acme/pipeline-demo-')) {
    if (handlePipelineDemo(request, url, response) !== null) return;
  }
  if (url.pathname.startsWith('/bitbucket/2.0/')) return handleBitbucket(request, url, response);
  // GitHub, stood in for (the app is pointed at /github with
  // GITHUB_API_BASE_URL); the connect flow's token and identity are the
  // suite's own fake OAuth. Only opening a pull request is stood
  // in for — #12, on any repository — so a code chat's milestone card has
  // a host's answer to show — and the Actions API of the actions-demo
  // repositories (code-actions.spec.ts, code-pipelines-tab.spec.ts).
  if (url.pathname.startsWith('/github/')) {
    if (request.method === 'POST' && /^\/github\/repos\/[^/]+\/[^/]+\/pulls$/.test(url.pathname)) {
      void readBody(request).then((body) =>
        json(response, 201, {
          number: 12,
          title: body.title ?? '',
          head: { ref: body.head ?? '' },
          base: { ref: body.base ?? '' },
        })
      );
      return;
    }
    // Actions on `acme/actions-demo-*` — see GITHUB_ACTIONS above.
    if (/^\/github\/repos\/acme\/actions-demo-[^/]+\//.test(url.pathname)) {
      return handleGitHubActions(request, url, response);
    }
    // `acme/local-origin-*`: the repository a local folder pushes to, as
    // the person's own account reads it (local-code-space.spec.ts) — one
    // pull request open from main, and main's CI run, passed.
    const localOrigin = /^\/github\/repos\/(acme\/local-origin-[^/]+)\/(pulls|actions\/runs)$/.exec(
      url.pathname
    );
    if (request.method === 'GET' && localOrigin) {
      if (localOrigin[2] === 'pulls') {
        return json(response, 200, [
          {
            number: 7,
            title: 'Greet the reader',
            state: 'open',
            draft: false,
            head: { ref: 'main', sha: 'c0ffee0123456789' },
            base: { ref: 'release' },
            user: { login: 'ada' },
            updated_at: '2026-12-01T00:00:00Z',
          },
        ]);
      }
      return json(response, 200, {
        total_count: 1,
        workflow_runs: [
          {
            id: 31,
            status: 'completed',
            conclusion: 'success',
            head_branch: 'main',
            run_started_at: '2026-12-01T00:00:00Z',
          },
        ],
      });
    }
    return error(response, 404, 'not_found');
  }
  // Jira administration's option endpoints, for applying change requests.
  if (url.pathname.startsWith('/jira/')) return handleJiraAdmin(request, url, response);
  if (url.pathname.startsWith('/automation/')) return handleAutomation(request, url, response);
  // Microsoft Fabric, stood in for: see handleFabric.
  if (url.pathname.startsWith('/fabric/v1/')) return handleFabric(request, url, response);
  // Power BI, stood in for: see handlePowerBi.
  if (url.pathname.startsWith('/powerbi/v1.0/myorg/')) return handlePowerBi(request, url, response);
  // The organization's message service, stood in for: see handleMessages.
  if (url.pathname.startsWith('/messages/')) return handleMessages(request, url, response);
  // Atlassian's gateway, Microsoft Graph and Azure AI Speech, stood in
  // for: see handleAtlassian, handleGraph and handleAzureSpeech.
  if (url.pathname.startsWith('/atlassian/')) return handleAtlassian(request, url, response);
  if (url.pathname.startsWith('/graph/v1.0/')) return handleGraph(request, url, response);
  // A Graph upload session's pieces (handleGraph hands out the address).
  // What has arrived is read off each piece's own Content-Range: the
  // last piece answers with the file as the library took it.
  if (request.method === 'PUT' && url.pathname.startsWith('/graph-upload/')) {
    const name = decodeURIComponent(url.pathname.slice('/graph-upload/'.length));
    const range = /^bytes \d+-(\d+)\/(\d+)$/.exec(request.headers['content-range'] ?? '');
    request.resume();
    request.on('end', () => {
      if (!range) return json(response, 400, { error: { code: 'invalidRange' } });
      const [next, total] = [Number(range[1]) + 1, Number(range[2])];
      if (next < total) return json(response, 202, { nextExpectedRanges: [`${next}-`] });
      json(response, 201, {
        id: `file-${name}`,
        name,
        size: total,
        webUrl: `${SHAREPOINT_DOCS}/Projects/${encodeURIComponent(name)}`,
        file: {},
      });
    });
    return;
  }
  if (url.pathname.startsWith('/azure-speech/')) return handleAzureSpeech(request, url, response);
  if (request.headers.authorization !== `Bearer ${API_KEY}`) {
    return error(response, 401, 'unauthorized');
  }
  if (request.method !== 'POST') return error(response, 405, 'method_not_allowed');
  // A file in pieces, each at its offset: gathered apart from the files,
  // and landed like an upload when its last byte is in.
  if (url.pathname === '/v1/workspaces/upload-part') {
    const query = Object.fromEntries(url.searchParams);
    if (!query.subject) return error(response, 400, 'bad_request');
    const workspace = scopeOf(query).workspaces.get(query.id ?? '');
    if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
    if (!query.path || query.path.startsWith('.git/') || query.path.includes('..'))
      return error(response, 400, 'bad_path', 'That path is not usable inside the workspace.');
    // A path under `worker-away/` is never taken: a worker that is
    // restarting, for a spec that needs an upload to stay on its way.
    if (query.path.startsWith('worker-away/')) {
      request.resume();
      return error(response, 503, 'shutting_down', 'The sandbox service is restarting.');
    }
    const offset = Number(query.offset);
    const total = Number(query.total);
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      workspace.partials = workspace.partials ?? new Map();
      const have =
        offset === 0 ? Buffer.alloc(0) : (workspace.partials.get(query.path) ?? Buffer.alloc(0));
      if (offset !== have.byteLength) {
        return json(response, 409, {
          error: { type: 'offset_mismatch', message: 'The next piece starts elsewhere.' },
          offset: have.byteLength,
        });
      }
      const bytes = Buffer.concat([have, ...chunks]);
      if (bytes.byteLength < total) {
        workspace.partials.set(query.path, bytes);
        return json(response, 200, { done: false, offset: bytes.byteLength });
      }
      workspace.partials.delete(query.path);
      const created = landUpload(workspace, query.path, bytes);
      json(response, 200, {
        done: true,
        offset: total,
        path: query.path,
        created,
        sizeBytes: bytes.byteLength,
      });
    });
    return;
  }
  // The one verb whose body is the file: it lands in memory, by path.
  if (url.pathname === '/v1/workspaces/upload') {
    const query = Object.fromEntries(url.searchParams);
    if (!query.subject) return error(response, 400, 'bad_request');
    const scope = scopeOf(query);
    const workspace = scope.workspaces.get(query.id ?? '');
    if (!workspace) return error(response, 404, 'not_found', 'No such workspace — see the list.');
    if (workspace.status !== 'ready')
      return error(
        response,
        409,
        'not_ready',
        'That workspace is still cloning; check again shortly.'
      );
    if (!query.path || query.path.startsWith('.git/') || query.path.includes('..'))
      return error(response, 400, 'bad_path', 'That path is not usable inside the workspace.');
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const bytes = Buffer.concat(chunks);
      if (bytes.byteLength === 0)
        return error(response, 400, 'bad_request', 'The request body was empty.');
      const created = landUpload(workspace, query.path, bytes);
      json(response, 200, { path: query.path, created, sizeBytes: bytes.byteLength });
    });
    return;
  }
  const op = url.pathname.startsWith('/v1/') ? url.pathname.slice(4) : '';
  void readBody(request).then((body) => {
    // The rule verbs are the organization's: no subject.
    if (op.startsWith('services/rules/')) {
      return handleServices(op.slice('services/'.length), body, response);
    }
    if (!body.subject) return error(response, 400, 'bad_request');
    if (op.startsWith('services/'))
      return handleServices(op.slice('services/'.length), body, response);
    // Previews (the project's own server): none run on the stub, so a code
    // chat's title bar reads an empty list rather than an unknown verb.
    if (op === 'previews/list') return json(response, 200, { previews: [] });
    if (op.startsWith('workspaces/'))
      return handleWorkspaces(op.slice('workspaces/'.length), body, response);
    if (op.startsWith('env/')) return handleEnv(op.slice('env/'.length), body, response);
    if (op === 'scripts/tools/run') return runToolScript(body, response);
    if (op === 'scripts/tools/answer') return answerToolScript(body, response);
    if (op === 'scripts/tools/stop') return stopToolScript(body, response);
    return error(response, 404, 'unknown_operation');
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`sandbox stub listening on 127.0.0.1:${PORT}`);
});
