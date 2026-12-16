/**
 * invariant: layout on the volume (SANDBOX_WORKSPACES_DIR, default
 * /workspaces):
 *
 *   <root>/<sha256(subject)>/            one caller, mode 0700
 *   <root>/<sha256(subject)>/home/       their HOME: caches, dotfiles
 *   <root>/<sha256(subject)>/<uuid>/     one checkout
 *
 * security: every path is built from ids and a hash, never from a repository
 * name. Caller-supplied paths inside a checkout are validated by
 * `validateWorkspacePath`, then resolved and checked again against the
 * checkout's real path, so a symlink in the repository cannot point a read or
 * a write outside it.
 *
 * security: who a command runs as is the boundary that matters most. When this
 * worker runs as root (the sandbox image does when workspaces are enabled,
 * docker/sandbox-entrypoint.sh), every process it starts for a caller is
 * dropped with setpriv to that caller's own unprivileged uid (`execUidFor`:
 * derived from their identity, stable, far above any system account), with no
 * supplementary groups, no capabilities, and no-new-privs so a setuid binary
 * cannot climb back. Their directory is theirs (0700); every other caller's is
 * another uid's; the staged-file disk and this worker's own environment (its
 * database URL, its bearer keys) are root's. So a `cat` of another workspace,
 * or of /proc/<worker>/environ, is a permission error, not a leak. Without
 * root (a developer's checkout) commands run as the worker's own user, and
 * startup says so: fine for one person, wrong for a shared deployment.
 *
 * security: a command's environment is built from nothing, never inherited
 * from this process, plus the caller's own variables (env-secrets.ts), a HOME,
 * a PATH and a few conveniences. No git token reaches the child: a clone or a
 * push goes through the delegate's git proxy, named in the child's environment
 * as a `url.<base>.insteadOf` config (`GIT_CONFIG_*`), so nothing secret is in
 * argv, in `.git/config`, or in the process at all.
 *
 * why: network is the one thing not narrowed here. A space's own commands
 * (`pnpm install`, a test hitting a sandbox API) need the internet, and the
 * browser's egress proxy cannot be forced on an arbitrary process.
 * docs/sandbox-workspaces-design.md says what that means for placement.
 */

import { constants as fsConstants } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import {
  chmod,
  chown,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import {
  CLONE_TIMEOUT_MS,
  EXEC_MAX_FILE_BYTES,
  EXEC_MAX_PROCESSES,
  FIND_MAX_RESULTS,
  GREP_MAX_LINE_CHARS,
  GREP_MAX_MATCHES,
  execUidFor,
  subjectSegmentOf,
} from '@renkei/connector-sandbox';
import { logger } from './logger';
import { configuredDirectory } from './configured-path';

let workspacesRoot = configuredDirectory('SANDBOX_WORKSPACES_DIR', '/workspaces');

/**
 * invariant: for tests only. Production reads SANDBOX_WORKSPACES_DIR once at
 * boot.
 */
export function setWorkspacesRootForTests(dir: string): void {
  workspacesRoot = dir;
}

export function getWorkspacesRoot(): string {
  return workspacesRoot;
}

export function canIsolateByUid(): boolean {
  return typeof process.getuid === 'function' && process.getuid() === 0;
}

/**
 * invariant: an unprivileged uid no caller is ever given (`nobody`); the boot
 * probe drops to it.
 */
const PROBE_UID = 65_534;

/**
 * why: proven once at boot. Without this, a missing setpriv would surface only
 * as `spawn setpriv ENOENT` on every command a caller ever runs, and a
 * container started without the capabilities the drop needs (CAP_SETUID,
 * CAP_SETGID, CAP_SETPCAP) as a setpriv error on each, never at startup, where
 * the deployment can be fixed.
 *
 * invariant: null when the drop works; otherwise what went wrong, for the
 * operator.
 */
export async function verifyUidIsolation(): Promise<string | null> {
  const result = await runProcess(
    {
      cwd: '/',
      home: '/',
      identity: { uid: PROBE_UID, gid: PROBE_UID },
      env: {},
      timeoutMs: 15_000,
    },
    'id',
    ['-u']
  );
  if (result.exitCode === 0 && result.stdout.trim() === String(PROBE_UID)) return null;
  const said = `${result.stderr}\n${result.stdout}`
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-2)
    .join(' ');
  return said || `exit ${result.exitCode ?? 'none'}${result.signal ? ` (${result.signal})` : ''}`;
}

/** invariant: null, where one is asked for, means this worker is not root. */
export interface ExecIdentity {
  uid: number;
  gid: number;
}

/**
 * invariant: the key domain uids derive under; set once at boot
 * (configureExecDomain).
 */
let execDomain = 'renkei';

export function configureExecDomain(domain: string): void {
  execDomain = domain;
}

export function identityFor(target: { subject: string }): ExecIdentity | null {
  if (!canIsolateByUid()) return null;
  const uid = execUidFor(execDomain, target.subject);
  return { uid, gid: uid };
}

/** invariant: the key is persisted on the row. */
export function newWorkspaceStorageKey(subject: string): string {
  return join(subjectSegmentOf(subject), randomUUID());
}

export function workspaceDir(storageKey: string): string {
  return join(workspacesRoot, storageKey);
}

function callerDir(storageKey: string): string {
  return dirname(workspaceDir(storageKey));
}

/**
 * why: a ready row can outlive its bytes. A deployment that recreates the
 * container without the workspaces volume mounted loses every checkout, and a
 * directory can be removed by hand. Every command in such a checkout would
 * otherwise fail with a bare `spawn setpriv ENOENT`, Node's word for a working
 * directory that is not there, indistinguishable from a missing executable.
 */
export async function checkoutExists(storageKey: string): Promise<boolean> {
  return isDirectory(workspaceDir(storageKey));
}

/**
 * why: when a ready row's checkout is missing, the caller's directory (their
 * home and whatever checkouts they had) tells two failures apart: a worker
 * whose disk never held this caller (one started without the workspaces volume
 * mounted, or a second instance behind the same address) from a checkout that
 * was removed on the disk that has everything else.
 */
