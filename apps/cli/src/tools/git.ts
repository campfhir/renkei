/**
 * The git tools, run with the person's own git in the project folder:
 * their remotes, their logins, their hooks. Each takes the input the same
 * tool takes in a code project on the sandbox and answers what git said.
 *
 * Arguments are passed to git as arguments, never through a shell, and a
 * value the model wrote is never read as an option: revisions and names
 * that start with a dash are refused, and paths go after `--`.
 */

import { resolveInside } from './paths';
import { clip, done, failed, num, str, strings, type ToolAnswer } from './result';
import { runProcess, type Ran } from './run';

const GIT_TIMEOUT_MS = 120_000;
/** A fetch, pull or push waits on the network. */
const GIT_REMOTE_TIMEOUT_MS = 300_000;
const GIT_OUTPUT_CHARS = 30_000;
const GIT_DIFF_CHARS = 60_000;
const LOG_DEFAULT = 20;
const LOG_MAX = 200;

type Input = Record<string, unknown>;

interface Git {
  (args: string[], options?: { remote?: boolean }): Promise<Ran>;
}

function gitIn(root: string, signal?: AbortSignal): Git {
  return (args, options = {}) =>
    runProcess('git', args, {
      cwd: root,
      timeoutMs: options.remote ? GIT_REMOTE_TIMEOUT_MS : GIT_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    });
}

/** What git said, both streams, as one answer. */
function said(ran: Ran, maxChars = GIT_OUTPUT_CHARS): ToolAnswer {
  const text = [ran.stdout.trimEnd(), ran.stderr.trimEnd()].filter(Boolean).join('\n');
  if (ran.stopped) return failed('Stopped before git finished.');
  if (ran.timedOut)
    return failed(`git did not finish in ${ran.timeoutMs / 1000}s and was killed.\n${text}`);
  return { text: clip(text || '(git said nothing)', maxChars), isError: ran.exitCode !== 0 };
}

/** A revision, branch or remote name the model wrote: never an option. */
function name(value: unknown): string | null {
  const text = str(value).trim();
  return text && !text.startsWith('-') ? text : null;
}

/** Paths inside the folder, for after `--`; a message when one is not. */
function pathsOf(root: string, value: unknown): string[] | string {
  const paths: string[] = [];
  for (const path of strings(value)) {
    const at = resolveInside(root, path);
    if (!at.ok) return at.message;
    paths.push(at.relative || '.');
  }
  return paths;
}

async function status(git: Git, input: Input): Promise<ToolAnswer> {
  const branch = await git(['branch', '--show-current']);
  const porcelain = await git(['status', '--porcelain']);
  if (porcelain.exitCode !== 0) return said(porcelain);
  const parts = [
    `Branch: ${branch.stdout.trim() || '(detached HEAD)'}`,
    porcelain.stdout.trim() ? `Changed files:\n${porcelain.stdout.trimEnd()}` : 'Nothing changed.',
  ];
  const stat = await git(['diff', 'HEAD', '--stat']);
  if (stat.exitCode === 0 && stat.stdout.trim()) parts.push(stat.stdout.trimEnd());
  if (input.diff === true) {
    const diff = await git(['diff', 'HEAD']);
    if (diff.stdout.trim()) parts.push(clip(diff.stdout.trimEnd(), GIT_DIFF_CHARS));
  }
  const count = num(input.log);
  if (count) {
    const log = await git(['log', '--oneline', `-${Math.min(count, 50)}`]);
    if (log.stdout.trim()) parts.push(`Last commits:\n${log.stdout.trimEnd()}`);
  }
  return done(parts.join('\n\n'));
}

async function log(root: string, git: Git, input: Input): Promise<ToolAnswer> {
  const paths = pathsOf(root, input.paths);
  if (typeof paths === 'string') return failed(paths);
  const args = [
    'log',
    '--date=short',
    '--pretty=format:%h %ad %an%d%n    %s',
    `-${Math.min(num(input.max) ?? LOG_DEFAULT, LOG_MAX)}`,
  ];
  if (num(input.skip)) args.push(`--skip=${num(input.skip)}`);
  if (str(input.grep)) args.push(`--grep=${str(input.grep)}`);
  if (str(input.author)) args.push(`--author=${str(input.author)}`);
  if (input.all === true) args.push('--all');
  else if (str(input.ref)) {
    const ref = name(input.ref);
    if (!ref) return failed('That is not a revision.');
    args.push(ref);
  }
  return said(await git([...args, '--', ...paths]));
}

