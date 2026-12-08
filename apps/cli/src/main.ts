/**
 * The `renkei` command: Renkei working in the folder it is started in.
 *
 *   renkei login --server https://renkei.example.com
 *   renkei                      a new chat in this folder
 *   renkei resume 1a2b3c4d      carry on the chat with that resume code
 *   renkei -p "run the tests"   one message, then exit (also with resume)
 *   renkei logout
 *
 * The folder becomes a local code project on the first run. While the
 * command runs, this machine is on the line (machine.ts): the turn itself
 * runs on the server with the person's connectors and permissions, and
 * its file, command and git calls are carried out here. Closing the
 * command takes the machine off the line; the chat stays on the server
 * and is picked up again by its resume code, from here or from the page.
 */

import { basename } from 'node:path';
import { createInterface } from 'node:readline';
import { isString } from '@renkei/guards';
import { createApi, type Api } from './api';
import { parseArgs, quit, Quit, type Args } from './args';
import { holdMachine } from './machine';
import { readStore, writeStore } from './store';
import type { PermissionAsk, Printed } from './transcript';
import { runTurn, type PermissionDecision } from './turn';

const NOTICE = `Renkei will work in this folder on your machine, as you.

  It can read, change and delete files here, and run commands in your own
  shell with your own logins. The file tools are kept inside this folder;
  a command is not, and can reach anything you can. Tools you mark high
  risk (Preferences › Code projects) ask you first. Stop it at any time
  with Ctrl-C.
`;

type Ask = (question: string) => Promise<string | null>;

const dim = (text: string) => (process.stdout.isTTY ? `\x1b[2m${text}\x1b[0m` : text);
const say = (text: string) => process.stdout.write(`${text}\n`);

const HELP = `renkei                      a new chat in this folder
renkei resume <code>        carry on the chat with that resume code
renkei -p "<message>"       send one message and exit (also after resume <code>)
renkei login --server <url> sign this machine in
renkei logout               forget the sign-in`;

