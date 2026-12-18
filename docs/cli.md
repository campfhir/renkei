# The Renkei CLI (`apps/cli`)

`renkei` is Renkei working in a folder on the person's own machine. The
folder is a **local code space** (`docs/chat.md`, "Local code spaces"):
the turn runs on the server through the ordinary turn runner — the person's
connectors, auto mode, the high-risk list, the organization's locks, the
history in the chat's own rows — and only the `code_*` file, command and
git calls are carried out on the machine, by this command.

```
renkei login --server https://renkei.example.com
renkei login --code         the same from a remote machine
renkei                      your chats in this folder to carry on, or a new one
renkei --new                a new chat in this folder, without the list
renkei resume 1a2b3c4d      carry on the chat with that resume code
renkei -p "run the tests"   one message in a new chat, then exit (also after resume <code>)
renkei --plain              the chat as plain lines instead of the full screen
renkei logout
renkei update               replace the command with the server's build
renkei version
```

It is written in Go, with no cgo, so it is one static file per platform
and cross-compiles from any machine. Everything but the full screen is
the standard library; the screen is drawn with Bubble Tea and its
companions (`charm.land/bubbletea/v2`, `bubbles`, `lipgloss`). `rg` is
used for searches when the machine has it; `git` for the git tools.

## The screen

In a terminal, `renkei` takes the whole screen (`internal/tui`): a
banner nobody takes for their shell, the chat's thread under it, and at
the bottom the message box with a line saying which model, thinking and
mode the next message goes out with. Between the two sits what is
waiting: the reply in progress (a spinner, what it is doing, for how
long), the messages queued behind it, the files to go with the next
one, and a tool asking to run, answered with a key.

It shows the chat, not only what was typed here. It reads the thread
when it opens, and holds the chat's **watch**
(`GET /api/chat/chats/:id/watch`, `apps/web/lib/chat/watch.ts`): which
turn is running, the queue, and whether the thread has grown — so a
message sent from the page streams in the terminal too, with its
prompt, and a queue changed on the page changes here.

The message box does what the page's does, less voice:

| Typed                                | Key    | Does                                                       |
| ------------------------------------ | ------ | ---------------------------------------------------------- |
| `/model [name]`                      | Ctrl+O | the models to pick from, or switch to the one named        |
| `/thinking [on\|off]`                | Ctrl+T | let the model think before it answers                      |
| `/auto [on\|off]`                    |        | auto mode                                                  |
| `/retry`                             | Ctrl+R | send the last message again, dropping the replies after it |
| `/edit`                              |        | put the last message back in the box to correct and resend |
| `/attach <file>`                     |        | attach a file or screenshot to the next message            |
| `/paste`                             | Ctrl+V | attach the image on the clipboard                          |
| `/detach`                            |        | drop the files waiting to be sent                          |
| `/tools [on\|off <name>]`            |        | the connectors this chat may use, or switch one            |
| `/bots [add\|remove <name>]`         |        | the bots to ask with `@name`, or change who is in the chat |
| `/queue [drop <n>\|edit <n>\|clear]` |        | the messages waiting behind the reply                      |
| `/compact`                           |        | fold the older part of the chat into a summary             |
| `/stop`                              | Esc    | stop the reply                                             |
| `/new`, `/resume <code>`             |        | another chat of this folder                                |
| `/rename <title>`                    |        | name the chat, to know it again in the list `renkei` shows |
| `/update`                            |        | replace the command with the server's build                |
| `/help`, `/exit`                     | Ctrl+D |                                                            |