export async function callerDirExists(storageKey: string): Promise<boolean> {
  return isDirectory(callerDir(storageKey));
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * why: so that a person reading a transcript or a log can tell one worker from
 * another.
 */
export function workerInstance(): string {
  return hostname();
}

export function workerUptime(): string {
  const seconds = Math.floor(process.uptime());
  if (seconds < 120) return `${seconds}s`;
  if (seconds < 7_200) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 172_800) return `${Math.floor(seconds / 3_600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}

export function homeDir(storageKey: string): string {
  return join(callerDir(storageKey), 'home');
}

async function chownIf(path: string, identity: ExecIdentity | null): Promise<void> {
  if (identity) await chown(path, identity.uid, identity.gid);
}

export async function ensureWorkspacesRoot(): Promise<void> {
  // security: 0711 is traversable by everyone and listable by nobody but root,
  // so a caller's uid reaches its own 0700 directory by name and nothing else.
  // This worker raises its umask to 0077 before it calls this, so nothing else
  // it creates (a log, a lock) is readable by a caller's uid.
  //
  // vendor: mkdir's `mode` goes through the process umask like any other
  // creation call, so 0711 under a 0077 umask becomes 0700, which would seal
  // every caller's uid out of the root it needs to walk through. chmod always
  // applies exactly what it is given, whatever the umask.
  await mkdir(workspacesRoot, { recursive: true, mode: 0o711 });
  await chmod(workspacesRoot, 0o711);
}

export async function ensureCallerDirs(
  storageKey: string,
  identity: ExecIdentity | null
): Promise<void> {
  const caller = callerDir(storageKey);
  await mkdir(caller, { recursive: true, mode: 0o700 });
  await chownIf(caller, identity);
  const home = homeDir(storageKey);
  await mkdir(home, { recursive: true, mode: 0o700 });
  await chownIf(home, identity);
}

/**
 * why: the sandbox image installs toolchains outside the system PATH
 * (docker/Dockerfile, target sandbox): Go under /usr/local/go and the Rust
 * toolchain's proxies under /usr/local/cargo. Absent directories on a
 * developer's machine cost nothing.
 */
const SYSTEM_PATH =
  '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/go/bin:/usr/local/cargo/bin';
/**
 * invariant: where the image keeps the Rust toolchains, read-only to every
 * caller.
 */
const RUSTUP_HOME = '/usr/local/rustup';
/**
 * invariant: bytes of each stream kept in memory. Beyond this the stream is
 * dropped and the result says so.
 */
const STREAM_CAP_BYTES = 4 * 1_048_576;
const KILL_GRACE_MS = 2_000;

export interface RunResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  /** invariant: the wall-clock limit fired and the process tree was killed. */
  timedOut: boolean;
  /**
   * invariant: this worker was told to stop (interruptRunningProcesses) while
   * the command ran and killed its process tree. The command did not finish,
   * through no fault of its own, and can be run again.
   */
  interrupted: boolean;
  /** invariant: a stream grew past STREAM_CAP_BYTES and the rest was dropped. */
  truncated: boolean;
  durationMs: number;
}

/**
 * why: kept by the kill that ends each, so that a worker shutting down
 * (index.ts) can call interruptRunningProcesses. Each in-flight command then
 * answers `interrupted` instead of vanishing with the process, and the caller
 * gets a result that says what happened rather than a dropped connection.
 */
const running = new Set<() => void>();

/**
 * invariant: each tree gets SIGTERM, then SIGKILL after the grace, and its
 * result is marked interrupted. Idempotent: a second call finds nothing.
 */
export function interruptRunningProcesses(): number {
  const interrupt = [...running];
  running.clear();
  for (const kill of interrupt) kill();
  return interrupt.length;
}

/**
 * invariant: the delegate's git proxy for one operation, as git config:
 * `url.<base>.insteadOf = <insteadOf>`.
 */
export interface GitProxy {
  base: string;
  insteadOf: string;
}

/**
 * security: accepted only as an http(s) base ending in `/` and an `insteadOf`
 * that is one of the two hosts a workspace may live on.
 */
export function parseGitProxy(value: unknown): GitProxy | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  const base = typeof record.base === 'string' ? record.base : '';
  const insteadOf = typeof record.insteadOf === 'string' ? record.insteadOf : '';
  if (!/^https?:\/\/[^\s/]+\/git\/[^\s]+\/$/.test(base)) return null;
  if (insteadOf !== 'https://github.com/' && insteadOf !== 'https://bitbucket.org/') return null;
  return { base, insteadOf };
}

export interface RunInput {
  cwd: string;
  home: string;
  identity: ExecIdentity | null;
  /**
   * security: the caller's own variables, the only thing inherited into the
   * child besides what this builds.
   */
  env: Record<string, string>;
  timeoutMs: number;
  /**
   * invariant: set by this worker for one call (git plumbing); they win over
   * the caller's.
   */
  extraEnv?: Record<string, string>;
  /**
   * security: the delegate's git proxy (docs/delegate-key-design.md), as
   * `url.<base>.insteadOf`, is passed to the child only. The ticket in `base`
   * is worth one person's grant on one host for a few minutes, and no token is
   * ever here.
   */
  gitProxy?: GitProxy;
  /**
   * invariant: fires when the caller no longer wants the result (the web app's
   * chat turn was stopped and its request went away). The process tree is
   * killed and the result marked `interrupted`, as on a worker stop.
   */
  signal?: AbortSignal;
  /**
   * invariant: a network namespace of its own holds a loopback that is down
   * and nothing else, so the process can reach no host at all. Which way the
   * namespace is made is the boot probe's finding (verifyNetworkIsolation);
   * null is no isolation.
   *
   * why: a script over a caller's files (scripts.ts) runs this way. A
   * workspace command, whose installs and tests need the internet, does not.
   */
  networkIsolation?: NetworkIsolation | null;
}

/**
 * security: how a process is cut off from the network.
 *
 *  - `netns`: `unshare --net` as root, before the uid drop, so the dropped
 *    process holds no capability to undo it. Needs CAP_SYS_ADMIN, which
 *    Docker's default profile withholds.
 *  - `userns`: `unshare -Un` after the drop, as the caller's uid: a user
 *    namespace of the caller's own (their uid mapped to itself inside) and
 *    a network namespace it owns. Needs unprivileged user namespaces, which
 *    the kernel allows by default but Docker's default seccomp profile
 *    also blocks. Works without root too, so a developer's checkout can
 *    run scripts offline.
 *
 * invariant: the boot probe tries them in this order and the first that proves
 * out is the one every run gets.
 */
export type NetworkIsolation = 'netns' | 'userns';

/** invariant: in the order the probe tries them, most contained first. */
export const NETWORK_ISOLATION_MODES: readonly NetworkIsolation[] = ['netns', 'userns'];

/** security: built from nothing, never inherited from this process. */
export function childEnvironment(input: RunInput): Record<string, string> {
  const env: Record<string, string> = {
    ...input.env,
    PATH: `${input.home}/.local/bin:${SYSTEM_PATH}`,
    HOME: input.home,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    TERM: 'dumb',
    // vendor: a caller's uid has no entry in /etc/passwd, so a tool that asks
    // the system who it is running as fails (Node's os.userInfo() throws). The
    // Salesforce CLI does exactly that to learn its shell unless SHELL is set.
    // bash, which runs every command here, sets it for itself but does not
    // export it.
    SHELL: '/bin/bash',
    // why: tooling that changes behaviour under CI is usually what a
    // non-interactive run wants.
    CI: '1',
    GIT_TERMINAL_PROMPT: '0',
    // why: package managers cache under HOME (npm reads npm_config_cache; pnpm
    // its store), so a second install is fast and nothing lands outside the
    // caller's tree.
    npm_config_cache: `${input.home}/.npm`,
    // why: the other toolchains' caches and per-user state likewise go under
    // HOME: Go's module cache and build cache, cargo's registry, and the XDG
    // cache the language servers (jdtls, clangd) index into. Rustup's
    // toolchains are the image's, shared read-only.
    XDG_CACHE_HOME: `${input.home}/.cache`,
    GOPATH: `${input.home}/go`,
    GOCACHE: `${input.home}/.cache/go-build`,
    CARGO_HOME: `${input.home}/.cargo`,
    RUSTUP_HOME,
    // why: the Salesforce CLI the image carries must send no usage reports and
    // not update itself in place.
    SF_DISABLE_TELEMETRY: 'true',
    SF_AUTOUPDATE_DISABLE: 'true',
    ...(input.extraEnv ?? {}),
  };
  if (input.gitProxy) {
    // security: config goes through the environment, not argv (visible in
    // `ps`) and not .git/config (at rest on the volume). The remote stays the
    // real host and only this one process is rerouted through the delegate.
    const count = Number(env.GIT_CONFIG_COUNT ?? '0');
    env.GIT_CONFIG_COUNT = String(count + 1);
    env[`GIT_CONFIG_KEY_${count}`] = `url.${input.gitProxy.base}.insteadOf`;
    env[`GIT_CONFIG_VALUE_${count}`] = input.gitProxy.insteadOf;
  }
  return env;
}

/**
 * security: the order of the wrapping is the containment. `netns` is unshare,
 * then setpriv: the namespace is made as root before the drop, so the dropped
 * process can neither reach a host nor undo the namespace. `userns` is
 * setpriv, then `unshare -Un` with the caller's uid mapped to itself, so the
 * script still sees its own uid.
 *
 * invariant: `netns` needs root and is ignored without an identity; `userns`
 * works either way. Without an identity nothing is dropped.
 */
export function wrapCommand(
  identity: ExecIdentity | null,
  file: string,
  args: string[],
  networkIsolation: NetworkIsolation | null = null
): { file: string; args: string[] } {
  const inner =
    networkIsolation === 'userns'
      ? {
          file: 'unshare',
          args: [
            '-Un',
            `--map-user=${identity?.uid ?? process.getuid?.() ?? PROBE_UID}`,
            `--map-group=${identity?.gid ?? process.getgid?.() ?? PROBE_UID}`,
            '--',
            file,
            ...args,
          ],
        }
      : { file, args };
  if (!identity) return inner;
  const dropped = [
    'setpriv',
    `--reuid=${identity.uid}`,
    `--regid=${identity.gid}`,
    '--clear-groups',
    '--no-new-privs',
    '--bounding-set=-all',
    '--inh-caps=-all',
    '--',
    inner.file,
    ...inner.args,
  ];
  if (networkIsolation === 'netns') return { file: 'unshare', args: ['--net', '--', ...dropped] };
  return { file: dropped[0]!, args: dropped.slice(1) };
}

export interface NetworkIsolationProbe {
  mode: NetworkIsolation | null;

  problems: string[];
}

/**
 * invariant: the proof is a namespace holding a loopback and nothing else,
 * tried per mode in NETWORK_ISOLATION_MODES order. What the worker does when
 * none works is index.ts's decision (fail closed, or the operator's explicit
 * opt-in).
 *
 * vendor: on a stock Docker deployment neither works: `unshare --net` needs
 * CAP_SYS_ADMIN, and the default seccomp profile blocks user namespaces too.
 * The result says so per mode.
 */
export async function verifyNetworkIsolation(): Promise<NetworkIsolationProbe> {
  const problems: string[] = [];
  const identity = canIsolateByUid() ? { uid: PROBE_UID, gid: PROBE_UID } : null;
  for (const mode of NETWORK_ISOLATION_MODES) {
    if (mode === 'netns' && !identity) {
      problems.push('netns: this process is not root');
      continue;
    }
    const problem = await probeNetworkIsolation(mode, identity);
    if (problem === null) return { mode, problems };
    problems.push(`${mode}: ${problem}`);
  }
  return { mode: null, problems };
}

/** invariant: null when a namespace held only a loopback, else what went wrong. */
export async function probeNetworkIsolation(
  mode: NetworkIsolation,
  identity: ExecIdentity | null
): Promise<string | null> {
  // vendor: /proc/self/net is the probe's own namespace. /sys/class/net would
  // still show the container's interfaces, since sysfs was mounted from the
  // namespace the container started in.
  const result = await runProcess(
    {
      cwd: '/',
      home: '/',
      identity,
      env: {},
      timeoutMs: 15_000,
      networkIsolation: mode,
    },
    'cat',
    ['/proc/self/net/dev']
  );
  const interfaces = result.stdout
    .split('\n')
    .map((line) => line.split(':')[0]?.trim() ?? '')
    .filter(
      (name) => name && !/\s/.test(name) && !name.startsWith('Inter') && !name.startsWith('face')
    );
  if (result.exitCode === 0 && interfaces.length > 0 && interfaces.every((name) => name === 'lo')) {
    return null;
  }
  const said = `${result.stderr}\n${result.stdout}`
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-2)
    .join(' ');
  return said || `exit ${result.exitCode ?? 'none'}${result.signal ? ` (${result.signal})` : ''}`;
}

/**
 * why: the process and file-size limits are per uid, so a fork bomb stops at
 * the caller's own ceiling. Failures to lower a limit are ignored, because a
 * developer's checkout may already sit under one.
 */
export function shellPrelude(): string {
  const fileKb = Math.floor(EXEC_MAX_FILE_BYTES / 1024);
  return (
    `ulimit -u ${EXEC_MAX_PROCESSES} -f ${fileKb} -c 0 2>/dev/null\n` +
    // vendor: when the container runs out of memory the kernel kills one
    // process in it, the one it scores highest. A process may always raise its
    // own score.
    //
    // why: a caller's work is often many modest processes (a pool of workers,
    // a build), none of them bigger than this worker, which is then the one
    // killed, taking every caller's kernels, servers and previews with it,
    // silently. So every caller's process marks itself, and all it starts, as
    // what should go first. Failing to is ignored.
    `{ echo ${CALLER_OOM_SCORE_ADJ} > /proc/$$/oom_score_adj; } 2>/dev/null\n`
  );
}

/**
 * why: a caller's processes volunteer for the out-of-memory killer ahead of
 * the worker (1000 is the most willing).
 */
export const CALLER_OOM_SCORE_ADJ = 900;

/**
 * vendor: Node reports a working directory that no longer exists with the same
 * `spawn <file> ENOENT` as an executable it cannot find, and for a command
 * dropped through setpriv the file named is always setpriv. So the bare
 * message says nothing about which it was, and only one of the two is worth
 * saying.
 */
async function spawnFailure(
  cwd: string,
  file: string,
  error: NodeJS.ErrnoException
): Promise<string> {
  if (error.code !== 'ENOENT') return error.message;
  try {
    await stat(cwd);
  } catch {
    return `${error.message}: the working directory no longer exists on disk.`;
  }
  if (file === 'setpriv' || file === 'unshare') {
    return `${error.message}: ${file} (util-linux) is not installed on this worker, so a command cannot be ${file === 'setpriv' ? "dropped to the caller's uid" : 'started without a network'}.`;
  }
  return `${error.message}: no such command on this worker.`;
}

function collect(
  child: ChildProcess,
  stream: 'stdout' | 'stderr',
  onTruncate: () => void
): () => string {
  const chunks: Buffer[] = [];
  let total = 0;
  let dropped = false;
  child[stream]?.on('data', (chunk: Buffer) => {
    if (dropped) return;
    total += chunk.byteLength;
    if (total > STREAM_CAP_BYTES) {
      dropped = true;
      onTruncate();
      return;
    }
    chunks.push(chunk);
  });
  return () => Buffer.concat(chunks).toString('utf8');
}

export function runProcess(input: RunInput, file: string, args: string[]): Promise<RunResult> {
  const wrapped = wrapCommand(input.identity, file, args, input.networkIsolation ?? null);
  const started = Date.now();
  return new Promise((resolvePromise) => {
    let truncated = false;
    let timedOut = false;
    let interrupted = false;
    let settled = false;
    let child: ChildProcess;
    try {
      // security: the caller's own shell command is the feature here. What
      // contains it is the uid drop, the capability bounding set and the limits
      // that `wrapCommand` puts around it, not the command text.
      // codeql[js/command-line-injection] codeql[js/indirect-command-line-injection]
      child = spawn(wrapped.file, wrapped.args, {
        cwd: input.cwd,
        env: childEnvironment(input),
        stdio: ['ignore', 'pipe', 'pipe'],
        // why: its own process group, so a timeout can kill everything the
        // command started rather than only the shell.
        detached: true,
      });
    } catch (error) {
      resolvePromise({
        exitCode: null,
        signal: null,
        stdout: '',
        stderr: error instanceof Error ? error.message : String(error),
        timedOut: false,
        interrupted: false,
        truncated: false,
        durationMs: Date.now() - started,
      });
      return;
    }
    const stdout = collect(child, 'stdout', () => (truncated = true));
    const stderr = collect(child, 'stderr', () => (truncated = true));

    const killGroup = (signal: NodeJS.Signals): void => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
          // why: already gone.
        }
      }
    };
    const killTree = (): void => {
      killGroup('SIGTERM');
      setTimeout(() => killGroup('SIGKILL'), KILL_GRACE_MS).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, input.timeoutMs);
    const interrupt = (): void => {
      if (settled) return;
      interrupted = true;
      killTree();
    };
    running.add(interrupt);
    if (input.signal?.aborted) interrupt();
    else input.signal?.addEventListener('abort', interrupt, { once: true });

    const settle = (): boolean => {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      running.delete(interrupt);
      input.signal?.removeEventListener('abort', interrupt);
      return true;
    };
    const answer = (exitCode: number | null, signal: string | null, failure?: string): void =>
      resolvePromise({
        exitCode,
        signal,
        stdout: stdout(),
        stderr: failure ? `${stderr()}\n${failure}` : stderr(),
        timedOut,
        interrupted,
        truncated,
        durationMs: Date.now() - started,
      });
    // vendor: a spawn that fails emits 'error' and then 'close' (with a
    // negative code). The first settles the result, synchronously, and only
    // then is what to say about it worked out.
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (!settle()) return;
      void spawnFailure(input.cwd, wrapped.file, error).then((failure) =>
        answer(null, null, failure)
      );
    });
    child.on('close', (code, signal) => {
      if (settle()) answer(code, signal);
    });
  });
}

export function runShell(input: RunInput, command: string): Promise<RunResult> {
  return runProcess(input, 'bash', ['-c', `${shellPrelude()}${command}`]);
}

export function runGit(input: RunInput, args: string[]): Promise<RunResult> {
  return runProcess(input, 'git', args);
}

export interface CloneInput {
  storageKey: string;
  identity: ExecIdentity | null;
  cloneUrl: string;
  gitProxy: GitProxy;
  /** invariant: empty means the repository's default branch. */
  branch: string;
  /** invariant: 0 means the whole history. */
  depth: number;
  /**
   * invariant: directories to keep in the working tree (`--sparse`, cone
   * mode); empty means all of it.
   */
  sparsePaths?: string[];
}

export type CloneOutcome = { ok: true; branch: string } | { ok: false; message: string };

/**
 * security: git's stderr can carry a credential or a full URL, so only its
 * last lines go out, trimmed of both.
 */
function gitFailure(result: RunResult, fallback: string): string {
  const lines = `${result.stderr}\n${result.stdout}`
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('Cloning into') && !/^\s*\d+%/.test(line));
  const tail = lines.slice(-4).join(' ');
  return (tail || fallback).slice(0, 600);
}

export async function cloneRepository(input: CloneInput): Promise<CloneOutcome> {
  await ensureCallerDirs(input.storageKey, input.identity);
  const dir = workspaceDir(input.storageKey);
  const run: RunInput = {
    cwd: callerDir(input.storageKey),
    home: homeDir(input.storageKey),
    identity: input.identity,
    env: {},
    timeoutMs: CLONE_TIMEOUT_MS,
    gitProxy: input.gitProxy,
  };
  const sparse = input.sparsePaths ?? [];
  const args = ['clone', '--no-tags'];
  if (input.depth > 0) args.push('--depth', String(input.depth), '--no-single-branch');
  if (input.branch) args.push('--branch', input.branch);
  if (sparse.length) args.push('--sparse');
  args.push('--', input.cloneUrl, dir);
  const cloned = await runGit(run, args);
  if (cloned.timedOut) {
    await rm(dir, { recursive: true, force: true });
    return { ok: false, message: 'The clone did not finish within its time limit.' };
  }
  if (cloned.exitCode !== 0) {
    await rm(dir, { recursive: true, force: true });
    return { ok: false, message: gitFailure(cloned, 'git clone failed') };
  }
  if (sparse.length) {
    // vendor: `--sparse` checks out the root's files alone; the named
    // directories join them. A worktree made of this clone inherits the
    // patterns.
    const narrowed = await runGit({ ...run, cwd: dir }, [
      'sparse-checkout',
      'set',
      '--cone',
      '--',
      ...sparse,
    ]);
    if (narrowed.exitCode !== 0) {
      await rm(dir, { recursive: true, force: true });
      return { ok: false, message: gitFailure(narrowed, 'git sparse-checkout failed') };
    }
  }
  const head = await runGit({ ...run, cwd: dir }, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = head.exitCode === 0 ? head.stdout.trim() : input.branch;
  return { ok: true, branch: branch || 'HEAD' };
}

export interface WorktreeInput {
  /** invariant: the new worktree lands beside its base clone. */
  baseStorageKey: string;
  storageKey: string;
  identity: ExecIdentity | null;
  /** invariant: a new branch, so no other checkout holds it. */
  branch: string;
  /** invariant: a remote branch; empty means the repository's default branch. */
  startBranch?: string;
  /**
   * invariant: a local branch to start from instead: a sub-agent's worktree
   * starts at the last commit of the chat's own branch. Nothing is fetched; a
   * branch that is not there is a refusal.
   */
  startLocal?: string;
  /**
   * why: when given, the remote is fetched first, so the worktree starts from
   * where the remote is now, not from the clone.
   */
  gitProxy?: GitProxy;
}

/**
 * why: a `git worktree` shares the clone's object store, so it is made in
 * moments and costs only its working files, and nothing a chat does in it
 * touches the base's files or another worktree's.
 *
 * vendor: git refuses to check one branch out in two worktrees. So the base is
 * left on a detached HEAD: a chat switching its worktree to the branch the
 * clone happened to start on is the commonest thing it does.
 */
export async function addWorktree(input: WorktreeInput): Promise<CloneOutcome> {
  await ensureCallerDirs(input.storageKey, input.identity);
  const base = workspaceDir(input.baseStorageKey);
  const dir = workspaceDir(input.storageKey);
  const run: RunInput = {
    cwd: base,
    home: homeDir(input.baseStorageKey),
    identity: input.identity,
    env: {},
    timeoutMs: CLONE_TIMEOUT_MS,
    ...(input.gitProxy ? { gitProxy: input.gitProxy } : {}),
  };
  await runGit(run, ['checkout', '--detach']);
  let start = 'HEAD';
  if (input.startLocal) {
    start = `refs/heads/${input.startLocal}`;
    if ((await runGit(run, ['rev-parse', '--verify', '--quiet', start])).exitCode !== 0) {
      return { ok: false, message: `There is no local branch ${input.startLocal} to start from.` };
    }
  } else if (input.gitProxy) {
    const fetched = await runGit(run, ['fetch', '--no-tags', 'origin']);
    const remote = `origin/${input.startBranch || 'HEAD'}`;
    // why: a failed fetch (the remote is down) still gives a usable worktree,
    // from the clone.
    if (
      fetched.exitCode === 0 &&
      (await runGit(run, ['rev-parse', '--verify', remote])).exitCode === 0
    ) {
      start = remote;
    }
  }
  // invariant: the branch outlives a worktree that was removed. Asking again
  // for the chat's branch checks the same work out, rather than failing on a
  // name taken.
  const exists =
    (await runGit(run, ['rev-parse', '--verify', '--quiet', `refs/heads/${input.branch}`]))
      .exitCode === 0;
  const added = await runGit(
    run,
    exists
      ? ['worktree', 'add', '--', dir, input.branch]
      : ['worktree', 'add', '--no-track', '-b', input.branch, '--', dir, start]
  );
  if (added.exitCode !== 0) {
    await rm(dir, { recursive: true, force: true });
    return { ok: false, message: gitFailure(added, 'git worktree add failed') };
  }
  return { ok: true, branch: input.branch };
}

/**
 * why: git's own removal first, so the base forgets the worktree, then the
 * directory regardless: the base may already be gone, and a worktree without
 * one is only bytes.
 */
export async function removeWorktree(
  baseStorageKey: string | null,
  storageKey: string,
  identity: ExecIdentity | null
): Promise<void> {
  if (!isCheckoutStorageKey(storageKey)) {
    throw new Error(
      `refusing to remove a workspace with a malformed storage key: ${JSON.stringify(storageKey)}`
    );
  }
  if (baseStorageKey && (await checkoutExists(baseStorageKey))) {
    const run: RunInput = {
      cwd: workspaceDir(baseStorageKey),
      home: homeDir(baseStorageKey),
      identity,
      env: {},
      timeoutMs: 60_000,
    };
    await runGit(run, ['worktree', 'remove', '--force', '--', workspaceDir(storageKey)]);
    await runGit(run, ['worktree', 'prune']);
  }
  await rm(workspaceDir(storageKey), { recursive: true, force: true });
}

/** why: `du`, because it counts what the filesystem does. */
export async function measureWorkspace(dir: string): Promise<number> {
  const measured = await runProcess(
    { cwd: dir, home: dir, identity: null, env: {}, timeoutMs: 60_000 },
    'du',
    ['-sk', '--', dir]
  );
  const kb = Number(measured.stdout.trim().split(/\s+/)[0]);
  return Number.isFinite(kb) ? kb * 1024 : 0;
}

/**
 * security: a storage key names exactly one checkout: `<caller hash>/<checkout
 * id>`, the two segments `newWorkspaceStorageKey` joins (or the older
 * three-segment form below). Anything else (an empty key, a bare caller hash,
 * one that climbs) would make a recursive removal reach for a caller's whole
 * directory or the volume itself, so it is refused rather than trusted.
 */
export function isCheckoutStorageKey(storageKey: string): boolean {
  const segments = storageKey.split('/');
  if (!segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')) {
    return false;
  }
  if (segments.length === 2) return true;
  // why: a checkout from before the single organization (migration 153) is
  // stored a level deeper, under its tenant: `<tenant id>/<caller
  // hash>/<checkout id>`. It still names exactly one checkout, and it has to
  // be removable, or the sweep refuses it on every pass for ever and its bytes
  // are never freed. Only that exact shape: a tenant's uuid, then the caller's
  // 64-hex hash, never three segments of anything.
  return (
    segments.length === 3 &&
    LEGACY_TENANT_SEGMENT.test(segments[0] ?? '') &&
    CALLER_HASH_SEGMENT.test(segments[1] ?? '')
  );
}

