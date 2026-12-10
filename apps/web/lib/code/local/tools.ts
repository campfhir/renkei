/**
 * The code_* tools of a local code project: the file and command tools a
 * code project has (lib/code/tools.ts), under the same names and taking
 * the same input, run on the person's own machine instead of a checkout
 * on the sandbox worker.
 *
 * The same names on purpose: the thread labels them, the permission
 * lists and auto mode's high-risk list name them, and the model has one
 * way of working in a code project wherever its files are. What differs
 * is where a call goes — `callMachine` (machine.ts) hands it to the
 * Renkei CLI, which runs it in the folder it was started in and answers
 * with the text the model reads. The CLI keeps a path inside that folder
 * as best it can; a command is the person's own shell and goes where it
 * is told, which is why auto mode asks before the ones on the high-risk
 * list.
 *
 * The git family is a code project's too (`GIT_ON_MACHINE`): the same
 * names and inputs, taken from the tools as lib/code/tools.ts defines
 * them, so the two cannot drift. There the worker runs git with a
 * credential handed over for the one call; here the CLI runs the
 * person's own git, with their own remotes and logins, and a folder that
 * is no repository answers so. What is left out is what only a sandbox
 * has: the clone, worktrees and their branch clean-up, sparse checkouts,
 * previews, services, the project's environment, sub-agents.
 */

import type { CodeMachineRecord } from '@renkei/db';
import {
  EXEC_MAX_TIMEOUT_MS,
  EXEC_OUTPUT_DEFAULT_CHARS,
  EXEC_OUTPUT_MAX_CHARS,
  FIND_MAX_RESULTS,
  GREP_MAX_MATCHES,
  READ_DEFAULT_CHARS,
  READ_MAX_CHARS,
  WRITE_MAX_CHARS,
} from '@renkei/connector-sandbox';
import type { LlmToolDef } from '@renkei/agent-llm';
import { errorResult, type LocalTool } from '@/lib/chat/local-tools';
import { codeTools } from '@/lib/code/tools';
import { callMachine } from './machine';

/** How long a file call waits on the machine: inside a local tool's own two minutes. */
const FILE_WAIT_MS = 100_000;
const RUN_DEFAULT_SECONDS = 120;
/** What a command's wait adds to its own limit: the trip there and back. */
const RUN_GRACE_MS = 30_000;
/** The runner's budget for code_run: past the longest wait `callMachine` is given. */
export const MACHINE_RUN_TOOL_TIMEOUT_MS = EXEC_MAX_TIMEOUT_MS + 2 * RUN_GRACE_MS;

const path = (description: string) => ({ type: 'string', maxLength: 1024, description });

interface MachineToolSpec {
  def: LlmToolDef;
  /** Changes nothing on the machine. */
  reads?: true;
  /** The runner's budget for the call, when it is more than a local tool's two minutes. */
  timeoutMs?: number;
}