Enter sends; Shift+Enter, Alt+Enter or Ctrl+J starts a new line. Up
and Down are a shell's: on the box's first line Up brings back the
message before (the chat's earlier prompts, then what was sent here,
commands included), keeping what was being typed to come back to with
Down (`internal/tui/history.go`). Typing `/` lists the commands that
begin with what is typed, with what each does; Up and Down pick one, Tab
takes it, and Enter takes it too — running it, or leaving it in the box
for a command that takes words. PgUp and PgDn scroll the thread, and
stay where they leave it while a reply streams in below; a Mac's
terminals keep plain Fn+Up and Fn+Down for their own scrollback, so the
Shift, Ctrl and Alt forms scroll too, as do Shift+Up and Shift+Down, and
Shift+Home and Shift+End (top and bottom). A
message sent while a reply runs is queued behind it, on the server,
where the page shows it too; whichever of the two is open sends it when
the reply ends. Tab completes a `/command`, a `#file` of the folder, an
`@bot` at the start of the message, and the connector or bot named
after `/tools on`, `/tools off`, `/bots add` and `/bots remove` — a
`#file` is only its path in the message: the model reads it on the
machine itself. A path with a space in it is completed in quotes,
`#"my notes/plan.md"`, and Tab goes on inside a quote left open; on
Windows a path may be typed with either slash, and a folder is
completed with the one last typed. An image dragged into the terminal (pasted as its path)
is attached; `/paste` reads the clipboard with the system's own tool
(`osascript`, PowerShell, `wl-paste` or `xclip`) and says so when there
is none. The model's words are shown as it wrote them: Markdown is not
drawn.