async function login(args: Args, ask: Ask): Promise<void> {
  const stored = readStore();
  const server = (args.server ?? stored.server ?? (await ask('Renkei address: ')) ?? '').trim();
  if (!/^https?:\/\//.test(server)) quit('The address starts with https://');
  // Until the CLI has a sign-in of its own, it borrows the browser's: the
  // value of the renkei_session cookie of a signed-in browser.
  const session = (
    args.session ??
    (await ask('Session (the renkei_session cookie of your signed-in browser): ')) ??
    ''
  ).trim();
  const api = createApi(server, session);
  const checked = await api.request('GET', '/api/keys');
  if (!checked.ok) quit(`That session was not accepted (${checked.status}).`);
  if (checked.body.sessionDelegated !== true) {
    say(
      'Signed in, but your encryption key is not connected to that session: open Renkei in the browser first.'
    );
  }
  writeStore({ ...stored, server: api.server, session });
  say(`Signed in to ${api.server}.`);
}

function signedIn(): Api {
  const stored = readStore();
  if (!stored.server || !stored.session)
    quit('Not signed in. Run: renkei login --server <address>');
  return createApi(stored.server, stored.session);
}

/** The local code project of this folder: the one remembered, else a new one. */
async function projectFor(api: Api, root: string, ask: Ask): Promise<string> {
  const stored = readStore();
  if (!stored.accepted.includes(root)) {
    say(NOTICE);
    const answer = await ask(`Work in ${root}? [y/N] `);
    if (!/^y(es)?$/i.test((answer ?? '').trim())) quit('Nothing was started.');
    writeStore({ ...stored, accepted: [...stored.accepted, root] });
  }
  const known = readStore().projects[root];
  if (known) return known;
  const made = await api.request('POST', '/api/code/local/projects', { name: basename(root) });
  if (!made.ok || !isString(made.body.projectId)) {
    quit(`The project could not be made: ${made.error || made.status}`);
  }
  const now = readStore();
  writeStore({ ...now, projects: { ...now.projects, [root]: made.body.projectId } });
  say(dim(`Made the code project "${basename(root)}" for this folder.`));
  return made.body.projectId;
}

async function chatFor(api: Api, projectId: string, code: string | null): Promise<string> {
  if (code) {
    const found = await api.request(
      'GET',
      `/api/code/local/projects/${projectId}/chats/${encodeURIComponent(code)}`
    );
    if (!found.ok || !isString(found.body.chatId)) {
      quit(
        found.status === 404
          ? `No chat of yours in this project has the code ${code}.`
          : found.error
      );
    }
    say(
      dim(
        `Resuming ${isString(found.body.title) ? `"${found.body.title}"` : 'the chat'} (${code}).`
      )
    );
    return found.body.chatId;
  }
  const made = await api.request('POST', '/api/chat/chats', { projectId });
  if (!made.ok || !isString(made.body.chatId))
    quit(`A chat could not be started: ${made.error || made.status}`);
  const chatId = made.body.chatId;
  say(dim(`New chat. Resume it later with: renkei resume ${chatId.replace(/-/g, '').slice(0, 8)}`));
  return chatId;
}

function printer(): (item: Printed) => void {
  let midLine = false;
  const line = (text: string) => {
    process.stdout.write(`${midLine ? '\n' : ''}${text}\n`);
    midLine = false;
  };
  return (item) => {
    if (item.kind === 'text') {
      process.stdout.write(item.text);
      midLine = !item.text.endsWith('\n');
    } else if (item.kind === 'tool') {
      line(dim(`● ${item.name}${item.summary ? `  ${item.summary}` : ''}`));
    } else if (item.kind === 'result') {
      line(dim(`  ${item.failed ? '✗' : '↳'} ${item.summary}`));
    } else if (item.kind === 'ask') {
      line(`Renkei wants to run ${item.ask.name}.`);
    }
  };
}

async function decide(ask: Ask, request: PermissionAsk): Promise<PermissionDecision> {
  const choices = request.locked
    ? '[y] once  [n] no'
    : '[y] once  [c] for this chat  [a] always  [n] no';
  // No answer to be had (input ended) is a no.
  const answer = ((await ask(`Allow ${request.name}? ${choices} `)) ?? '').trim().toLowerCase();
  if (answer === 'y' || answer === 'yes') return 'once';
  if (!request.locked && answer === 'c') return 'chat';
  if (!request.locked && answer === 'a') return 'always';
  return 'deny';
}

/**
 * What Ctrl-C does now: stops the turn that is running, else ends the
 * command. One place, because the terminal hands Ctrl-C to the prompt
 * (readline) while it is open and to the process otherwise.
 */
let interrupt: () => void = () => process.exit(130);

async function send(api: Api, chatId: string, text: string, ask: Ask): Promise<boolean> {
  const stop = new AbortController();
  const atRest = interrupt;
  interrupt = () => {
    if (stop.signal.aborted) return atRest();
    say(dim('\nStopping… (Ctrl-C again to quit)'));
    stop.abort();
  };
  try {
    const print = printer();
    const end = await runTurn(
      api,
      chatId,
      text,
      { print, decide: (request) => decide(ask, request) },
      stop.signal
    );
    process.stdout.write('\n');
    if (!end.started) say(`The message was not sent: ${end.error}`);
    else if (end.status !== 'completed')
      say(dim(`[${end.status}${end.error ? `: ${end.error}` : ''}]`));
    return end.started && end.status === 'completed';
  } finally {
    interrupt = atRest;
  }
}

async function chat(args: Args, ask: Ask): Promise<number> {
  const api = signedIn();
  const root = process.cwd();
  const projectId = await projectFor(api, root, ask);
  const machine = holdMachine(api, {
    projectId,
    root,
    onState: (line) => {
      if (line.state === 'reconnecting') say(dim(`[off the line: ${line.why}; trying again]`));
    },
  });
  try {
    const line = await machine.ready;
    if (line.state === 'refused') {
      if (line.status === 404) {
        // The project was deleted on the server: forget it, so the next run makes a new one.
        const stored = readStore();
        const { [root]: _gone, ...projects } = stored.projects;
        writeStore({ ...stored, projects });
        quit(
          'This folder’s project no longer exists on the server. Run renkei again to make a new one.'
        );
      }
      quit(
        line.status === 401
          ? 'The sign-in has ended. Run: renkei login'
          : `The server refused this machine: ${line.why}`
      );
    }
    say(dim(`On the line: ${root}`));
    const chatId = await chatFor(api, projectId, args.code);
    if (args.prompt !== null) return (await send(api, chatId, args.prompt, ask)) ? 0 : 1;
    for (;;) {
      const typed = await ask('\n> ');
      // Ctrl-D, or the end of piped input, ends the session like /exit.
      if (typed === null || typed.trim() === '/exit' || typed.trim() === '/quit') return 0;
      if (typed.trim()) await send(api, chatId, typed.trim(), ask);
    }
  } finally {
    machine.stop();
  }
}

/**
 * Asking the person a line. Lines typed, or piped in, before they were
 * asked for wait their turn; null means there is no more input to be had.
 */
function lineAsker(): { ask: Ask; close: () => void } {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  const waiting: string[] = [];
  let ended = false;
  let next: ((line: string | null) => void) | null = null;
  lines.on('line', (line) => {
    if (next) {
      const answer = next;
      next = null;
      answer(line);
    } else waiting.push(line);
  });
  lines.on('close', () => {
    ended = true;
    next?.(null);
  });
  lines.on('SIGINT', () => interrupt());
  return {
    ask(question) {
      const ready = waiting.shift();
      if (ready !== undefined) return Promise.resolve(ready);
      if (ended) return Promise.resolve(null);
      lines.setPrompt(question);
      lines.prompt();
      return new Promise((resolve) => (next = resolve));
    },
    close: () => lines.close(),
  };
}

async function main(): Promise<number> {
  const { ask, close } = lineAsker();
  process.on('SIGINT', () => interrupt());
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.command === 'help') say(HELP);
    else if (args.command === 'login') await login(args, ask);
    else if (args.command === 'logout') {
      writeStore({ ...readStore(), session: null });
      say('Signed out on this machine.');
    } else return await chat(args, ask);
    return 0;
  } catch (error) {
    if (!(error instanceof Quit)) throw error;
    process.stderr.write(`${error.message}\n`);
    return 1;
  } finally {
    close();
  }
}

// Said outright: a line still being retried, or a timer, must not keep the command open.
process.exit(await main());