const LEGACY_TENANT_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CALLER_HASH_SEGMENT = /^[0-9a-f]{64}$/;

/**
 * why: with several sandbox instances each sweeping the shared rows, an
 * expired row whose checkout or file is on another instance's disk must be
 * left for that instance, which alone can remove the bytes. A row nobody
 * claims within this grace has no bytes anywhere (the disk was replaced, the
 * directory removed) and goes.
 */
export const ORPHAN_GRACE_MS = 24 * 60 * 60_000;

export function orphanedByNow(expiresAt: Date, now = Date.now()): boolean {
  return expiresAt.getTime() + ORPHAN_GRACE_MS < now;
}

export async function removeWorkspace(storageKey: string): Promise<void> {
  if (!isCheckoutStorageKey(storageKey)) {
    throw new Error(
      `refusing to remove a workspace with a malformed storage key: ${JSON.stringify(storageKey)}`
    );
  }
  await rm(workspaceDir(storageKey), { recursive: true, force: true });
}

export class WorkspacePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspacePathError';
  }
}

/**
 * security: the real path is proven to lie inside the checkout after symlinks
 * are resolved. For a path that does not exist yet (a new file), the nearest
 * existing ancestor is what must resolve inside. Throws WorkspacePathError
 * otherwise.
 */