async function commit(root: string, git: Git, input: Input): Promise<ToolAnswer> {
  const message = str(input.message).trim();
  if (!message) return failed('A commit needs a message.');
  const paths = pathsOf(root, input.paths);
  if (typeof paths === 'string') return failed(paths);
  if (str(input.newBranch)) {
    const branch = name(input.newBranch);
    if (!branch) return failed('That is not a branch name.');
    const switched = await git(['switch', '-c', branch]);
    if (switched.exitCode !== 0) return said(switched);
  }
  const added = await git(paths.length ? ['add', '--', ...paths] : ['add', '-A']);
  if (added.exitCode !== 0) return said(added);
  return said(await git(['commit', '-m', message]));
}

async function push(git: Git, input: Input): Promise<ToolAnswer> {
  const args = ['push'];
  if (input.forceWithLease === true) args.push('--force-with-lease');
  if (str(input.branch)) {
    const branch = name(input.branch);
    if (!branch) return failed('That is not a branch name.');
    args.push('--set-upstream', 'origin', `HEAD:${branch}`);
  } else {
    // A branch never pushed has no upstream yet: name it after itself.
    const upstream = await git(['rev-parse', '--abbrev-ref', '@{upstream}']);
    if (upstream.exitCode !== 0) args.push('--set-upstream', 'origin', 'HEAD');
  }
  return said(await git(args, { remote: true }));
}

async function pull(git: Git, input: Input): Promise<ToolAnswer> {
  if (!str(input.branch)) return said(await git(['pull', '--ff-only'], { remote: true }));
  const branch = name(input.branch);
  if (!branch) return failed('That is not a branch name.');
  const fetched = await git(['fetch', 'origin', branch], { remote: true });
  if (fetched.exitCode !== 0) return said(fetched);
  return said(await git(['switch', branch]));
}

async function fetch(git: Git, input: Input): Promise<ToolAnswer> {
  const args = ['fetch'];
  if (input.prune === true) args.push('--prune');
  if (str(input.branch)) {
    const branch = name(input.branch);
    if (!branch) return failed('That is not a branch name.');
    args.push('origin', branch);
  }
  return said(await git(args, { remote: true }));
}

async function branch(git: Git, input: Input): Promise<ToolAnswer> {
  const action = str(input.action) || 'list';
  if (action === 'list') return said(await git(['branch', '--all', '--verbose']));
  const target = name(input.name);
  if (!target) return failed('Name the branch.');
  const start = str(input.start) ? name(input.start) : '';
  if (start === null) return failed('That is not a revision.');
  if (action === 'create') return said(await git(['branch', target, ...(start ? [start] : [])]));
  if (action === 'switch') {
    return said(
      await git(
        input.create === true
          ? ['switch', '-c', target, ...(start ? [start] : [])]
          : ['switch', target]
      )
    );
  }
  if (action === 'delete')
    return said(await git(['branch', input.force === true ? '-D' : '-d', target]));
  return failed(`There is no branch action "${action}".`);
}

async function rebase(git: Git, input: Input): Promise<ToolAnswer> {
  const action = str(input.action);
  if (action === 'continue' || action === 'skip' || action === 'abort') {
    // No editor to answer here: the messages stand as they are.
    return said(await git(['-c', 'core.editor=true', 'rebase', `--${action}`]));
  }
  if (action !== 'start') return failed(`There is no rebase action "${action}".`);
  const onto = name(input.onto);
  if (!onto) return failed('Say what to rebase onto.');
  return said(await git(['rebase', ...(input.autostash === true ? ['--autostash'] : []), onto]));
}