**Bots.** A message that starts with `@` and a bot's name is for that
bot: it goes out as typed, with the bot's id beside it (`agentId` on the
turn), as the page's @-mention does. A name may hold spaces, so the
longest name the message begins with is the one meant, whatever its
case; an `@` that names no bot, or one further in, is only words. The
bots to ask are read with the chat (`GET /api/chat/agents`, the chat's
own first, then its space's team). The queue has no place for a bot, so
a message that waited — behind a reply, off the line, for the server —
is read again for its bot as it leaves. `/bots` lists them, marking
those in the chat and on the team and saying whose a shared one is;
`/bots add <name>` and `/bots remove <name>` change who is in the chat
(`…/members`), the bots it hands work to without asking again. A name
is the bot's own or the beginning of only one. A task the model hands a
bot shows in the thread as `Asked <name>` with the task beside it. The
folder is a code space, so the bot works on its files itself
(`code_ask_bot`, `docs/chat.md`, "Bots in a code space"): its file and
command calls come down the line like the chat's own, and its reply is
shown whole under the call. What it may do beyond reading is set per bot
on the space's Team card.

**Tools.** `/tools` lists the connectors the chat may use
(`GET /api/chat/chats/:id/tools`): which are on, how many tools each
brings, and which the space keeps on. `/tools off <name>` and
`/tools on <name>` switch one, by its label or key or the beginning of
only one, from the next message on; the server's refusal — the space
keeps it on, the chat is somebody else's — is said as that.

With `-p`, `--plain`, or input or output that is not a terminal, the
chat is lines printed one after another, for a script: that form shows
only the turns it sends itself, and has no commands but `/exit`: a
message there is for no bot, and the chat's tools are as they were set.

## Getting it

The **Connectors** page has a "Renkei CLI" card whose Download opens a
dialog on the build for the machine the browser runs on — its system and
its processor — with the other builds a pick away and the lines to paste
for the one shown (download, put on the path,
`renkei login --server <this server>`).
The web app serves the builds from `cli-dist` beside it (`RENKEI_CLI_DIST`
moves it) at `/api/cli/downloads/<file>`, without a sign-in: the files are
the same for everybody and an install line has no session to show
(`apps/web/lib/cli/downloads.ts`).

`apps/cli/build.sh [out] [version]` builds all six — Linux, macOS and
Windows, each for x86-64 and ARM64 — and the web image's build runs it
(`docker/Dockerfile`, stage `cli`). From a checkout:
`pnpm --filter @renkei/cli dist`, or `go run ./cmd/renkei` in `apps/cli`.
A server with no builds beside it (a dev server) says so on the card.
CI builds the six on every run and keeps them as the run's `renkei-cli`
artifact (`.github/workflows/ci.yml`, job `cli`).

## Staying up to date

The command knows its version (`renkei version`; `build.sh` stamps it
with the version it is given, the image build with the app's), and the
server says which version its builds are: `build.sh` writes `version`
and `SHA256SUMS` beside them, and `GET /api/cli/version` answers both,
without a sign-in, like the downloads (`apps/web/lib/cli/downloads.ts`).
The command asks at most once a day (remembered in `cli.json`, three
seconds at most, never holding up the start) and, when the server hands
out any other version — newer or older, since the command speaks that
server's API — says so: a line under the thread with `/update`, or a
line at the start with `--plain`. `renkei update` and `/update` download
the build for the machine from the signed-in server, check it against
the server's SHA-256, and rename it over the running file
(`internal/update`); the new one starts at the next run. Windows will
not overwrite a running program, so the old file is moved aside and
removed at the next start. A command built from a checkout says `dev`
and is never offered an update, though `renkei update` still replaces
it on request.

## Signing in

No code is typed, no cookie pasted and nothing is polled
(`apps/web/lib/cli/sign-in.ts`, `apps/cli/internal/signin`):

1. `renkei login` makes an X25519 key pair, opens a port on `127.0.0.1`,
   and asks the server for a sign-in (`POST /api/cli/sign-ins`: its public
   key, the machine's name, the port). It is given the sign-in's id and a
   token only it holds, prints the page's address and the key's **code**,
   and opens the page in the browser (`--no-browser` only prints).
2. The person, signed in to Renkei in that browser, sees the machine's
   name and the same code, and presses **Accept**. Their browser seals
   their user key to the machine's public key; the server makes the
   machine a session of the person's own and answers a one-time **grant**
   inside the address of the machine's loopback port.
3. The page sends the browser there. The command, now holding the grant,
   claims the session and the sealed key with it and its token, once
   (`…/sign-ins/:id/claim`). It opens the key with the private half that
   never left it and seals it to Renkei's key service for its session,
   exactly as a browser does at sign-in.

The grant is what proves the machine. It only ever travels to the
loopback of the computer the accepting browser runs on, so somebody who
starts a sign-in and gets a person to press Accept on its page gains
nothing: their machine never sees the grant, and the token alone claims
nothing. The address the browser is sent to is built by the server from
the port and is always `127.0.0.1`. The page still says what accepting
means and shows the code to compare.

It follows that the browser must be able to reach the command's
loopback: they run on the same computer.

**A remote machine: `renkei login --code`.** The command then opens no
port and asks without one. Accepting answers a short code instead of an
address; the page shows it, the person types it at the command's prompt,
and the command claims with it as it would with the grant — the session
and key come back in that answer. Case, spaces and the dash are
forgiven. A code can be guessed at where a grant cannot, so the server
counts wrong ones from the machine holding the token and closes the
sign-in at the fifth. And a code can be read out: the page says to type
it only into the terminal the person started themselves.

A sign-in lasts ten minutes, is answered once, and is in the audit log
(`cli.sign-in-accepted`, `cli.sign-in-denied`). Deny sends the browser to
the command as well, so it stops waiting at once. Accept needs a browser
that holds the person's key; one that does not says so and can only deny.

When the key service restarts, a session's key is gone from it. The
command seals it again at its next start from the copy it keeps, to
instances it has sealed to before or that a signing key it already trusts
vouches for; anything else it refuses, and `renkei login` settles it.

## What it does

- **The line** (`internal/machine`). While the command runs it holds
  `POST /api/code/local/spaces/:id/machine` open. `call` events are run
  in the folder (`internal/tools`) and answered at
  `…/machines/:machineId/calls/:callId`; `cancel` kills what is running for
  a call. A dropped line is opened again with a growing pause; a call
  already running is not started twice, and an answer that could not be
  delivered is offered again. A 4xx (signed out, the space deleted) ends
  it rather than retrying.
- **A turn** (`internal/turn`, `internal/transcript`). A message is the
  page's own `POST /api/chat/chats/:id/turns`; the turn's stream is
  followed and printed. The stream comes as live deltas or as snapshots,
  sometimes one after the other, so the transcript remembers what it
  printed per message and block. A permission ask is put to the person in
  the terminal and answered through the turn's `permission` route; Ctrl-C
  asks the server to stop the turn (`cancel`), and a second Ctrl-C quits.
- **The tools** (`internal/tools`). `code_ls`, `code_find`, `code_grep`,
  `code_read_file`, `code_write_file`, `code_edit_file`,
  `code_delete_file`, `code_move_file`, `code_run`, and the git family
  (`git.go`), each taking the input the server's tool of that name
  declares (`apps/web/lib/code/local/tools.ts`) and answering the text the
  model reads. A tool this build does not know answers so.
- **The queue, and the line going down.** The full screen tells the
  server it sends the chat's queue (`sendsQueue` on the line), so a page
  open on the same chat holds back and sends nothing twice. What is
  typed while the machine is off the line, or refused because the server
  lost it (`machine-offline`), waits in the queue, marked as the
  machine's (`from: "machine"`); when the line is back — or at the start,
  once the chat is read and its queue heard — the machine's messages go
  out first, then the page's.
- **The server going away.** A request that finds no server, times out,
  or gets a 5xx from one restarting counts as the server being
  unreachable (`api.Unreachable`); a 4xx is its answer. The line, the
  chat's watch and a reply being followed all keep trying. Meanwhile
  the full screen says it cannot reach the server, and what is typed,
  or what a failed send or queue save was carrying, is held on the
  machine ("Waiting for the server"), never handed to a server that
  might not have it. When the server answers again (the watch reopens
  or the line is back), the chat is read again and what the server has
  replaces what was on screen, whatever happened here meanwhile. The
  held messages join the server's queue after what it holds, and the
  machine's go out first, held or queued, each under the id it was
  first sent with (`sendId`, drawn once per message: `internal/sendid`).
  A send that reached the server but whose answer was lost is therefore
  answered with the turn it already started, never posted twice; plain
  mode (`-p` and the prompt) posts a message up to four times while the
  server cannot be reached, under one id. When the watch drops, the
  queue it last said is not trusted: what is held waits for the reopened
  watch to say again what the server holds. A message held while the CLI
  is closed is lost; the queue on the server is not.
- **The page's Files tab** (`internal/tools/page.go`, `internal/watch`).
  The space page lists, reads and saves the folder through the same
  line, with calls of its own that belong to no chat: `fs_list` (a
  folder's entries, folders first, no `.git`), `fs_read` (a file's text
  and its SHA-256, up to 1 MiB) and `fs_write` (the text and the checksum
  it was read with; a file changed since is refused as a conflict rather
  than overwritten, and the write lands whole, keeping the file's mode).
  All three stay inside the space folder. While the line is up the
  command watches the folder (fsnotify; dependency and build folders such
  as `node_modules`, `.git` and `dist` are left out, up to 4000 folders)
  and tells the server once a burst of changes settles
  (`POST …/machines/:machineId/changes`), so the page reads again what it
  shows.
- **Resuming.** A chat's resume code is the head of its id; the server
  holds the history, so `renkei resume <code>` needs nothing kept here.
  Plain `renkei` in a folder where the person already has chats lists
  them first (`GET /api/code/local/spaces/:id/chats`: their own, not
  archived, newest first, ten at most), each with its title, how long ago
  it was last touched and its resume code, under "Start a new chat". On
  the full screen it is a list picked with Up, Down and Enter (or a row's
  number; `n` for a new chat, Esc leaves) before the chat takes the
  screen (`internal/tui/picker.go`); in plain lines, numbered rows and a
  question, answered with a number, a resume code or Enter for a new
  chat. `--new` skips it, and so do `-p` and input that is not a person
  at a terminal (a script's piped lines are messages, not answers): those
  start a new chat as before. The chat's name is shown in the screen's
  bottom line and the terminal's title; the server names a chat after
  its first reply, and `/rename` (the page's own `PATCH
/api/chat/chats/:id`) or the space page's Chats tab renames it.
- **The folder's space, found again.** Which space a folder is lives in
  `cli.json`. A folder with no note there — a new config folder, a
  reinstall — is first looked up on the server by the machine's name and
  the folder's path, as the line last said them
  (`GET /api/code/local/spaces?label=…&root=…`, the person's own
  connections only); the newest such space that is still there is
  carried on in and noted, and only when there is none is a new one
  made.

## Nothing is confined

The command works as the person, and nothing holds it to the folder. A
tool's path is taken relative to the space folder; `..` and an absolute
path lead wherever they say (`internal/tools/paths.go`), and a command
(`code_run`) is the person's own shell with their logins. What keeps the
work in the space is the model's instructions (`LOCAL_CODE_BRIEF` in
`apps/web/lib/chat/request-builder.ts`): work in the folder, leave it only
when the work calls for it, and say so. The command says this once per
folder before it starts.

What is still refused, because it is never what anybody meant: writing,
moving or deleting under the space's `.git` by hand, deleting the
space folder itself, and a git name or revision that starts with a dash
(the git tools pass what the model wrote as arguments, never through a
shell and never as options). A command ends at its time limit or on Stop,
process tree and all. A person who wants to be asked first marks
`code_run` — or any tool — high risk under Preferences › Code spaces.

## What it keeps

The sign-in — the session and the person's user key — is kept in the
system's own store for secrets, under the server's address
(`internal/keychain`): the macOS Keychain (through `security`), the
Windows Credential Manager (the system's `advapi32`), and the Secret
Service on Linux (through libsecret's `secret-tool`). A machine with none
— a server with no desktop session, or no `secret-tool` — keeps it in
`cli.json` instead and says so at sign-in; `RENKEI_KEYCHAIN=file` asks
for that outright (the test suite does). `renkei logout` ends the session
on the server and removes it from either.

Everything else is one file, `cli.json`, in the person's config folder
(`$RENKEI_CONFIG_DIR`, else `$XDG_CONFIG_HOME/renkei`, `%APPDATA%\renkei`
on Windows), readable by its owner only: the server, which key service it
trusts, which space each folder belongs to, and which folders' notice
was accepted. Nothing is written into the space folder.

## Tests

`pnpm --filter @renkei/cli test` (`go vet` and `go test`): the tools
against a real temporary folder, paths that leave it included; the key
formats against values the web app's own code wrote; the line against a
stand-in server (a call run once, a cancel, a refusal); sign-in through
the loopback port and sealing to the key service; the file the sign-in
falls back to; the stream parser, the transcript, the
command line; the thread a turn's stream builds (`internal/thread`, the
page's reducer in Go); and the screen's rules (`internal/tui`): messages
in, the state and what is drawn after — a message queued behind a
reply, a turn started elsewhere followed, a tool's ask answered by a
key, each command, a message for a bot carrying its id out of the queue.
The sign-in's storage has its scenarios in
`packages/db/src/store/domains/cli-sign-ins`, and the two cards their
model tests (`cli/sign-in/[signInId]/sign-in.model.test.ts`,
`connectors/cli-card.model.test.ts`).

`apps/web/e2e/cli.spec.ts` builds the command and runs it as a process
against the browser suite's server: it signs in through the sign-in page,
sends a message whose turn writes a file and runs a command in the folder,
reads the reply in the terminal and on the page, resumes by code, holds a
session at the prompt, is denied from the page, signs in a second
time by a typed code, and downloads a build from the Connectors page's
dialog. Where the machine has `script` to give it a terminal, it also
runs the full screen: a message sent from the page comes up in it with
its reply, one typed into it reaches the page, and the model is picked
from its list. It needs Go, and skips
without it.