export async function containedPath(dir: string, relativePath: string): Promise<string> {
  const root = await realpath(dir);
  const candidate = resolve(root, relativePath);
  let probe = candidate;
  let missing: string[] = [];
  for (;;) {
    try {
      const real = await realpath(probe);
      const inside = real === root || real.startsWith(`${root}${sep}`);
      if (!inside) throw new WorkspacePathError('That path resolves outside the workspace.');
      return missing.length ? join(real, ...missing) : real;
    } catch (error) {
      if (error instanceof WorkspacePathError) throw error;
      const parent = dirname(probe);
      if (parent === probe)
        throw new WorkspacePathError('That path resolves outside the workspace.');
      missing = [probe.slice(parent.length + 1), ...missing];
      probe = parent;
    }
  }
}

export interface ReadOutcome {
  bytes: Buffer;
  sizeBytes: number;
}

export async function readWorkspaceFile(
  dir: string,
  relativePath: string,
  maxBytes: number
): Promise<ReadOutcome | { error: string }> {
  const path = await containedPath(dir, relativePath);
  // security: one handle for the check and the read, so the file cannot be
  // swapped between them.
  let handle;
  try {
    handle = await open(path, 'r');
  } catch {
    return { error: `No such file: ${relativePath || '.'}` };
  }
  try {
    const info = await handle.stat();
    if (info.isDirectory())
      return { error: `${relativePath || '.'} is a directory; list it instead.` };
    if (!info.isFile()) return { error: `${relativePath} is not a regular file.` };
    if (info.size > maxBytes) {
      return {
        error: `${relativePath} is ${info.size} bytes — too large to read here (limit ${maxBytes}).`,
      };
    }
    return { bytes: await handle.readFile(), sizeBytes: info.size };
  } finally {
    await handle.close();
  }
}

