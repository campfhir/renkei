/**
 * The command line, read: which command, and what it was given.
 */

export class Quit extends Error {}

/** End the command with a message for the person, and a failing exit. */
export function quit(message: string): never {
  throw new Quit(message);
}

export interface Args {
  command: 'chat' | 'resume' | 'login' | 'logout' | 'help';
  code: string | null;
  prompt: string | null;
  server: string | null;
  session: string | null;
}

export function parseArgs(argv: string[]): Args {
  const args: Args = { command: 'chat', code: null, prompt: null, server: null, session: null };
  const rest = [...argv];
  while (rest.length > 0) {
    const word = rest.shift() ?? '';
    if (word === '-p' || word === '--prompt') args.prompt = rest.shift() ?? '';
    else if (word === '--server') args.server = rest.shift() ?? '';
    else if (word === '--session') args.session = rest.shift() ?? '';
    else if (word === '-h' || word === '--help' || word === 'help') args.command = 'help';
    else if (word === 'login' || word === 'logout') args.command = word;
    else if (word === 'resume') {
      args.command = 'resume';
      args.code = rest.shift() ?? null;
    } else quit(`Unknown argument: ${word}. Try renkei --help.`);
  }
  return args;
}