async function merge(git: Git, input: Input): Promise<ToolAnswer> {
  const action = str(input.action);
  if (action === 'continue')
    return said(await git(['-c', 'core.editor=true', 'merge', '--continue']));
  if (action === 'abort') return said(await git(['merge', '--abort']));
  if (action !== 'start') return failed(`There is no merge action "${action}".`);
  const ref = name(input.ref);
  if (!ref) return failed('Say what to merge in.');
  const args = ['merge', '--no-edit'];
  if (input.noFastForward === true) args.push('--no-ff');
  if (input.squash === true) args.push('--squash');
  if (str(input.message)) args.push('-m', str(input.message));
  return said(await git([...args, ref]));
}

async function reset(root: string, git: Git, input: Input): Promise<ToolAnswer> {
  const paths = pathsOf(root, input.paths);
  if (typeof paths === 'string') return failed(paths);
  const target = str(input.target) ? name(input.target) : 'HEAD';
  if (!target) return failed('That is not a revision.');
  if (paths.length) return said(await git(['reset', target, '--', ...paths]));
  const mode = str(input.mode) || 'mixed';
  if (!['soft', 'mixed', 'hard', 'keep'].includes(mode))
    return failed(`There is no reset mode "${mode}".`);
  return said(await git(['reset', `--${mode}`, target]));
}

async function stash(root: string, git: Git, input: Input): Promise<ToolAnswer> {
  const action = str(input.action);
  const entry = `stash@{${num(input.index) ?? 0}}`;
  if (action === 'list') return said(await git(['stash', 'list']));
  if (action === 'show') return said(await git(['stash', 'show', '-p', entry]), GIT_DIFF_CHARS);
  if (action === 'pop' || action === 'apply' || action === 'drop') {
    return said(await git(['stash', action, entry]));
  }
  if (action !== 'push') return failed(`There is no stash action "${action}".`);
  const paths = pathsOf(root, input.paths);
  if (typeof paths === 'string') return failed(paths);
  const args = ['stash', 'push'];
  if (input.includeUntracked === true) args.push('--include-untracked');
  if (str(input.message)) args.push('-m', str(input.message));
  return said(await git([...args, '--', ...paths]));
}

async function clean(root: string, git: Git, input: Input): Promise<ToolAnswer> {
  const paths = pathsOf(root, input.paths);
  if (typeof paths === 'string') return failed(paths);
  // Only an explicit false removes anything: the default is to list.
  const args = ['clean', '-d', input.dryRun === false ? '--force' : '--dry-run'];
  if (input.ignored === true) args.push('-x');
  return said(await git([...args, '--', ...paths]));
}

export const GIT_TOOLS: readonly string[] = [
  'code_git_status',
  'code_git_log',
  'code_git_commit',
  'code_git_push',
  'code_git_pull',
  'code_git_fetch',
  'code_git_branch',
  'code_git_merge',
  'code_git_rebase',
  'code_git_stash',
  'code_git_reset',
  'code_git_clean',
];

export async function runGitTool(
  root: string,
  tool: string,
  input: Input,
  signal?: AbortSignal
): Promise<ToolAnswer> {
  const git = gitIn(root, signal);
  const inside = await git(['rev-parse', '--is-inside-work-tree']);
  if (inside.exitCode !== 0) {
    return failed(
      'This folder is not a git repository (or git is not installed on this machine), so no code_git_* tool can work here.'
    );
  }
  switch (tool) {
    case 'code_git_status':
      return status(git, input);
    case 'code_git_log':
      return log(root, git, input);
    case 'code_git_commit':
      return commit(root, git, input);
    case 'code_git_push':
      return push(git, input);
    case 'code_git_pull':
      return pull(git, input);
    case 'code_git_fetch':
      return fetch(git, input);
    case 'code_git_branch':
      return branch(git, input);
    case 'code_git_merge':
      return merge(git, input);
    case 'code_git_rebase':
      return rebase(git, input);
    case 'code_git_stash':
      return stash(root, git, input);
    case 'code_git_reset':
      return reset(root, git, input);
    case 'code_git_clean':
      return clean(root, git, input);
    default:
      return failed(`This machine does not know the tool ${tool}.`);
  }
}