/**
 * why: the write and the rename share this, since both can land a path under a
 * folder that is not there yet. The directories are owned like the file or
 * entry landing under them.
 */
async function ensureParentDirs(
  path: string,
  root: string,
  identity: ExecIdentity | null
): Promise<void> {
  const parents: string[] = [];
  for (
    let parent = dirname(path);
    parent !== root && parent.startsWith(root);
    parent = dirname(parent)
  ) {
    try {
      await stat(parent);
      break;
    } catch {
      parents.unshift(parent);
    }
  }
  for (const parent of parents) {
    await mkdir(parent, { mode: 0o755 });
    await chownIf(parent, identity);
  }
}

function errnoCode(error: unknown): string | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined;
}

export async function writeWorkspaceFile(
  dir: string,
  relativePath: string,
  content: string | Buffer,
  identity: ExecIdentity | null
): Promise<{ created: boolean; sizeBytes: number }> {
  const path = await containedPath(dir, relativePath);
  // invariant: parent directories the write creates belong to the caller like
  // the file.
  const root = await realpath(dir);
  await ensureParentDirs(path, root, identity);
  const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  // security: O_NOFOLLOW makes the kernel refuse a symbolic link at the final
  // component, so there is no window between a check and the write for one to
  // appear in.
  const { O_WRONLY, O_CREAT, O_EXCL, O_TRUNC, O_NOFOLLOW } = fsConstants;
  let created = true;
  try {
    await writeFile(path, bytes, { flag: O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, mode: 0o644 });
  } catch (error) {
    if (errnoCode(error) !== 'EEXIST') throw error;
    created = false;
    // security: not a check-then-use. Both writes open with O_NOFOLLOW, so a
    // link slipped in between them is refused by the kernel; only `created`
    // could be stale, and it is informational.
    try {
      await writeFile(path, bytes, { flag: O_WRONLY | O_TRUNC | O_NOFOLLOW });
    } catch (inner) {
      const code = errnoCode(inner);
      if (code === 'ELOOP')
        throw new WorkspacePathError(
          `${relativePath} is a symbolic link; refusing to write through it.`
        );
      if (code === 'EISDIR') throw new WorkspacePathError(`${relativePath} is a directory.`);
      throw inner;
    }
  }
  await chownIf(path, identity);
  return { created, sizeBytes: bytes.byteLength };
}

