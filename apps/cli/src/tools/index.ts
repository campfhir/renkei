/**
 * One tool call, run on this machine: what the server's code_* tools of a
 * local code project come down to (apps/web/lib/code/local/tools.ts names
 * them and their inputs). A tool this CLI does not know — a newer server
 * — answers so, as a failure the model can read; so does anything that
 * throws.
 */

import { edit, find, grep, ls, move, read, remove, write } from './files';
import { GIT_TOOLS, runGitTool } from './git';
import { failed, messageOf, num, str, type ToolAnswer } from './result';
import { runCommand } from './run';

export type { ToolAnswer } from './result';

async function dispatch(
  root: string,
  tool: string,
  input: Record<string, unknown>,
  signal?: AbortSignal
): Promise<ToolAnswer> {
  switch (tool) {
    case 'code_ls':
      return ls(root, input);
    case 'code_find':
      return find(root, input, signal);
    case 'code_grep':
      return grep(root, input, signal);
    case 'code_read_file':
      return read(root, input);
    case 'code_write_file':
      return write(root, input);
    case 'code_edit_file':
      return edit(root, input);
    case 'code_delete_file':
      return remove(root, input);
    case 'code_move_file':
      return move(root, input);
    case 'code_run': {
      const timeoutSeconds = num(input.timeoutSeconds);
      const maxChars = num(input.maxChars);
      return runCommand(
        root,
        {
          command: str(input.command),
          ...(timeoutSeconds ? { timeoutSeconds } : {}),
          ...(maxChars ? { maxChars } : {}),
        },
        signal
      );
    }
    default:
      return GIT_TOOLS.includes(tool)
        ? runGitTool(root, tool, input, signal)
        : failed(`This machine's Renkei CLI does not know the tool ${tool}; it may need updating.`);
  }
}

export async function runTool(
  root: string,
  tool: string,
  input: Record<string, unknown>,
  signal?: AbortSignal
): Promise<ToolAnswer> {
  try {
    return await dispatch(root, tool, input, signal);
  } catch (error) {
    return failed(messageOf(error));
  }
}