const SPECS: MachineToolSpec[] = [
  {
    reads: true,
    def: {
      name: 'code_ls',
      description:
        'The entries of one directory of the project folder on the person’s machine (files with sizes, ' +
        'directories, links). Start at the root (no path) to see the layout; code_find takes a glob across the tree.',
      inputSchema: {
        type: 'object',
        properties: {
          path: path(
            'Directory relative to the project folder, or absolute (default: the folder itself).'
          ),
        },
      },
    },
  },
  {
    reads: true,
    def: {
      name: 'code_find',
      description:
        'Paths in the project folder matching a glob ("src/**/*.ts", "**/package.json"), .gitignore ' +
        'honoured so build output and node_modules stay out unless the glob names them. ' +
        `Answers up to ${FIND_MAX_RESULTS} paths and says when there were more.`,
      inputSchema: {
        type: 'object',
        properties: {
          glob: path('Glob relative to the project folder, or absolute (default: every file).'),
          max: { type: 'integer', minimum: 1, maximum: FIND_MAX_RESULTS },
        },
      },
    },
  },
  {
    reads: true,
    def: {
      name: 'code_grep',
      description:
        'Search the project folder’s contents for a regular expression (ripgrep syntax; fixedStrings ' +
        'for a literal), answering "path:line: text" matches. Narrow with a directory path and/or ' +
        `a glob. Answers up to ${GREP_MAX_MATCHES} matches and says when there were more.`,
      inputSchema: {
        type: 'object',
        properties: {
          pattern: { type: 'string', minLength: 1, maxLength: 512 },
          path: path('Directory or file to search (default: the project folder).'),
          glob: path('Only files matching this glob, e.g. "*.ts".'),
          caseInsensitive: { type: 'boolean' },
          fixedStrings: { type: 'boolean', description: 'Treat the pattern as a literal string.' },
          max: { type: 'integer', minimum: 1, maximum: GREP_MAX_MATCHES },
        },
        required: ['pattern'],
      },
    },
  },
  {
    reads: true,
    def: {
      name: 'code_read_file',
      description:
        'A file’s text with line numbers (the form code_edit_file is aimed from). Long files are ' +
        `read in ranges: startLine and maxLines, up to ${READ_MAX_CHARS} characters per call ` +
        `(default ${READ_DEFAULT_CHARS}). Binary files are refused.`,
      inputSchema: {
        type: 'object',
        properties: {
          path: path('File path relative to the project folder, or absolute.'),
          startLine: {
            type: 'integer',
            minimum: 1,
            description: 'First line to return (1-based).',
          },
          maxLines: { type: 'integer', minimum: 1, maximum: 20_000 },
          maxChars: { type: 'integer', minimum: 200, maximum: READ_MAX_CHARS },
        },
        required: ['path'],
      },
    },
  },
  {
    def: {
      name: 'code_write_file',
      description:
        'Create or replace one file with the given text (parent directories are created). For a ' +
        'change inside an existing file prefer code_edit_file, which replaces an exact snippet and ' +
        `leaves the rest untouched. At most ${WRITE_MAX_CHARS} characters; nothing under .git.`,
      inputSchema: {
        type: 'object',
        properties: {
          path: path('File path relative to the project folder, or absolute.'),
          content: { type: 'string', maxLength: WRITE_MAX_CHARS },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    def: {
      name: 'code_edit_file',
      description:
        'Replace one exact snippet of a file with new text. oldText must occur exactly once — ' +
        'include enough surrounding lines to make it unique (read the file first) — or pass ' +
        'replaceAll to change every occurrence. Whitespace and indentation must match the file exactly.',
      inputSchema: {
        type: 'object',
        properties: {
          path: path('File path relative to the project folder, or absolute.'),
          oldText: { type: 'string', minLength: 1, maxLength: WRITE_MAX_CHARS },
          newText: { type: 'string', maxLength: WRITE_MAX_CHARS },
          replaceAll: { type: 'boolean' },
        },
        required: ['path', 'oldText', 'newText'],
      },
    },
  },
  {
    def: {
      name: 'code_delete_file',
      description:
        'Delete one file, or one folder with everything under it, from the project folder. These are ' +
        'the person’s own files and there may be no version control behind them: delete what the ' +
        'work retires, and nothing you have not looked at. Nothing under .git.',
      inputSchema: {
        type: 'object',
        properties: {
          path: path('File or folder path relative to the project folder, or absolute.'),
        },
        required: ['path'],
      },
    },
  },
  {
    def: {
      name: 'code_move_file',
      description:
        'Rename or move one file or folder (parent directories of the ' +
        'destination are created). Refuses when the destination already exists. Nothing under .git.',
      inputSchema: {
        type: 'object',
        properties: {
          from: path('The path to move, relative to the project folder, or absolute.'),
          to: path('Where it goes, relative to the project folder, or absolute.'),
        },
        required: ['from', 'to'],
      },
    },
  },
  {
    def: {
      name: 'code_run',
      description:
        'Run a shell command in the project folder on the person’s own machine — the project’s own ' +
        'commands: install dependencies, run tests, build, lint, a script, git. It runs as the person, ' +
        'with their shell, their tools and their logins, and nothing confines it to the folder: stay ' +
        'inside it, and leave the rest of the machine alone unless the person asked. What is ' +
        'installed is whatever they have; look before assuming a toolchain. ' +
        `Answers the exit code and both streams, up to maxChars (default ${EXEC_OUTPUT_DEFAULT_CHARS}) ` +
        'with the middle of long output omitted. ' +
        `A command is killed at timeoutSeconds (default ${RUN_DEFAULT_SECONDS}, max ${EXEC_MAX_TIMEOUT_MS / 1000}) — ` +
        'for a slow install or test suite, say so. Never `sleep` here to pass the time. For one file, ' +
        'the dedicated tools are cheaper and safer than a command: code_read_file, code_write_file, ' +
        'code_edit_file, code_delete_file, code_move_file. A server that should keep running is the ' +
        'person’s to start in a terminal of their own.',
      inputSchema: {
        type: 'object',
        properties: {
          command: { type: 'string', minLength: 1, maxLength: 8_000 },
          timeoutSeconds: { type: 'integer', minimum: 1, maximum: EXEC_MAX_TIMEOUT_MS / 1000 },
          maxChars: { type: 'integer', minimum: 200, maximum: EXEC_OUTPUT_MAX_CHARS },
        },
        required: ['command'],
      },
    },
  },
];

/** The git tools a machine runs with the person's own git. */
const GIT_ON_MACHINE: readonly string[] = [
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

/**
 * Those tools as a code project defines them — name, input, whether they
 * only read, how long they may take — without what runs them there. The
 * binding names no checkout: nothing of it is used until a tool is called,
 * and none of these is.
 */
function gitSpecs(): MachineToolSpec[] {
  const defined = new Map(
    codeTools({
      target: { subject: '' },
      workspaceId: '',
      repoFullName: '',
      repoProvider: '',
      origin: '',
      subagent: true,
    }).map((tool) => [tool.def.name, tool])
  );
  return GIT_ON_MACHINE.flatMap((name) => {
    const tool = defined.get(name);
    if (!tool) return [];
    return [
      {
        def: tool.def,
        ...(tool.readOnly ? { reads: true as const } : {}),
        ...(tool.timeoutMs ? { timeoutMs: tool.timeoutMs } : {}),
      },
    ];
  });
}

let specs: MachineToolSpec[] | null = null;
function machineSpecs(): MachineToolSpec[] {
  return (specs ??= [...SPECS, ...gitSpecs()]);
}

/** The names a local code project's turn may call on the machine. */
export function machineToolNames(): string[] {
  return machineSpecs().map((spec) => spec.def.name);
}

/**
 * How long the turn waits on the machine for this call: inside the
 * runner's own budget for the tool, so the machine is told to give a call
 * up before the runner walks away from it.
 */
export function machineWaitMs(
  tool: string,
  input: Record<string, unknown>,
  budgetMs?: number
): number {
  if (tool !== 'code_run') return budgetMs ? budgetMs - RUN_GRACE_MS : FILE_WAIT_MS;
  const asked = typeof input.timeoutSeconds === 'number' ? input.timeoutSeconds : null;
  const seconds = Math.min(
    asked && asked > 0 ? asked : RUN_DEFAULT_SECONDS,
    EXEC_MAX_TIMEOUT_MS / 1000
  );
  return seconds * 1000 + RUN_GRACE_MS;
}

/** The code_* tools bound to one connected machine. */
export function machineTools(machine: CodeMachineRecord): LocalTool[] {
  return machineSpecs().map(({ def, reads, timeoutMs }) => {
    const budgetMs = def.name === 'code_run' ? MACHINE_RUN_TOOL_TIMEOUT_MS : timeoutMs;
    return {
      def,
      ...(reads ? { readOnly: true } : {}),
      ...(budgetMs ? { timeoutMs: budgetMs } : {}),
      async execute(input, context) {
        if (!reads && context.readOnly)
          return errorResult('The organization is in read-only mode.');
        return callMachine({
          machine,
          chatId: context.chatId,
          cipher: context.cipher,
          tool: def.name,
          input,
          waitMs: machineWaitMs(def.name, input, timeoutMs),
          ...(context.signal ? { signal: context.signal } : {}),
        });
      },
    };
  });
}