/**
 * why: a file arriving in pieces (the Files pane's large uploads, and
 * transfers of stored artifacts) gathers in a partial file beside the
 * checkout, not in it, so a half-arrived file never shows in `git status`, the
 * tree or a build.
 *
 * invariant: each write names the offset it starts at, the partial's length is
 * the one truth about how far the upload has got, and the file moves into the
 * checkout whole when its last byte is in (docs/streaming-uploads-design.md).
 */
function uploadsDir(storageKey: string): string {
  return join(callerDir(storageKey), '.uploads');
}

function uploadPartialPath(storageKey: string, relativePath: string): string {
  const name = createHash('sha256').update(`${storageKey}\0${relativePath}`).digest('hex');
  return join(uploadsDir(storageKey), `${name}.partial`);
}

/**
 * invariant: counted from the last write to the partial; older ones are
 * dropped.
 */
const UPLOAD_PARTIAL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** invariant: the partial's length, 0 when there is none. */
export async function uploadPartialLength(
  storageKey: string,
  relativePath: string
): Promise<number> {
  try {
    return (await stat(uploadPartialPath(storageKey, relativePath))).size;
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return 0;
    throw error;
  }
}

export type UploadPartResult =
  /** invariant: the piece is in; `length` is how much of the file has arrived. */
  | { ok: true; length: number }
  /**
   * invariant: the piece does not start where the partial ends; `length` says
   * where that is.
   */
  | { ok: false; error: 'offset'; length: number }
  /**
   * invariant: the piece ran past `maxBytes`; what it had written was taken
   * back.
   */
  | { ok: false; error: 'too_large'; length: number };

