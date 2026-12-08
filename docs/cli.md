# The Renkei CLI (`apps/cli`)

`renkei` is Renkei working in a folder on the person's own machine. The
folder is a **local code project** (`docs/chat.md`, "Local code projects"):
the turn runs on the server through the ordinary turn runner — the person's
connectors, auto mode, the high-risk list, the organization's locks, the
history in the chat's own rows — and only the `code_*` file, command and
git calls are carried out on the machine, by this command.

```
renkei login --server https://renkei.example.com
renkei                      a new chat in this folder
renkei resume 1a2b3c4d      carry on the chat with that resume code
renkei -p "run the tests"   one message, then exit (also after resume <code>)
renkei logout
```

From a checkout: `pnpm --filter @renkei/cli start -- <args>`, or
`apps/cli/bin/renkei.mjs` on the PATH. It needs Node 24 and nothing else;
`rg` is used for searches when the machine has it.

## What it does

- **The line** (`src/machine.ts`). While the command runs it holds
  `POST /api/code/local/projects/:id/machine` open. `call` events are run
  in the folder (`src/tools/`) and answered at
  `…/machines/:machineId/calls/:callId`; `cancel` kills what is running for
  a call. A dropped line is opened again with a growing pause; a call
  already running is not started twice, and an answer that could not be
  delivered is offered again. A 4xx (signed out, the project deleted) ends
  it rather than retrying.
- **A turn** (`src/turn.ts`, `src/transcript.ts`). A message is the page's
  own `POST /api/chat/chats/:id/turns`; the turn's stream is followed and
  printed. The stream comes as live deltas or as snapshots, sometimes one
  after the other, so `Transcript` remembers what it printed per message
  and block. A permission ask is put to the person in the terminal and
  answered through the turn's `permission` route; Ctrl-C asks the server to
  stop the turn (`cancel`), and a second Ctrl-C quits.
- **The tools** (`src/tools/`). `code_ls`, `code_find`, `code_grep`,
  `code_read_file`, `code_write_file`, `code_edit_file`,
  `code_delete_file`, `code_move_file`, `code_run`, and the git family
  (`git.ts`), each taking the input the server's tool of that name
  declares (`apps/web/lib/code/local/tools.ts`) and answering the text the
  model reads. A tool this build does not know answers so.
- **Resuming.** A chat's resume code is the head of its id; the server
  holds the history, so `renkei resume <code>` needs nothing kept here.

## What is and is not confined

The **file tools** stay inside the folder (`src/tools/paths.ts`): no `..`,
no absolute path elsewhere, no link that leads out, nothing under `.git`.
The **git tools** pass what the model wrote as arguments, never through a
shell and never as options. A **command** (`code_run`) is the person's own
shell, with their logins, and nothing confines it: it ends at its time
limit or on Stop, process tree and all, and that is the whole promise. The
command says this once per folder before it starts, and a person who wants
to be asked before commands marks `code_run` high risk under Preferences ›
Code projects.

## What it keeps

One file, `cli.json`, in the person's config folder (`$RENKEI_CONFIG_DIR`,
else `$XDG_CONFIG_HOME/renkei`, `%APPDATA%\renkei` on Windows), readable by
its owner only: the server, the session, which project each folder belongs
to, and which folders' notice was accepted. Nothing is written into the
project folder.

## Signing in, for now

There is no sign-in for a command yet: `renkei login` takes the value of
the `renkei_session` cookie of a browser that is signed in, and the command
then acts on that browser's session and the key connected to it. A sign-in
of its own — approved from a signed-in browser, with the key sealed to the
machine as it is to another device — is the next step, and replaces this.

## Tests

`pnpm --filter @renkei/cli test`: the tools against a real temporary
folder, the stream parser, the transcript, the command line.
`apps/web/e2e/cli.spec.ts` runs the command itself as a process against
the browser suite's server: sign in, a message whose turn writes a file and
runs a command in the folder, the reply in the terminal and on the page, a
resume by code, and a session at the prompt.