/**
 * invariant: an offset of 0 starts the upload over; any other must be the
 * partial's length. A source that fails part way (a dropped connection)
 * throws, and what it had written stays: the caller asks the length again and
 * carries on from there.
 */
export async function writeUploadPart(
  storageKey: string,
  relativePath: string,
  offset: number,
  source: AsyncIterable<Uint8Array>,
  maxBytes: number
): Promise<UploadPartResult> {
  const dir = uploadsDir(storageKey);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await pruneUploadPartials(dir);
  const partial = uploadPartialPath(storageKey, relativePath);
  const have = await uploadPartialLength(storageKey, relativePath);
  if (offset !== 0 && offset !== have) return { ok: false, error: 'offset', length: have };
  const { O_WRONLY, O_CREAT, O_TRUNC, O_NOFOLLOW } = fsConstants;
  const handle = await open(
    partial,
    offset === 0 ? O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW : O_WRONLY | O_NOFOLLOW,
    0o600
  );
  try {
    let position = offset;
    for await (const chunk of source) {
      if (position + chunk.byteLength - offset > maxBytes) {
        await handle.truncate(offset);
        return { ok: false, error: 'too_large', length: offset };
      }
      await handle.write(chunk, 0, chunk.byteLength, position);
      position += chunk.byteLength;
    }
    return { ok: true, length: position };
  } finally {
    await handle.close();
  }
}

/**
 * security: the rename replaces a symbolic link at the final component rather
 * than writing through it. A directory there is refused; a file there is
 * replaced.
 */
export async function finishUpload(
  storageKey: string,
  relativePath: string,
  identity: ExecIdentity | null
): Promise<{ created: boolean; sizeBytes: number }> {
  const dir = workspaceDir(storageKey);
  const path = await containedPath(dir, relativePath);
  const root = await realpath(dir);
  await ensureParentDirs(path, root, identity);
  let created = true;
  try {
    const existing = await lstat(path);
    if (existing.isDirectory()) throw new WorkspacePathError(`${relativePath} is a directory.`);
    created = false;
  } catch (error) {
    if (errnoCode(error) !== 'ENOENT') throw error;
  }
  const partial = uploadPartialPath(storageKey, relativePath);
  const sizeBytes = (await stat(partial)).size;
  await chmod(partial, 0o644);
  await chownIf(partial, identity);
  await rename(partial, path);
  return { created, sizeBytes };
}

/** invariant: nothing to drop is not an error. */
export async function discardUpload(storageKey: string, relativePath: string): Promise<void> {
  await rm(uploadPartialPath(storageKey, relativePath), { force: true });
}

async function pruneUploadPartials(dir: string): Promise<void> {
  const cutoff = Date.now() - UPLOAD_PARTIAL_MAX_AGE_MS;
  for (const name of await readdir(dir)) {
    const path = join(dir, name);
    const info = await stat(path).catch(() => null);
    if (info && info.mtimeMs < cutoff) await rm(path, { force: true });
  }
}

/**
 * why: the target of the trailing-`/` "New file" convention. It shares
 * `ensureParentDirs` with the write path above, so a nested `some/deep/dir/`
 * gets the same mkdir-p semantics a nested file path does. Idempotent when the
 * directory is already there.
 */
export async function mkdirWorkspaceFile(
  dir: string,
  relativePath: string,
  identity: ExecIdentity | null
): Promise<{ created: boolean }> {
  const path = await containedPath(dir, relativePath);
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink())
      throw new WorkspacePathError(
        `${relativePath} is a symbolic link; refusing to create a directory through it.`
      );
    if (!info.isDirectory())
      throw new WorkspacePathError(`${relativePath} already exists as a file.`);
    return { created: false };
  } catch (error) {
    if (error instanceof WorkspacePathError) throw error;
  }
  const root = await realpath(dir);
  await ensureParentDirs(path, root, identity);
  await mkdir(path, { mode: 0o755 });
  await chownIf(path, identity);
  return { created: true };
}

/**
 * why: `{existed: false}` rather than an error when there was nothing there.
 * The tree's own idea of the checkout can be a beat stale (a turn just ran),
 * and deleting an already-gone path again is not a failure.
 */
export async function removeWorkspaceFile(
  dir: string,
  relativePath: string
): Promise<{ existed: boolean }> {
  const path = await containedPath(dir, relativePath);
  const root = await realpath(dir);
  if (path === root) throw new WorkspacePathError('Refusing to remove the checkout itself.');
  try {
    await lstat(path);
  } catch {
    return { existed: false };
  }
  await rm(path, { recursive: true, force: false });
  return { existed: true };
}

/**
 * invariant: `fromRelative` must already exist and `toRelative` must not (no
 * silent overwrite). Every missing ancestor directory `toRelative` needs is
 * created first, the same as a write landing under a new folder.
 */
export async function renameWorkspaceFile(
  dir: string,
  fromRelative: string,
  toRelative: string,
  identity: ExecIdentity | null
): Promise<void> {
  const from = await containedPath(dir, fromRelative);
  try {
    await lstat(from);
  } catch {
    throw new WorkspacePathError(`No such file or folder: ${fromRelative || '.'}`);
  }
  const to = await containedPath(dir, toRelative);
  if (to === from) return;
  try {
    await lstat(to);
    throw new WorkspacePathError(`${toRelative} already exists.`);
  } catch (error) {
    if (error instanceof WorkspacePathError) throw error;
    // why: nothing at the destination is what a rename needs.
  }
  const root = await realpath(dir);
  await ensureParentDirs(to, root, identity);
  await rename(from, to);
}

export interface FileEntry {
  path: string;
  kind: 'file' | 'dir' | 'link' | 'other';
  sizeBytes: number | null;
}

export async function listDirectory(
  dir: string,
  relativePath: string
): Promise<FileEntry[] | { error: string }> {
  const path = await containedPath(dir, relativePath);
  let entries;
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch {
    return { error: `No such directory: ${relativePath || '.'}` };
  }
  const listed: FileEntry[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    // why: `.git` is git's own, never browsed, edited or listed here. A chat's
    // own git tools are the way in, on the rare occasion one is needed at all.
    if (entry.name === '.git') continue;
    const entryPath = relativePath ? `${relativePath}/${entry.name}` : entry.name;
    if (entry.isDirectory()) listed.push({ path: entryPath, kind: 'dir', sizeBytes: null });
    else if (entry.isSymbolicLink())
      listed.push({ path: entryPath, kind: 'link', sizeBytes: null });
    else if (entry.isFile()) {
      let size: number | null = null;
      try {
        size = (await stat(join(path, entry.name))).size;
      } catch {
        // why: vanished between readdir and stat; listed without a size.
      }
      listed.push({ path: entryPath, kind: 'file', sizeBytes: size });
    } else listed.push({ path: entryPath, kind: 'other', sizeBytes: null });
  }
  return listed;
}

export interface FindInput {
  dir: string;
  home: string;
  identity: ExecIdentity | null;
  glob: string;
  max?: number;
}

/**
 * why: ripgrep honours .gitignore, so node_modules and build output stay out
 * of the way unless the glob names them. Run as the caller, like every
 * command.
 */
export async function findFiles(
  input: FindInput
): Promise<{ paths: string[]; truncated: boolean } | { error: string }> {
  const max = input.max ?? FIND_MAX_RESULTS;
  const result = await runProcess(
    { cwd: input.dir, home: input.home, identity: input.identity, env: {}, timeoutMs: 60_000 },
    'rg',
    ['--files', '--sort', 'path', '--glob', input.glob, '--', '.']
  );
  if (result.exitCode !== 0 && result.exitCode !== 1) {
    return { error: gitFailure(result, 'The file search failed.') };
  }
  const paths = result.stdout
    .split('\n')
    .map((line) => line.replace(/^\.\//, ''))
    .filter(Boolean);
  return { paths: paths.slice(0, max), truncated: paths.length > max };
}

export interface GrepInput extends FindInput {
  pattern: string;
  path: string;
  caseInsensitive: boolean;
  fixedStrings: boolean;
  glob: string;
}

export interface GrepMatch {
  path: string;
  line: number;
  text: string;
}

export async function grepFiles(
  input: GrepInput
): Promise<{ matches: GrepMatch[]; truncated: boolean } | { error: string }> {
  const max = input.max ?? GREP_MAX_MATCHES;
  const args = [
    '--line-number',
    '--no-heading',
    '--color',
    'never',
    '--max-columns',
    String(GREP_MAX_LINE_CHARS),
    '--max-columns-preview',
    '--sort',
    'path',
  ];
  if (input.caseInsensitive) args.push('--ignore-case');
  if (input.fixedStrings) args.push('--fixed-strings');
  if (input.glob && input.glob !== '**/*') args.push('--glob', input.glob);
  args.push('--regexp', input.pattern, '--', input.path || '.');
  const result = await runProcess(
    { cwd: input.dir, home: input.home, identity: input.identity, env: {}, timeoutMs: 60_000 },
    'rg',
    args
  );
  if (result.exitCode === 1) return { matches: [], truncated: false };
  if (result.exitCode !== 0) return { error: gitFailure(result, 'The search failed.') };
  const matches: GrepMatch[] = [];
  let truncated = false;
  for (const line of result.stdout.split('\n')) {
    if (!line) continue;
    const parsed = line.match(/^(.*?):(\d+):(.*)$/);
    if (!parsed) continue;
    if (matches.length >= max) {
      truncated = true;
      break;
    }
    matches.push({
      path: parsed[1]!.replace(/^\.\//, ''),
      line: Number(parsed[2]),
      text: parsed[3]!,
    });
  }
  return { matches, truncated };
}

/** security: for messages, never the absolute path. */
export function relativeTo(dir: string, path: string): string {
  return relative(dir, path);
}

let debugEnabled = false;

/**
 * invariant: the organization's "workspace debug logging" setting, as index.ts
 * last read it.
 */
export function setDebugEnabled(enabled: boolean): void {
  debugEnabled = enabled;
}

export function isDebugEnabled(): boolean {
  return debugEnabled;
}

export function logWorkspace(message: string, fields: Record<string, unknown>): void {
  logger.info(message, { component: 'worker-sandbox/workspaces', ...fields });
}

export const ARCHIVE_TIMEOUT_MS = 10 * 60_000;

/**
 * why: an offline copy of the folder as it is on disk, so ignored files
 * (node_modules, build output) go in too: they are the point of a copy that
 * works without a network. `.git` stays out, because the repository's history
 * is on its host and a worktree's `.git` is a pointer into another checkout.
 *
 * security: symlinks are stored as links, never followed. A link out of the
 * checkout is a link in the archive, not the file it points at. Runs as the
 * caller's uid like every other command over the checkout.
 *
 * invariant: the root of the checkout zips as its contents; a subfolder as
 * itself, under its name.
 */
export async function spawnArchive(input: {
  dir: string;
  home: string;
  identity: ExecIdentity | null;
  relativePath: string;
}): Promise<{ child: ChildProcess; kill: () => void }> {
  const target = await containedPath(input.dir, input.relativePath);
  const info = await stat(target);
  if (!info.isDirectory()) {
    throw new WorkspacePathError(`${input.relativePath || '.'} is not a folder.`);
  }
  const isRoot = (await realpath(input.dir)) === target;
  const cwd = isRoot ? target : dirname(target);
  const what = isRoot ? '.' : basename(target);
  const wrapped = wrapCommand(input.identity, 'zip', [
    '-r',
    '-q',
    '-y',
    '-',
    what,
    '-x',
    '.git',
    '.git/*',
    `${what}/.git`,
    `${what}/.git/*`,
  ]);
  const child = spawn(wrapped.file, wrapped.args, {
    cwd,
    env: childEnvironment({
      cwd,
      home: input.home,
      identity: input.identity,
      env: {},
      timeoutMs: ARCHIVE_TIMEOUT_MS,
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  const kill = (): void => {
    if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // why: already gone.
      }
    }
  };
  return { child, kill };
}
