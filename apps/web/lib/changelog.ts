/**
 * What changed in Renkei, newest first — the content behind About.
 *
 * ## Why this is TypeScript and not CHANGELOG.md
 *
 * A markdown file at the repo root reads better in a diff, and it was the
 * first thing tried. It does not survive deployment: the runtime image copies
 * `apps/` and `packages/` and a handful of named config files, so a root
 * CHANGELOG.md is simply absent in production and reading it would throw on
 * the one machine where it matters. Shipping it would mean a Dockerfile
 * change plus a markdown parser (there is no renderer in this app, and
 * hand-rolling one is a tar pit for the sake of two heading levels).
 *
 * As a module it ships with the bundle, needs no parser, and the compiler
 * catches a malformed entry. The cost is that it is edited as code.
 *
 * ## Writing entries
 *
 * For the people who USE Renkei, not the people who wrote it. Say what is
 * different now. If nobody outside this codebase would notice the change, it
 * does not get an entry — a changelog that lists refactors is one nobody
 * reads, and then the entries that matter are missed too.
 *
 * `date` is the day the work landed on `main`, ISO. Entries are not written by
 * hand into a finished release: `pnpm changelog add` stamps today's date as
 * the work lands, and `pnpm changelog check` runs in CI and fails a pull
 * request that changes the product without an entry (a commit saying
 * `Changelog: none` opts out). `node scripts/changelog.mjs` documents both.
 */

export interface ChangelogEntry {
  /** What changed, in a few words. */
  title: string;
  /** One or two sentences. Say the behaviour, not the implementation. */
  detail: string;
  kind: 'added' | 'changed' | 'fixed';
}

export interface ChangelogRelease {
  /** ISO date (YYYY-MM-DD) the work landed on main. */
  date: string;
  /** Optional theme, when a group of entries share one. */
  heading?: string;
  entries: ChangelogEntry[];
}

export const CHANGELOG: ChangelogRelease[] = [
  {
    date: '2026-12-16',
    entries: [
      {
        kind: 'changed',
        title: 'Code and the CLI wait on a code host',
        detail:
          'The Code entry in the menu and the Renkei CLI’s download on the Connectors page show once you have Bitbucket or GitHub connected.',
      },
      {
        kind: 'added',
        title: 'Local code spaces get the code pane',
        detail:
          'A chat in a code space on your own machine now has the same code pane as a repository space: the folder’s files in tabs, what changed since the last commit, and a commit and a push through your machine’s own git. When the folder’s origin is on GitHub or Bitbucket, the pane also shows the repository there, with the pull request open from your branch and its latest CI run.',
      },
    ],
  },
  {
    date: '2026-12-15',
    entries: [
      {
        kind: 'added',
        title: 'Bots can set up Outlook inbox rules',
        detail:
          'A bot with Outlook can list, create, change and delete inbox rules that file, mark read, categorise or set the importance of mail as it arrives, so noise is handled without the bot reading it. Rules never forward, redirect or delete mail; a rule you made in Outlook that does keeps it.',
      },
      {
        kind: 'added',
        title: 'Outlook search by sender domain, oldest first',
        detail:
          'A bot can find and clean up mail from a whole domain, such as everything from example.com and its subdomains, and work through a backlog from the oldest message. A count of matching mail now shows the top domains as well as the top senders.',
      },
    ],
  },
  {
    date: '2026-12-14',
    entries: [
      {
        kind: 'added',
        title: 'Bots in code spaces',
        detail:
          'A code space has a Team now: add your bots under its settings and type @ in one of its chats to hand a bot a task. The bot works on the space’s files with your access and answers in the chat under its name. A bot always reads; whether it may change files and run commands, and whether it may use git and the repository’s host, is set per bot on the Team card.',
      },
      {
        kind: 'changed',
        title: 'File paths are completed with #, not @',
        detail:
          'In a code space’s chat and in the Renkei CLI, type # to complete a file’s path. @ is a bot everywhere. A path with a space in it goes in quotes, and Enter after an issue number such as #123 still sends the message.',
      },
      {
        kind: 'added',
        title: 'Bots and tools from the Renkei CLI',
        detail:
          'In the CLI, start a message with @ and a bot’s name to hand it the task, and /bots lists them and adds or removes one for the chat. /tools lists the connectors the chat may use and switches one on or off, which before took the page or your defaults.',
      },
      {
        kind: 'added',
        title: 'Previews of apps that link from the root of the site',
        detail:
          'A code chat can start a preview with a base path, so a Next.js, Vite or similar app loads its styles and scripts and keeps its links inside the preview. The app reads the path from RENKEI_PREVIEW_BASE_PATH.',
      },
      {
        kind: 'fixed',
        title: 'Preview share links keep working after the first page',
        detail:
          'A share link no longer answers "unauthorized" on everything after its first request, and an address ending in a slash is no longer redirected to one that does not exist on a preview host.',
      },
      {
        kind: 'fixed',
        title: 'The assistant hears when a card in the chat fails',
        detail:
          'When a mockup or chart throws an error, or a preview card’s Send or Confirm fails, the assistant is told what went wrong and answers right away, so it can explain and show a corrected card.',
      },
      {
        kind: 'fixed',
        title: 'Import channel cards work again',
        detail:
          'Confirming a Mirth channel, alert or other import from a card no longer fails with "No such staged file"; the card now finds the file in the same chat it was staged in.',
      },
      {
        kind: 'changed',
        title: 'Tabs that do not fit wait under More',
        detail:
          'On a phone or a narrow window, a project’s tabs and a bot’s tabs no longer scroll sideways: the ones that fit stay in the row, the open one always among them, and the rest are under More.',
      },
      {
        kind: 'added',
        title: 'Pictures in Confluence pages',
        detail:
          'Images an assistant puts in a Confluence page, blog post or comment now show in the page instead of as links, and editing a page keeps the pictures already in it.',
      },
    ],
  },
  {
    date: '2026-12-13',
    entries: [
      {
        kind: 'added',
        title: 'SharePoint files described for you',
        detail:
          'With summaries switched on for the organization, a file added to a project’s SharePoint folder is read (by OCR for a scan) and given a title, a description and tags, and the library’s own columns are filled in where the file answers them. The file keeps its name. Open Details on the Files tab to correct what was written.',
      },
      {
        kind: 'added',
        title: 'A project’s files in SharePoint',
        detail:
          'A project manager can choose a SharePoint folder on the project’s Files tab. Files added after that go into the folder as whoever added them, and the project links to them there; SharePoint decides who can open them. The files the project already had move there in the background, and each is deleted from Renkei once SharePoint has it. A project with no folder keeps its files in Renkei as before.',
      },
      {
        kind: 'added',
        title: 'Tickets on a deliverable',
        detail:
          'A project’s deliverable can be tied to the Jira and Service Management tickets its work is tracked in, by key or pasted link. Its page shows each ticket’s title and status as Jira shows them to you, and the plan names them beside the deliverable. A ticket’s status never changes the deliverable’s: done is still a sign-off.',
      },
      {
        kind: 'changed',
        title: 'Fabric page and Tools page removed',
        detail:
          'The Fabric page is gone; Fabric is read through its tools in chat, and the connector card stays. The Tools page is gone too: My usage now lists the tools you call most and the ones failing most.',
      },
      {
        kind: 'changed',
        title: 'Jira and Salesforce administration are read-only',
        detail:
          'Change requests are gone: the Jira Administration and Salesforce Admin connectors now only read, and the Changes queue and review pages are removed. Make configuration changes through CI/CD blocks and code spaces instead.',
      },
      {
        kind: 'fixed',
        title: 'Confluence uploads through an organization account',
        detail:
          "A bot attaching a file to a Confluence page through the organization's Confluence account now uploads it on that account, instead of failing for want of the person's own Confluence connection.",
      },
      {
        kind: 'added',
        title: 'SharePoint organization accounts',
        detail:
          "Admins can add a SharePoint service account under Organization accounts, for the people and groups they choose, either read only or allowed to make changes such as uploading files. Bots whose people have no SharePoint of their own work through it; it is never indexed into anyone's Library, and changing what it may do asks for it to be signed in again.",
      },
      {
        kind: 'fixed',
        title: 'Canceled meetings in your briefing',
        detail:
          'Canceled meetings now show struck through in Your day, and Your day is hidden when the briefing was not written today.',
      },
      {
        kind: 'added',
        title: 'Projects: a plan people and bots work through together',
        detail:
          "Projects (Alt+P) is now a place to run a piece of work: milestones and deliverables, a charter its sponsors approve, and a project manager, product owner, contributors and stakeholders. Work is given to a person, who can hand it to their own bots; deliverables are signed off by the product owner. Stakeholders ask the project's assistant, send requests the project manager takes on, answers or declines, and read the updates posted to everyone on the project.",
      },
      {
        kind: 'changed',
        title: 'Your projects are now called Spaces',
        detail:
          'The shared chats, files and code you kept in a project are now a space, with a ringed planet in the menu and Alt+S to open them. Nothing in them moved. Old links to a project no longer open; code spaces clone again the first time they are used, and their environment variables need entering again.',
      },
    ],
  },
  {
    date: '2026-12-12',
    entries: [
      {
        kind: 'changed',
        title: '“Start a task now” is “Check for work now”',
        detail:
          "The row in a bot's ⋯ menu that has it work without waiting for what it watches now reads Check for work now. On a phone, the line that says a task started sits under the buttons instead of pushing the ⋯ button away from Message. Saving a bot's job right after changing what it watches no longer drops the change.",
      },
      {
        kind: 'added',
        title: 'Delete a bot from its own page',
        detail:
          "A bot's page has Delete at the end of its ⋯ menu, for its owner. A dialog names the bot and asks before anything is deleted; its task history goes with it, and you land back on your bots.",
      },
      {
        kind: 'changed',
        title: "Stuck and queued tasks show on a bot's Tasks tab",
        detail:
          "A bot's Tasks tab now says when tasks have been stuck for over two hours, with the button that halts them, and shows its queue: what is up next, how many wait behind it, and what the queue gave up on. Both used to be only on the page of everything it has looked at. On an approval card, Details is now a link in the card's top corner that opens the calls it will make, with their arguments, in a dialog.",
      },
      {
        kind: 'changed',
        title: 'A task is what was asked and what came of it',
        detail:
          "A bot's Tasks tab says each task's outcome in a line, with filters and a search over the list, and a waiting task can be approved on its row. A task's page shows what was asked and the outcome; the steps it took are behind How it did it, with each call laid out to read. Do it again is gone: message the bot to ask again.",
      },
      {
        kind: 'changed',
        title: 'A bot asks for your OK in the chat',
        detail:
          "When a bot you asked in a chat needs a go-ahead or an answer, the card is in the thread: what it wants to do, in the bot's own words with a line for each change, and Approve and Decline there. Details, in the card's corner, opens the calls it will make with their arguments. When the decision is someone else's, the card says who it is waiting for.",
      },
      {
        kind: 'added',
        title: 'A photo for a bot, and one for you',
        detail:
          "Press a bot's face at the top of its page to give it a photo; it is shown wherever the bot is. Your own photo is under Preferences, Profile, and takes the place of your initials in the top bar and where a bot is shared with you. A photo is cropped to a square, and everyone in your organization can see it.",
      },
      {
        kind: 'changed',
        title: "A bot's page has a Team tab, and no About card",
        detail:
          'The card beside every tab is gone, and the tabs have the whole width. A bot\'s job is under its name. "Shared with" is now Team: the people it is shared with, the bots it works with and its on switch. The model it thinks with is on What it knows, and its tools are listed once, on What it may do.',
      },
      {
        kind: 'changed',
        title: "A bot's Usage tab shows what My usage shows, and who used it",
        detail:
          "Pick a period to see the bot's tokens, tasks, tool calls and active days, its tokens by model and the tools it used most. Who used it lists the people who asked it, the bots that handed it tasks and what it started on by itself. Someone a bot is shared with sees only their own asks.",
      },
      {
        kind: 'added',
        title: 'A Watches tab on every bot',
        detail:
          'Each connector a bot can watch is a card that says whether it is watching. Open a card to switch a watch on and narrow it: which mail, from whom, which spaces. The clock, another bot and another system have cards of their own.',
      },
      {
        kind: 'changed',
        title: 'A bot is edited on its own page',
        detail:
          "There is no separate edit screen any more. Rename a bot with the pencil beside its name, change its job in the About card, choose what it watches on the new Watches tab, and edit its instructions, guardrails and accounts on What it knows and What it may do. Saving a new job has the bot's instructions written again for it.",
      },
      {
        kind: 'fixed',
        title: 'Tabs no longer scroll up and down on a phone',
        detail:
          "The row of tabs on a bot's page, a project and a code environment could be dragged a pixel up and down on an iPhone. It now only moves sideways, when there are more tabs than fit.",
      },
      {
        kind: 'changed',
        title: 'Connect what you use',
        detail:
          'The Connectors page is now “Connect what you use”. What you started and what you have connected come first; under them are the three most people start with (Outlook, Jira with Jira Service Management, SharePoint), and a searchable list of everything else your organization offers, each saying in a sentence what you get from it. Connect takes you straight to the product’s sign-in, asking for everything your organization allows; afterwards its row under Connected is where you narrow that. A product that signs in with a token or a password, or is for admins, has its row opened instead. The separate Add connector dialog is gone. The MCP endpoint, the command-line tool and browser secrets moved to “For developers” at the foot of the page.',
      },
      {
        kind: 'added',
        title: 'Bots the organization owns',
        detail:
          "An admin can now make a bot that belongs to the organization rather than to a person (Bots → New bot for the organization). Any admin can change it, and its Shared with tab says who it is open to: people by name, and groups. Those people can message it and bring it into their chats, and it shows among their bots. It works for whoever asked: through the organization's connector accounts that are open to them, on their token limit, and a change it prepares waits for them. On a schedule it works for nobody: its tokens count for the organization alone and any admin approves its changes. It has no mailbox, calendar or messages of anybody's, cannot be started by an event, and never puts a person's bot to work unless that person's bot asked it first. What it keeps is sealed under the organization's key, so with no admin signed in for a while it pauses until one signs in.",
      },
      {
        kind: 'added',
        title: 'Organization accounts for Jira, Jira Service Management, Confluence and Salesforce',
        detail:
          "An admin can add a service account for a product under Organization → Organization accounts, choose who can use it and whether bots may change things through it or only read, and sign it in once. A person who has not connected the product themselves then works through that account; a person's own connection always comes first, and a bot shared with a colleague uses the account only when the colleague may use it too. Where several accounts are open to you, a bot's builder lets you keep the bot to some of them. A Salesforce account is an account of one org.",
      },
      {
        kind: 'added',
        title: 'Share a bot so someone can ask it, without handing them the keys',
        detail:
          'Sharing a bot now asks what the other person can do. "Ask it" lets them message your bot and bring it into their chats without seeing its instructions, what it knows or your tasks; "Manage it" is the full view you could share before. For someone who can ask, you also choose what happens when they ask for something that changes data: don\'t allow it, ask you first, or allow it. Either way the bot does the work as you. A bot shared with you this way shows among your own bots, and when something it prepared is waiting, your chat says whose approval it is waiting for. The Shared with tab was redrawn: each person is a row with Change and Remove.',
      },
      {
        kind: 'fixed',
        title: 'A reused MCP sign-in code revokes its tokens',
        detail:
          "When an MCP client's authorization code is presented a second time, the tokens issued from it are now revoked however the two requests arrive, including when the second comes after the first has finished. Before, a late or overlapping reuse could leave the first client's tokens working.",
      },
    ],
  },
  {
    date: '2026-12-11',
    entries: [
      {
        kind: 'changed',
        title: "A bot's usage has a tab of its own, and every bot may ask you a question",
        detail:
          "A bot's page has a Usage tab: how many tasks it has done today, this week and so on, with a link to every task, and what they took in tokens and tool calls. These used to sit folded under What it may do. A bot may now always pause to ask you a question; the Can ask me questions box is gone from the editor, and bots that had it off can ask too.",
      },
      {
        kind: 'changed',
        title: "Renkei's own tools are no longer listed as a bot's connectors",
        detail:
          'Every bot can now leave you a card on Home, read what Renkei remembers about you and work with files, without anything to switch on; these no longer appear under What it may do. Browsing the web is the one capability you decide, with a switch under Can also. The tools that edit bots, read the activity log, run bulk document jobs and show deployments are no longer offered to a bot; one that still holds them lists them as going with its next save.',
      },
      {
        kind: 'changed',
        title:
          "Tasks have names, a bot can wait for a teammate's answer, and what a bot may do is the connectors you add to it",
        detail:
          "A task now has a name you can read: what you asked in the chat, the email's subject or the meeting's topic where there is one, and otherwise a few words the bot writes when it finishes. A bot handing part of a task to a teammate now says who the answer is for: you, or itself, in which case it waits for the answer and carries on with it. What it may do lists what the bot has access to and nothing else, each connector as a card, two to a row on a wide screen and one on a phone. Add a connector gives it another, with the ones its job calls for suggested first. A connector is added so the bot can modify things on its own; press its card to choose Read only, Ask to modify or Automatically modify for all of it, to set a single kind of thing or tool apart, or to remove it.",
      },
      {
        kind: 'added',
        title: 'Bots work like teammates: message one, add it to a chat, and let it hand work on',
        detail:
          'The Bots page is now your team: each bot has a face, a line on what it is doing, and a Message button that opens a chat with it. What a bot does is called a task, and a task is Up next, Working, Waiting or Done; what used to be a trigger is a watch, and something a watch brought in that needed nothing no longer fills the list. Any chat can have bots in it: add one from the top of the chat or with @, and it answers under its own name. If nobody is named, the chat can look through your bots, suggest the one that fits and ask before bringing it in. A bot can hand part of a task to another bot in the chat, or to one you listed under Works with. A new bot starts from a short form (a name and its job), with the full builder a press away, and What it may do sets its permissions by connector, then by group, then tool by tool.',
      },
      {
        kind: 'changed',
        title: 'Agents are now called bots, and a bot can be on with no trigger',
        detail:
          'Everywhere the app said agent it now says bot: the menu, pages, buttons and notices. Nothing else about them has changed, and their addresses are the same. A bot no longer needs a trigger before you can turn it on: one with none starts nothing by itself and works when you ask it in a chat with @. Add a trigger when you want it to start on a schedule or when something happens.',
      },
      {
        kind: 'fixed',
        title: 'Jira, Confluence, Service Management and Bitbucket tools are all offered again',
        detail:
          "After Atlassian changed how its sign-in tokens list permissions, chats and bots saw only a handful of tools for each Atlassian connector, such as 4 for Jira, even with every permission approved. Each connector's full set is back after its next sign-in refresh, within the hour, with nothing to reconnect.",
      },
    ],
  },
  {
    date: '2026-12-10',
    entries: [
      {
        kind: 'changed',
        title: 'A shorter menu, with Knowledge, Artifacts and Files together as Library',
        detail:
          'The menu is now one short list: Home, New chat, Agents, Library, Projects and Code, over your recent chats. The Renkei mark in the top bar leads home on a phone too. Library is Knowledge, Artifacts and Files in one place, a press apart. Prompt libraries, Memory and Fabric moved behind your avatar, and an operator sees Changes in the menu only while something waits for approval.',
      },
      {
        kind: 'fixed',
        title: 'Claude Fable 5.2 chats keep working after Claude looks up a tool',
        detail:
          'On Claude Fable and Mythos 5.2, the first reply after Claude searched for one of your connected tools failed with “The model rejected the request.” Chats now keep the same tool list from start to finish, so it goes through. An operator can set Tool search to On, Off or Automatic on a Claude model; a Foundry deployment with its own name needs it On.',
      },
      {
        kind: 'changed',
        title:
          'A file Claude uploads to SharePoint or OneDrive can be sent again while its link lasts',
        detail:
          'When SharePoint or OneDrive turns a file away for a moment — it is open elsewhere, Microsoft is busy or unreachable — the upload link Claude was given stays open until it expires, about 15 minutes, so the same file can simply be sent again instead of starting over. A saved file or a refusal that would not change, such as a missing folder, still closes it.',
      },
      {
        kind: 'fixed',
        title: 'Replacing a shared SharePoint or OneDrive file works',
        detail:
          'Asked to write back to a file it was given a link to, Claude now saves the new copy over that file as a new version, keeping its link, sharing and history, instead of failing with “Not found”. When the file is open in a desktop Office app or checked out, the message says so and that nothing was saved.',
      },
      {
        kind: 'added',
        title: 'Try a web search from the connector page',
        detail:
          'Under Web search in Connector setup, an operator can run a search with the saved settings and see the answer, its sources and how long it took, or why it failed and which address it tried. It works before the connector is switched on.',
      },
      {
        kind: 'fixed',
        title: 'A message sent twice over a bad connection appears once',
        detail:
          'When the server cannot be reached, the web page and the command line tool retry a send without repeating it, and on reconnect they catch up with the chat as the server has it.',
      },
      {
        kind: 'added',
        title: 'Local projects show their folder and files',
        detail:
          "A chat on your own machine shows the project directory and a Files tab that reads and saves files on that machine, with a spinner while a save is written. While the machine is away, messages wait in a queue and go when it is back, the machine's own messages first.",
      },
      {
        kind: 'added',
        title: 'The command line tool keeps itself up to date',
        detail:
          'renkei now knows its version, tells you when a newer one is out, and /update installs it. Typing / shows the commands you can run, the up arrow walks back through what you sent, and Page Up and Page Down scroll on macOS.',
      },
      {
        kind: 'added',
        title: 'A chat can read your briefing, and says when it was given one',
        detail:
          'In a regular chat the assistant can now read your Home briefing when you ask what is on your plate or what your day holds. A message sent from Home shows a small line over it, Your Home briefing was included, which opens to what the assistant was given beside your words.',
      },
      {
        kind: 'changed',
        title: 'Project pages show one tab at a time',
        detail:
          'A project, in chat or in code, now opens on its chats, with Repository, Knowledge and Settings each on a tab of its own. Instructions, files and memory are under Knowledge; the description, team, model and tools are under Settings.',
      },
      {
        kind: 'changed',
        title: 'A fresh briefing can be asked for once an hour',
        detail:
          "Home's button for updating your briefing now has a refresh arrow, and is not shown for an hour after a briefing is written. The briefings due at your set times are written as before.",
      },
      {
        kind: 'changed',
        title: "Home's suggestions stay out of the way on a phone",
        detail:
          "On a phone the things to ask over Home's chat box now show once you tap into the box, leaving the screen to your briefing until then. In Preferences › Briefing the two times in each pair sit apart in their own columns.",
      },
    ],
  },
  {
    date: '2026-12-09',
    entries: [
      {
        kind: 'added',
        title: 'Briefings in the admin console',
        detail:
          "Under Admin › Briefings an operator decides whether people get a Home briefing, which connectors one may read, and what each is read for, in the organization's own words where the built-in ones do not fit.",
      },
      {
        kind: 'changed',
        title: 'What needs your OK is in Notifications',
        detail:
          'The cards waiting on your decision moved from Home to the top of Notifications, under Needs you, with their archive. The bell counts them beside what is unread, and Home says when some are waiting.',
      },
      {
        kind: 'added',
        title: 'Home opens with your briefing',
        detail:
          'Twice a day, what is new for you is read from what you have connected and put together on Home: the one thing to do first, what is waiting on you, what you are waiting on, your day as blocks over your working hours, and what is good to know, with a chat box under it that starts a chat about any of it. It is on by default; Preferences › Briefing sets its times, your working day and what it reads, or turns it off, which leaves Home as the chat box.',
      },
      {
        kind: 'added',
        title: 'Re-run a Bitbucket pipeline or a GitHub Actions run from chat',
        detail:
          "Agents and chats can now repeat an earlier run: a Bitbucket pipeline on the same commit (or the branch's newest), or a GitHub Actions run, either whole or only its failed jobs.",
      },
    ],
  },
  {
    date: '2026-12-08',
    entries: [
      {
        kind: 'added',
        title: 'The renkei command takes the whole screen',
        detail:
          "In a terminal, renkei now opens full screen with the chat's thread, a loading line while a reply runs, and the page's controls as commands: /model, /thinking, /retry, /attach, /paste, /queue and more (/help lists them). A message sent from the page now shows in the terminal too, and messages queued behind a reply are listed.",
      },
      {
        kind: 'added',
        title: 'Renkei in a folder on your own machine',
        detail:
          'The new renkei command works on a project where it lives: Renkei reads, edits and runs it on your computer, with your connectors and permissions from here. Download it for your system from the Renkei CLI card on Connectors, then run renkei login and accept the machine in your browser.',
      },
      {
        kind: 'added',
        title: 'A Bitbucket service account for each workspace',
        detail:
          'Targets takes a service account per Bitbucket workspace, each with its own pull request webhook and signing secret.',
      },
      {
        kind: 'added',
        title: 'Connectors are set up by tool',
        detail:
          'An administrator ticks the tools people may be offered, and the page lists the scopes to add at the provider. A tool left off is offered to nobody; Salesforce keeps the choice per org.',
      },
      {
        kind: 'changed',
        title: 'Knowledge search lists documents',
        detail: 'A search answers with a list of documents; choosing one opens it in a dialog.',
      },
      {
        kind: 'changed',
        title: 'Indexing lives under Knowledge, in a Sources tab',
        detail:
          'What is indexed for search moved from Connectors to Knowledge. Search finds only the sources you added, and Remove takes one out.',
      },
      {
        kind: 'added',
        title: 'A chat or an agent can be kept to some servers or orgs',
        detail:
          'Where a connector has several servers or orgs, a chat or an agent can be kept to the ones it needs. A chat can narrow what its agent is kept to, never widen it.',
      },
      {
        kind: 'changed',
        title: 'Connectors is one list of rows',
        detail:
          'Each connector is a row that opens for its details. Each Atlassian and Hyland product, each Mirth and ADManager Plus server and each Salesforce org has a row of its own.',
      },
    ],
  },
  {
    date: '2026-12-07',
    entries: [
      {
        kind: 'changed',
        title: 'Events lists every Bitbucket pull request delivery',
        detail:
          'A pull request being opened, updated, merged, declined or commented on now shows in Events. A delivery reads Processed when a watching chat heard something new from it, and Skipped otherwise.',
      },
      {
        kind: 'added',
        title: 'A watched pull request tells its chat about merges, declines and comments',
        detail:
          'On Bitbucket, a chat watching a pull request is now woken when it is merged or declined and when someone comments on it, and decides whether to stop watching or what is left to do. The watch a chat starts on a pull request it opens hears approvals and change requests too.',
      },
      {
        kind: 'fixed',
        title: 'A chat watching a pull request takes your next message',
        detail:
          'When a watched pull request woke its chat, a message sent just then was refused with “A reply is already in progress.” The chat now shows the woken reply as it arrives, and a message sent meanwhile waits and goes out when that reply ends.',
      },
    ],
  },
  {
    date: '2026-12-06',
    entries: [
      {
        kind: 'changed',
        title: "The Bitbucket webhook's registration opens in a dialog",
        detail:
          "On Targets, the pull request webhook is now one line with its status. Its dialog shows where it delivers, each event it asks Bitbucket for and what Bitbucket's webhook currently sends, with the button to register or update it.",
      },
      {
        kind: 'fixed',
        title: 'Deployment notices are delivered again',
        detail:
          'A failed or finished deployment, a transferred artifact and a finished Fabric definition were not reaching your notifications, and a failed deployment woke no agent. They do now.',
      },
      {
        kind: 'changed',
        title: 'Stopping a pull request watch tells the chat',
        detail:
          'When you press Stop watching above the message box, the chat is told and answers that it is no longer watching the pull request. If it is busy, it is told once it finishes.',
      },
    ],
  },
  {
    date: '2026-12-05',
    entries: [
      {
        kind: 'added',
        title: "Register Bitbucket's webhook for a whole workspace, from Targets",
        detail:
          "Pull request watches on Bitbucket no longer need a webhook added by hand to every repository. Under Code projects › Targets, the Bitbucket service account registers one webhook for its workspace with a single press; it covers every repository in the workspace, including ones added later. The account needs credentials of its own (an OAuth consumer, a workspace access token or a bot account's API token) with the Webhooks permission and an owner's standing on the workspace, so nobody's personal Bitbucket connection carries that permission. This is now the only way: a webhook added by hand in a repository's settings is no longer accepted, and the webhook secret is no longer typed on the Bitbucket connector.",
      },
      {
        kind: 'fixed',
        title: 'A watched pull request hears how its pipeline ended, every time',
        detail:
          'On Bitbucket, a chat watching a pull request could miss the result when the pipeline was still running the first time Renkei looked, or when a build tool reported only its final status. And on both Bitbucket and GitHub, running the pipeline again on the same commit never reached the chat. Each of these now wakes the chat with the outcome.',
      },
      {
        kind: 'added',
        title: "Resize the code pane's file tree, and reach every open file",
        detail:
          'Drag the handle beside the file tree to make it wider or narrower (or use the arrow keys on it); the editor always keeps room to work in, and when the code pane would be narrower than its tree and editor need, the page shows Chat and Code as tabs instead. When open files no longer fit in the tab row, a button lists them all and opens the one you pick.',
      },
    ],
  },
  {
    date: '2026-12-04',
    entries: [
      {
        kind: 'added',
        title: 'See and stop what a chat is watching',
        detail:
          'The indicator above the message box now shows the pull requests a chat is watching, with what was last heard and when the watch ends, and a Stop watching button. A watch ends on its own after a week with no news, or as soon as the pull request is merged or closed, so nothing is watched for ever.',
      },
      {
        kind: 'added',
        title: 'Code chats watch the pull requests they open',
        detail:
          'A chat in a code project now watches the pipeline of a pull request it opens and tells you how it ended, without being asked. It only reports: it fixes a failing pipeline on its own only if you switch that on under Preferences › Code projects, where watching can also be switched off, and it never merges unless you ask. A project with no pipeline is not watched, and you can tell a chat to skip it for one project.',
      },
      {
        kind: 'added',
        title: 'Manage Outlook categories',
        detail:
          'Renkei can list, create, recolour and delete the categories in your mailbox, as well as tag emails with them. An administrator has to switch on Manage mail categories for the Outlook connector first, and you then reconnect Outlook.',
      },
      {
        kind: 'added',
        title: 'Outlook follow-up dates',
        detail:
          'Flagging an email can now set when the follow-up starts and is due, and a reminder, for one message or a whole batch. Reading a message shows its due date beside the flag.',
      },
      {
        kind: 'changed',
        title: 'Code themes are VS Code themes',
        detail:
          "Code is now coloured the way VS Code colours it, with the same grammars in replies, in the code editor and on a phone. Under Preferences › Code projects, pick from dozens of predefined themes such as GitHub, Dracula, Nord and Solarized, or import a VS Code colour theme file of your own; a theme's background is used too. The colour editor is gone, and themes made with it are no longer used, so pick a theme again. Rules by file extension stay.",
      },
      {
        kind: 'added',
        title: 'A code theme by file extension',
        detail:
          "Give files of some extensions a theme of their own, such as .sql in one theme and .py in another, under Preferences › Code projects. It applies in the code editor and to a reply's code blocks of that language. An admin can set rules for everyone under Settings › General, and your own rule for an extension wins.",
      },
    ],
  },
  {
    date: '2026-12-03',
    entries: [
      {
        kind: 'changed',
        title: 'Default tools are a table you can search',
        detail:
          'Under Preferences, the default tools for new chats and for new code projects list each connector with what it does and how many tools it brings. Search narrows the list, and the box in the heading turns every connector shown on or off.',
      },
      {
        kind: 'added',
        title: 'Code themes',
        detail:
          "Choose the colours code is drawn in, in replies and in the code editor: one theme for light pages and one for dark, from your organization's themes or ones you make yourself, under Preferences › Code projects. An admin edits the organization's themes and its defaults under Settings › General.",
      },
      {
        kind: 'added',
        title: "Files in a code chat's replies open in the editor",
        detail:
          'In a code project, a file the reply names is a link: press it and the code pane opens that file at the line and column it points to.',
      },
      {
        kind: 'added',
        title: 'Upload files far larger than 100MB',
        detail:
          'An admin can raise Largest upload under Settings up to 4TB. A large file goes up in parts, survives a dropped connection, and downloads with pause and resume. It is kept under Artifacts until you delete it, and reaches a code project, a network share or a OneDrive or SharePoint folder as a background transfer you can pause, resume or cancel. Files up to the direct attachment limit work as before.',
      },
      {
        kind: 'added',
        title: 'Copy a large shared file',
        detail:
          'Make a copy of a file over the direct attachment limit now runs in the background: follow it in the transfers list on the Artifacts page, where it can be paused, resumed or cancelled.',
      },
      {
        kind: 'added',
        title: 'Storage per person',
        detail:
          "An admin sets how much one person's files may add up to under Settings (100GB by default, 0 for no limit). An upload or a copy that does not fit is refused before anything is sent, the Artifacts page shows how much you use, and deleting files makes room at once.",
      },
      {
        kind: 'added',
        title: 'MCP servers on an organization credential, with a check that lists their tools',
        detail:
          'An admin can reach a server with a token, an API key, a sign-in or an OAuth client ID and secret that the organization holds, and give it a picture. Check tries that credential and says how many tools the server lists; a server that lists none is called out.',
      },
      {
        kind: 'changed',
        title: 'Each MCP server is a connector of its own',
        detail:
          "A server your organization lists is found under its own name and icon in Add connector, has its own card, and is switched on per chat in Tools like Jira or Confluence. An open server, or one on the organization's account, is yours once you add it.",
      },
      {
        kind: 'changed',
        title: 'Salesforce starter blocks install CLI 2.161',
        detail:
          'The two Salesforce pipeline blocks are published again as v2 with the newer CLI, where an organization has not changed its copy. A pipeline built from v1 keeps v1 until it is updated.',
      },
      {
        kind: 'changed',
        title: 'Code sandboxes come with pnpm 12 and a newer Salesforce CLI',
        detail:
          "A code workspace's pnpm is now 12 (a project that names another pnpm in packageManager still gets that one), and the Salesforce CLI is 2.161.",
      },
      {
        kind: 'fixed',
        title: 'Pressing a notification opens its chat',
        detail:
          'On the Notifications page, pressing a chat’s row could do nothing when the chat was slow to load, as a project’s chat can be, while “Open chat” in the row’s menu worked. The row no longer refreshes the page behind the chat it is opening, which could call the opening off.',
      },
      {
        kind: 'fixed',
        title: 'Sub-agent and commit steps no longer widen a narrow chat',
        detail:
          'On a phone, or with the code pane open beside the chat, a sub-agent’s line naming its model or a commit’s line naming a long branch pushed the thread wider than its column, which then scrolled sideways. The line now shortens to fit.',
      },
      {
        kind: 'fixed',
        title: 'A finished task wait is one line in the chat',
        detail:
          'When a chat woke because its tasks finished, the note in the thread carried every task’s full result as plain text. It now shows why the chat woke, and the tasks and their results open from that line. The same goes for a sleep ending and a pull request’s update.',
      },
    ],
  },
  {
    date: '2026-12-02',
    entries: [
      {
        kind: 'added',
        title: 'The way back to the latest message says when there is a new one',
        detail:
          'When you have scrolled up in a chat and the assistant writes a message, the button that takes you back down shows a chat bubble beside its arrow and goes to the top of that new message, so you read it from the start. With nothing new it is the arrow alone and goes to the end, as before.',
      },
      {
        kind: 'fixed',
        title: 'The background indicator no longer covers the end of a chat',
        detail:
          'While sub-agents work or the chat sleeps, the thread now ends with room for the indicator above the message box, so the last lines scroll clear of it. When you have scrolled up, the way back to the latest message is the indicator’s first button instead of a separate one hidden behind it.',
      },
      {
        kind: 'fixed',
        title: 'Code chats wait for a sandbox that is still starting',
        detail:
          'After an upgrade a code project’s sandbox can take a few minutes to come up. A chat that asked for work in that time lost its code tools with “The tool could not be reached”, and the project could forget its checkout and clone the repository again. The chat now says the sandbox is starting, sleeps a few minutes and carries on by itself, and the project keeps its checkout and the chats’ worktrees.',
      },
      {
        kind: 'changed',
        title: 'Tool steps in a reply say what they acted on',
        detail:
          'A step in a reply now names the file it read or changed, the command it ran, or what it searched for, such as “Read lib/config.ts” or “Ran pnpm test”, instead of only the tool’s name. Steps from connectors show what they were about after the name. Opening a step still shows its full input and result.',
      },
      {
        kind: 'added',
        title: 'See what is running behind a chat',
        detail:
          'While sub-agents work in the background or the assistant is asleep, a small indicator sits just above the message box in any chat, showing how many sub-agents are running and how long until the assistant wakes. Press it to see what each one is doing, stop a sub-agent, or wake the assistant now. The line shown while the assistant thinks also varies its wording from one reply to the next.',
      },
    ],
  },
  {
    date: '2026-12-01',
    entries: [
      {
        kind: 'changed',
        title: 'Sandboxes take up an upgrade once they are idle',
        detail:
          'A sandbox kept the release and the settings it was made with until it had been idle for a day, so after an upgrade some ran on with old ones. Where sandbox archives are kept, a sandbox made by an earlier release is now archived and removed once it has gone unused for the suspend time, and the next call makes a fresh one with its files unpacked. Services running beside a checkout do not survive this, as with any eviction.',
      },
      {
        kind: 'changed',
        title: 'Background upkeep leaves people who are away alone',
        detail:
          'The checks that keep a person’s Microsoft 365 subscriptions and WebEx webhook alive now skip anyone who has not used Renkei for a week, instead of failing for them on every pass and filling the log. Nothing of theirs is removed, and the checks pick them up again the first time they are back.',
      },
      {
        kind: 'fixed',
        title: 'Service Management requests take a person by email',
        detail:
          'Naming an assignee or a participant by email on a Jira Service Management request failed, because the connection lacked part of what Atlassian requires to look a person up. Reconnect Jira Service Management once to pick up the fix; until then the request is still filed and the reply says which permission is missing. An operator first adds the four new Jira API scopes to the Service Management app in the Atlassian developer console.',
      },
      {
        kind: 'added',
        title: 'The assistant can sleep instead of holding a reply open',
        detail:
          'When an assistant has to wait for something outside the chat, such as a build or a deployment, it can now end its reply and wake itself after a set number of minutes to look again. You can keep writing in the chat while it sleeps, and the Tasks dialog says when it will pick up again.',
      },
      {
        kind: 'added',
        title: 'A code chat can put the pipeline on its own branch',
        detail:
          'After saving a pipeline to the builder, a code chat can write its file into the branch it is already working on, so the pipeline travels with the chat’s other changes in one pull request instead of a separate branch each time. Nothing is committed or pushed until you say so; the Pipeline tab’s own pull request still works as before.',
      },
      {
        kind: 'fixed',
        title: 'A Bitbucket pipeline with two deploy steps for one environment runs',
        detail:
          'Bitbucket refused a pipeline whose branch had more than one deploy step, because the environment was named twice. The builder now writes such a branch as one stage that names the environment once, and every step in it gets the environment’s variables. Open the pipeline’s pull request again to pick it up.',
      },
      {
        kind: 'changed',
        title: 'Mirth channels and other definitions are edited as files',
        detail:
          'When an assistant changes a Mirth channel, alert, user or other definition, it now works on the whole document as a file in its scratch space instead of retyping it, so large channels are saved complete. This needs the sandbox to be available where Mirth is used.',
      },
      {
        kind: 'fixed',
        title: 'The message box fits beside the code pane',
        detail:
          'In a code project on a wide screen, the model picker no longer slides under Send when the chat column is narrow.',
      },
      {
        kind: 'changed',
        title: "Where a project's uploads go is one switch",
        detail:
          'In a project chat, the paperclip (or the + menu on a narrow screen) holds a Keep uploads in artifacts switch. A file picked there no longer asks where it goes; only the first dropped or pasted file does, and the answer is always remembered.',
      },
    ],
  },
  {
    date: '2026-11-30',
    entries: [
      {
        kind: 'added',
        title: 'Charts from your files, pasted tables and Mirth',
        detail:
          'Ask for a chart of an attached CSV, TSV or Excel sheet, or of a table you paste into a message, and the assistant draws it straight from the data, grouping and totalling a large file first rather than reading it row by row. Mirth channel statistics can be shown the same way: received, sent, queued and errored messages per channel, busiest first.',
      },
      {
        kind: 'added',
        title: 'Power BI visuals in chat',
        detail:
          'With the Power BI data permission on, the assistant can run a query against a semantic model and show the result as a live chart or table in the thread, with a note of which model it came from and when it was read. It is a snapshot of the query, not a live report.',
      },
      {
        kind: 'added',
        title: 'Charts and tables in chat',
        detail:
          'The assistant can show any data it has as a live chart or table in the thread — figures from a spreadsheet or CSV you attached, a result it worked out, rows from a connected service. Bars, lines, areas, a donut, headline numbers or a table: hover a value, hide a series, switch to a sortable table, and press a value to put a follow-up question in your message box. Previews can also be small tools you use where they sit.',
      },
      {
        kind: 'changed',
        title: 'Menus work from the keyboard, and dialogs behave alike',
        detail:
          "In the account menu, a chat's menu, the files menu and the others, the arrow keys now move through the items, and Escape closes the menu and puts you back on the button that opened it. Dialogs across the app now open, close and dismiss the same way.",
      },
    ],
  },
  {
    date: '2026-11-29',
    entries: [
      {
        kind: 'added',
        title: "Previews can use Renkei's own components, and follow dark mode",
        detail:
          'A preview the chat draws can now be built from the same buttons, cards, badges and form fields the app itself uses, so what it shows looks like Renkei. Those previews, and any that say how they look in the dark, are drawn in your theme; a preview designed for a white page stays on one.',
      },
      {
        kind: 'added',
        title: 'Power BI connector: reports, filters, dashboards, apps and the data behind them',
        detail:
          'Connect Power BI on its own card and ask about it from a chat or an agent: the reports and dashboards in a workspace or an installed app, what is on each report page, and the filters applied to a report, its pages and its visuals. Where an organization admin allows it, Renkei can also describe a semantic model and query its data with DAX, as you. Nothing in Power BI is changed.',
      },
      {
        kind: 'changed',
        title: "A tidier message box, with one chip for the chat's settings",
        detail:
          'The message box starts at one line and grows to five. The context ring now sits inside the model picker, whose menu shows the counts and a Compact button; on a phone the picker also holds Auto mode and Temporary, and attaching, prompts and voice share one + menu. Stop stays beside Send while you type over a reply, and queued messages show across the top of the box.',
      },
    ],
  },
  {
    date: '2026-11-28',
    entries: [
      {
        kind: 'fixed',
        title: 'Card buttons for people with only a code host connected',
        detail:
          'Confirming a card — saving secrets, merging, sending — no longer fails with "tool not found" for someone whose only connection is Bitbucket or GitHub.',
      },
      {
        kind: 'added',
        title: 'Pipelines from building blocks, and secrets on a card',
        detail:
          "Code chats can read the organization's building blocks and save a branch's pipeline to the builder for you to review and open as a pull request; operators can have one drafted into the catalogue. When a pipeline needs a token or key, the chat shows a card where you type it: the value goes straight to GitHub or Bitbucket as a secret, and the chat only learns which names were set. Chats can also clean up their own branches, on the remote too, once the work is merged.",
      },
      {
        kind: 'changed',
        title: 'Code chats watch pull requests for you',
        detail:
          "Tell a code chat what to do when a pull request's pipeline finishes or it is reviewed — merge it when it passes, fix it when it fails, answer the review — and it subscribes and is woken with each outcome, instead of you ticking boxes on the Pulls page (they are gone). A chat only merges a pull request that is open, clean, not blocked by a review and green on every check, and stops being woken after three failed pipelines in a row. GitHub reviews need the GitHub App subscribed to pull request review events; Bitbucket repositories need approval and changes-requested events on their webhook.",
      },
      {
        kind: 'added',
        title: 'Building blocks: optional variables and Docker',
        detail:
          'A building block can mark a variable optional, so the pipeline builder no longer asks for it to be set, and a block that runs in a container image can ask for Docker to build or run containers.',
      },
      {
        kind: 'added',
        title: 'Custom steps in a pipeline',
        detail:
          "A row's Add block now offers a custom step: say where it runs and what it runs, for this project only. Opening any step also shows what its block does and the commands it will run.",
      },
    ],
  },
  {
    date: '2026-11-27',
    entries: [
      {
        kind: 'fixed',
        title: 'Code projects come back after their sandbox restarts',
        detail:
          "After a code project's sandbox was restarted without its files, chats in the project could not use the repository until someone cloned it again from the project page, and repeated attempts ended in At most 3 workspaces at once. The repository is now cloned again on its own, and clones left behind no longer count against that limit.",
      },
      {
        kind: 'fixed',
        title: 'Pulling from Salesforce into a project that has a .forceignore',
        detail:
          "Pulling an org's metadata into a code project failed with No results to format whenever the repository had a .forceignore file, and failed when the project's source folder did not exist yet. Both work now, and the count of what was pulled names a Lightning web component once, not once per file.",
      },
      {
        kind: 'fixed',
        title: 'Pulling from Salesforce works in a sandbox made before the fix',
        detail:
          "A code project whose sandbox was made before yesterday's fix still could not pull from Salesforce. The pull no longer depends on the sandbox being a new one.",
      },
      {
        kind: 'fixed',
        title: 'Pulling from Salesforce into a code project',
        detail:
          "Pulling an org's metadata into a code project's checkout failed after Salesforce had answered, because the Salesforce command-line tool could not start in the sandbox. It starts now, and so do other tools that look up the account they run under.",
      },
      {
        kind: 'fixed',
        title: 'The keyboard no longer covers the pipeline assistant or the agent list on iPhone',
        detail:
          "On an iPhone, the on-screen keyboard hid the pipeline assistant's message box, and choosing an agent to message in chat could open the list under the keys. The assistant's window now shrinks to the room above the keyboard, and the agent list (and a code project's file list) opens above the message box, cut to fit and scrolling.",
      },
      {
        kind: 'added',
        title: "Salesforce through a code project's pipeline",
        detail:
          "A code project that is a Salesforce DX project can check and deploy its source to an org from its pipeline: two new building blocks, Salesforce: check a deploy and Salesforce: deploy to an org, sign in as your integration user from the pipeline's own variables. In such a project's chat, someone with a Salesforce Admin connection can pull an org's metadata into the repository as source and have the pipeline set up for each environment.",
      },
    ],
  },
  {
    date: '2026-11-26',
    entries: [
      {
        kind: 'changed',
        title: 'Organization settings, in groups',
        detail:
          "Settings is now six groups, each a page of its own that saves on its own: General, Safety, Agents, Data & search, Access & limits, and Sandbox & code. They are listed on the Settings page and, on a wide screen, under Settings in the console's sidebar. On a phone the Organization page lists its areas as grouped rows, the way Preferences lists its sections.",
      },
    ],
  },
  {
    date: '2026-11-25',
    entries: [
      {
        kind: 'changed',
        title: 'The Organization console, behind a sidebar',
        detail:
          "Every page of the Organization console now lists the console's areas in a sidebar beside it, the current one marked, with Settings listing its parts underneath; on a phone the Organization page is the list and each area links back to it. Project templates and Code services sit in a Code projects group with Building blocks and Targets.",
      },
      {
        kind: 'added',
        title: 'Instructions for another tool to report deploys and health',
        detail:
          "Each code project's Environments page has an Instructions for another tool panel: a copyable Markdown page that explains how its deploys report to Renkei and how its application checks in, with no secrets in it.",
      },
      {
        kind: 'added',
        title: 'A preferred model for code projects',
        detail:
          "Preferences › Code projects has a Code project model: the model your new chats in a code project start on. A project's own model still comes first; with none picked here they start on your preferred chat model, else the organization default.",
      },
      {
        kind: 'changed',
        title: 'Preferences, in sections',
        detail:
          'Preferences is grouped into sections with a sidebar on a wide screen and a section list on a phone.',
      },
      {
        kind: 'changed',
        title: 'You decide which tools ask first',
        detail:
          "Your organization can lock tools so they always ask, and everything else is yours to set per kind of chat: always allow, always block, or decide in a chat's permission card or its Tools dialog, where a project can allow tools for all its chats. Agents now list which actions run without asking.",
      },
    ],
  },
  {
    date: '2026-11-24',
    entries: [
      {
        kind: 'added',
        title: 'Deployment and application-health notifications, tools and agent triggers',
        detail:
          "When a pipeline reports a deployment, or a deployed application's health check-ins change (or stop arriving), Renkei now tells the code project's owner and everyone it is shared with. Preferences has a new Deployments card: failed deployments and applications that failed, stopped or report a problem are on by default; successful deployments, an overdue check-in and recoveries are off until you switch them on. Agents can be triggered by these changes, and a trigger ticks exactly which ones wake it — failed deployments only, say, or an application that failed, stopped or reports an error — as well as the environment and project, and chats and agents can read environments, deployments and health with the new deployments_status and deployments_history tools. All of it is for people with a Bitbucket or GitHub connection.",
      },
      {
        kind: 'added',
        title: 'Health check-ins from a deployed application',
        detail:
          "An application can now tell Renkei how it is after it is deployed. On a code project's Environments page, issue a health token for an environment (shown once; it can be saved straight to the host as that environment's secret), and the application POSTs its status — starting, healthy, degraded, error or stopping — with an optional message, version, send time and when to expect the next check-in. The environment then shows it; when a check-in is late it shows as potentially failing, and after three missed in a row as failed. It is optional and the developer's to implement: an environment that never checks in shows nothing. Code chats know the interface and build it in when asked.",
      },
      {
        kind: 'added',
        title: 'Bulk edit pipeline variables as text',
        detail:
          "Each variable set on a project's Environments page has a Bulk edit box: the set as .env text, to add or change many at once. A line adds a variable or replaces its value; secrets are not listed, since their values cannot be shown, and are replaced by writing their line; a commented line, “# NAME=…”, removes that variable. Applying fills the rows to look over and lock; nothing is sent until Save.",
      },
      {
        kind: 'added',
        title: 'Pipelines written outside Renkei open as they are',
        detail:
          'When a branch already has a pipeline that was not built in Renkei — a bitbucket-pipelines.yml or GitHub workflows from another editor — its Pipeline tab now opens on that file instead of on a suggestion that would replace it. You can read it, edit it and commit to the branch, or ask the assistant, which reads the repository and proposes the file edited for you to review and commit. Building it from blocks instead is one explicit choice, and says what it does to the file. “Get the report step” gives a few lines to copy into a hand-written pipeline so its environment shows what it deployed, with no secret involved.',
      },
      {
        kind: 'added',
        title: 'Variables and secrets from a .env file',
        detail:
          "The Variables tab of a project's Environments page edits the repository's and each environment's pipeline variables as rows. Upload or paste a .env file: it is read in your browser, each row can be locked as a secret before anything is sent, and Save sends them straight to Bitbucket or GitHub — never to a model. GitHub secrets can now be set from Renkei (sealed to the repository's key), and the “secret NAME=” text syntax is gone.",
      },
      {
        kind: 'changed',
        title: 'Environments: pipelines, runs and variables by branch',
        detail:
          "A code project's pipelines moved from the Deployments section to its own Environments page (the Pipelines link on a Bitbucket project, Actions on a GitHub one). Name the environments you deploy to, assign each the branches of the repository that deploy it — production takes exactly one — then pick an environment and a branch to see that branch's pipeline, its runs and its variables. A pipeline is now built per branch, and its pull request goes against that branch, because the pipeline file lives there. Pipelines built before this are split into one per environment branch; the Deployments item is gone from the menu, and promoting between environments from Renkei with it.",
      },
    ],
  },
  {
    date: '2026-11-20',
    entries: [
      {
        kind: 'changed',
        title: '“Set it” opens the variable ready for its value',
        detail:
          'A variable the pipeline is missing now has a link for each environment it is missing from. It opens that environment’s variables with the line already written — NAME=, or secret NAME= for a secret — and the cursor after the =, so you just type the value; a variable that is already there is opened with its value selected. On GitHub, a missing secret says where on GitHub to set it.',
      },
    ],
  },
  {
    date: '2026-11-19',
    entries: [
      {
        kind: 'fixed',
        title: 'Agents name the right person in SharePoint person columns',
        detail:
          'SharePoint list items now show the person behind each person column instead of a bare number, and agents look up the right person (yourself included) before setting one, rather than copying a number from another row. Agents also find the tool for editing a list item instead of offering to delete and re-add it.',
      },
      {
        kind: 'added',
        title: 'Agents can work with SharePoint lists',
        detail:
          'Agents can now read SharePoint lists, search and page through their items, and add, change and delete items, naming a list by its title or link. With the new "Manage SharePoint lists" permission they can also create lists and add or remove columns; removing a column or deleting an item asks for approval first.',
      },
      {
        kind: 'fixed',
        title: 'The pipeline assistant no longer stops halfway',
        detail:
          'A large pipeline proposal that ran past the model’s reply limit, or a long read of the repository, used to end the answer at "Next I’ll propose the pipeline change" with nothing proposed. The assistant now keeps working toward what you asked until it answers, sending a cut-off proposal again in a shorter form; after three proposals that do not read it stops and says what was wrong.',
      },
      {
        kind: 'changed',
        title: 'The pipeline assistant counts toward your usage',
        detail:
          'What the pipeline assistant spends on the model now shows in usage, as the spend of the person who asked.',
      },
      {
        kind: 'changed',
        title: 'The pipeline assistant works in the background',
        detail:
          'Asking the pipeline assistant no longer holds the page waiting on one long request: the server works the answer out and the panel shows what it is doing as it goes ("Reading package.json"), and an answer cut short by a restart says so instead of spinning.',
      },
      {
        kind: 'added',
        title: 'Pipelines make the branches they deploy from',
        detail:
          "An environment whose branch the repository does not have yet no longer waits on someone to create it: opening the pipeline's pull request makes the branch from the project's branch, and the page and the pull request say which were made.",
      },
      {
        kind: 'fixed',
        title: 'Pipelines for projects on the default branch',
        detail:
          'A code project that follows its repository\'s default branch now gets a suggested pipeline whose production deploys from that branch, and its pull request opens against it; before, production had no branch, so the pipeline could not be saved and the pipeline assistant answered "The pipeline in the builder does not read." The assistant also now works from a pipeline that does not read yet, and fixes what is wrong with it.',
      },
      {
        kind: 'fixed',
        title: 'Restoring an evicted sandbox no longer fails at random',
        detail:
          "Bringing back a sandbox's files after it was put away for being idle could, now and then, fail on a perfectly good archive; it now always reads the archive to its end.",
      },
      {
        kind: 'added',
        title: 'List a Salesforce org’s Apex classes and triggers',
        detail:
          'Agents connected to Salesforce can now list the org’s Apex classes and triggers by name — version, status, size, who changed each last, and the object and events a trigger fires on — filtered by name or object and paged, then read any of them line by line.',
      },
      {
        kind: 'added',
        title: 'Pipeline assistant: blocks tailored to the source',
        detail:
          "A code project's Pipeline tab under Deployments has an assistant in a floating button you can drag to any corner, opening a window you resize to taste: it reads the repository and proposes the pipeline with blocks written for this project where the organization's don't fit, which you apply, check and save as usual. Operators can have it turn one of those blocks into a general building block, saved as a draft in the catalogue to review and publish for every project.",
      },
      {
        kind: 'added',
        title: 'Microsoft Fabric connector, deployed through CI',
        detail:
          "Connect Microsoft Fabric on its own card to browse your workspaces, lakehouse tables, notebooks and data pipelines from the Fabric page or a chat; a definition Fabric takes a while to prepare fills in live, and you are notified if you have moved on. Changes go through CI: a chat proposes notebooks, pipelines and each environment's workspace as a pull request on a code project, and the new Fabric building blocks deploy them when merged, signing in with the repository's OpenID Connect token.",
      },
    ],
  },
  {
    date: '2026-11-18',
    heading: 'CI and deployments',
    entries: [
      {
        kind: 'added',
        title: 'Read Bitbucket runners as an OAuth consumer',
        detail:
          'The Targets page can read a Bitbucket workspace’s runners with an OAuth consumer’s client credentials instead of an API token: the one people already connect Bitbucket through, with nothing to paste, or a consumer of its own. Bitbucket asks that the consumer be private and have the Runners: Read permission, and the page says which is missing.',
      },
      {
        kind: 'added',
        title: 'Building blocks for pipelines',
        detail:
          'Operators keep the organization’s CI building blocks in Organization settings: a step written once — what it runs on, its inputs, the variables it needs, its commands — and shown as a Bitbucket step and a GitHub Actions job. Draft one with AI, publish it as a numbered version, and start from six starter blocks for Node, Python, Go and on-premises deploys.',
      },
      {
        kind: 'added',
        title: 'Targets from your runners',
        detail:
          'Connect a Bitbucket workspace and a GitHub App, and the Targets page lists their self-hosted runners with their labels and whether they are online. Name a target by its labels, or make one from a runner in one click; a deploy then picks a target instead of guessing labels.',
      },
      {
        kind: 'added',
        title: 'Build a pipeline from blocks',
        detail:
          'Each code project gets a pipeline builder: checks on every pull request, then each environment’s branch and the blocks that build and deploy it, suggested from the repository’s files. It shows the whole file it writes, checks it against your runners, variables and branches as you edit, and opens a pull request with it — Renkei never commits to your branch or deploys.',
      },
      {
        kind: 'added',
        title: 'Deployments: what runs where',
        detail:
          'A new Deployments item shows what each code project’s pipeline deployed to each environment, as the pipeline’s own deploy steps report it — signed by Bitbucket or GitHub, so no token is stored anywhere. See what is behind, open the pull request that promotes dev to production, and merge it from there; the pipeline deploys and reports back.',
      },
      {
        kind: 'changed',
        title: 'Pipelines moved to Deployments',
        detail:
          'A code project’s pipeline, its Bitbucket Pipelines or GitHub Actions runs and its variables are now tabs of its app under Deployments, beside what it deployed where. The project page links there, a code chat’s More menu opens it in a new tab, and old links still land in the right place.',
      },
      {
        kind: 'changed',
        title: 'Pipeline templates are gone',
        detail:
          'The organization’s catalog of starting pipeline files, and its page in Organization settings, are removed: build a project’s pipeline from building blocks on its Pipeline tab instead, or write the file by hand on the Runs & variables tab.',
      },
    ],
  },
  {
    date: '2026-11-17',
    entries: [
      {
        kind: 'added',
        title: 'Ask your agents from a chat',
        detail:
          "Type @ in a chat (or press Ask an agent) to hand one of your agents a task, the way you'd message a colleague who knows the area. It works in the background with its own tools and approvals, and its reply appears on a card in the chat — which the chat can then build on. The chat can also suggest an agent, behind a confirm card. A chat project now has a Team: the agents its chats offer first. Each agent's page has Ask in a chat.",
      },
      {
        kind: 'fixed',
        title: 'Code projects on a branch with a slash show their files',
        detail:
          'A code project on a branch such as feature/x showed "Bitbucket API 404: Commit not found" instead of its files and README before a checkout was ready. It now reads the branch from Bitbucket correctly.',
      },
      {
        kind: 'changed',
        title: 'Test connection runs in the background and can be cancelled',
        detail:
          'On Organization → Sandboxes, Test connection now runs on the server: the page shows each step as it happens, keeps the button off until the test ends, and offers Cancel while it runs. Locking your phone or leaving the page no longer loses the result; opening the page again shows the same test.',
      },
      {
        kind: 'changed',
        title: 'Azure sandboxes always run this release',
        detail:
          'On Organization → Sandboxes, leave Disk image blank and Renkei has your Azure sandbox group build the sandbox image for the release you are running, after the first save and after each upgrade, and makes sandboxes once it is ready. The page shows which release sandboxes run, and a failed build can be prepared again from it. There is nothing to import by hand.',
      },
      {
        kind: 'fixed',
        title: "Orchestrated sandboxes see the organization's sandbox switches",
        detail:
          "A sandbox made by the sandbox orchestrator could not read the organization's settings, so it acted as if every sandbox feature were off: code project services, workspaces, the browser, charts and scripts were refused even with their switches on. It now reads them.",
      },
      {
        kind: 'changed',
        title: 'Test connection starts a real test sandbox',
        detail:
          'On Organization → Sandboxes, Test connection now starts a sandbox from the image and settings on the page, waits for it to come up and answer, then removes it, so a passing test means sandboxes will work. A failing test says how far it got: whether the sandbox was made, called back to the orchestrator address, or answered.',
      },
      {
        kind: 'fixed',
        title: 'Azure sandboxes start from your imported image',
        detail:
          "Sandboxes on Azure Container Apps are now made from the sandbox image imported into your sandbox group, named on Organization → Sandboxes by the id the portal shows; before, Azure refused every one. When Azure refuses a sandbox, the orchestrator's log now says why.",
      },
    ],
  },
  {
    date: '2026-11-14',
    entries: [
      {
        kind: 'added',
        title: 'How long sandbox archives are kept',
        detail:
          'Admin → Settings → Sandbox has a retention setting for the archives of evicted sandboxes: 90 days unless changed.',
      },
      {
        kind: 'added',
        title: 'Sandboxes of their own for each person, agent and project',
        detail:
          "An organization can now run a sandbox orchestrator: instead of one shared sandbox, each person, agent and project gets its own, made on first use, suspended when idle, and archived to the organization's storage after a day unused so the work is there again next time. Operators set it up under Organization → Sandboxes, where the Azure sandbox group or Docker engine, the idle rules and each sandbox's secrets are kept sealed.",
      },
    ],
  },
  {
    date: '2026-11-13',
    entries: [
      {
        kind: 'fixed',
        title: "Switching a code chat's branch works",
        detail:
          "Switch branch always answered that the checkout had uncommitted changes, even on a clean one, and offering to discard them did not help. A clean checkout now switches, and one with real changes is still asked about first. Finished sub-agents' working copies are also cleaned up as intended.",
      },
      {
        kind: 'fixed',
        title: 'Long notebook cells finish instead of losing the sandbox',
        detail:
          'A notebook cell that ran for several minutes could end with "Could not reach the sandbox service" while it was still running, and the next run could land on a different sandbox instance and start over. Long cells now run to their ten-minute limit, a notebook stays on its own sandbox instance while that instance is briefly unavailable, and when a kernel is lost the notice says whether the instance restarted or a different one answered.',
      },
      {
        kind: 'fixed',
        title: 'Notebook cells keep what earlier cells defined',
        detail:
          "Running a notebook's cells one after another could fail with a name not defined, because each run could reach a different sandbox instance with its own kernel. Everything a person or a code project does in the sandbox now goes to one instance, the same one every time, so kernels, previews and the editor's language help stay put. When a kernel really is gone (unused for half an hour, or the sandbox restarted), the notice says why and has one press that runs the cells above and then that cell.",
      },
      {
        kind: 'added',
        title: 'Notebooks open, edit and run in code projects',
        detail:
          "A Jupyter notebook (.ipynb) in a code project's code pane now opens as a notebook — text, code and each cell's tables, charts and errors — instead of raw JSON. Edit cells where they are, add, move and remove them, and run one cell at a time (Shift+Enter) or all of them in a kernel the sandbox keeps for the notebook, so each cell sees what earlier ones defined. Packages installs what the notebook imports. Outputs are unsaved until you save, then commit or discard as usual. A short tour introduces it the first time you open a notebook, and it is on the Tutorials page afterwards.",
      },
    ],
  },
  {
    date: '2026-11-12',
    entries: [
      {
        kind: 'changed',
        title: 'Select artifacts across pages, and bulk actions run on the server',
        detail:
          'On the Artifacts page, files you tick stay ticked as you turn pages, search or filter, and a box at the top of the list ticks the whole page. Delete, Run OCR and Add to project now run on the server: you can leave the page while they work, the page shows how far each has got, and any files that could not be done are listed until you dismiss them.',
      },
      {
        kind: 'added',
        title: 'Drop files anywhere in a chat',
        detail:
          'Files dropped anywhere in a chat — on a reply, a prompt or the header, not only the message box — are attached to your message. It works in plain, project and code project chats and in quick chat, and the chat shows where the files will land while you hold them over it.',
      },
      {
        kind: 'added',
        title: "Salesforce Admin can change a formula field's formula",
        detail:
          'Asked to fix a formula field, the agent now proposes the new formula — and, if needed, how blank fields count, what it returns and its digits — for you to review and apply, instead of sending you to Setup.',
      },
      {
        kind: 'fixed',
        title: 'Salesforce Admin access changes wait out a permission set group update',
        detail:
          "When Salesforce refuses an access change because the permission set's group is still recalculating, the change now waits and tries again for up to about four minutes instead of failing, so granting many fields to a set in a group goes through in one approval.",
      },
      {
        kind: 'fixed',
        title: 'Notification toasts are easier to tap on a phone',
        detail:
          'Dismiss is now a larger target that sits above the card, the rest of the card opens the notification, and dismissing or opening a toast marks it read.',
      },
      {
        kind: 'added',
        title: 'Salesforce Admin has its own tools for permission set groups',
        detail:
          'Renkei can list permission set groups, show which permission sets a group is made of (yours, and the ones that come with a Salesforce licence), what the group grants in total and who has it, and propose adding a set to a group or taking one out.',
      },
      {
        kind: 'fixed',
        title: 'Salesforce Admin tells a permission set group from a permission set',
        detail:
          'Asking to change a permission set group by name is now refused up front, with the permission sets inside it listed so the change can go in one of them, instead of failing after approval. Groups are listed and can be read like sets. A permission set that is merely inside a group is changed like any other set again.',
      },
      {
        kind: 'fixed',
        title: 'Salesforce Admin can change a permission set that is in a permission set group',
        detail:
          'Giving or taking away access in a set that belongs to a group no longer fails when it is applied: the set is deployed whole with only that change, and refused up front if Salesforce does not hand over everything the set grants. Reading a permission set now names the groups it is in.',
      },
      {
        kind: 'fixed',
        title: 'Salesforce Admin can give access to a field nobody can see yet',
        detail:
          'Proposing permission-set or profile access to a newly created field no longer fails with "has no field". The same field can now be placed on a page layout, and its name counts as taken when a new field is proposed.',
      },
      {
        kind: 'fixed',
        title: 'An approved Salesforce change still shows what it changed',
        detail:
          'The review page keeps the proposed components after approval, beside what each step did. Renkei can check where a change request has got to, and it finds a field that was just created even when no permission set gives you access to it yet, saying so instead of reporting the field missing.',
      },
      {
        kind: 'added',
        title: 'Salesforce Admin can change profiles, layouts and permission sets in more ways',
        detail:
          "Proposals can now give or take away access in a profile as well as a permission set, rename or delete a permission set, move fields and change related lists, buttons and actions on a page layout, choose which profiles see a layout, and create or delete one. System permissions, a profile's login hours and IP ranges, and new profiles sit behind a new option on the admin connector that is off until an admin turns it on.",
      },
    ],
  },
  {
    date: '2026-11-11',
    entries: [
      {
        kind: 'fixed',
        title: 'Export downloads and token limits work better on phones',
        detail:
          "Your data's export buttons now open the share sheet in the home-screen app on the first tap, waiting until the file is ready. Token limit fields take a text keyboard so you can type 1M, and a monthly limit below the weekly one is refused.",
      },
      {
        kind: 'changed',
        title: "The chat's model picker scrolls and can be searched",
        detail:
          'The model menu stays inside the screen on a phone with the list scrolling inside it, and a long roster gets a search box that finds a model by name, provider or id.',
      },
      {
        kind: 'changed',
        title: 'Removing a model offers a replacement and tells the people on it',
        detail:
          'Removing a model from the roster shows who is on it and lets an operator pick what replaces it; their preferred chat model, projects, chats and agents move to it, and each person gets a notification that their model changed.',
      },
      {
        kind: 'added',
        title: 'A preferred chat model, and a model per project',
        detail:
          "Preferences has a Chat model section, and a chat or code project can name its own model in About: a new chat starts on its project's model, else your preferred one, else the organization default.",
      },
      {
        kind: 'added',
        title: 'Token limits per person',
        detail:
          'An organization can cap the tokens each person spends in a week and a month, their agents included, with its own limit for a costly model and a reset day, time and time zone of its choosing. Operators can make a person unlimited or grant a boost; My usage shows progress against each limit, and a chat marks a model that has reached its limit before you send.',
      },
      {
        kind: 'added',
        title: 'Salesforce Admin can propose formula fields',
        detail:
          'Ask for a calculated field, such as whole years since an enrollment date, and it is proposed for review like any other new field. Salesforce checks the formula before anyone approves it, and the field is read only wherever it is given to people.',
      },
      {
        kind: 'added',
        title: 'Salesforce Admin can change existing reports, and reports can roll with the date',
        detail:
          "Ask for a change to an existing Salesforce report (columns, filters, date range, groupings, name) or report type (fields added or taken out, renamed) and it is proposed for review like any other change. A report's date range can now be relative, such as the last 12 months or this week, so it moves forward by itself.",
      },
      {
        kind: 'added',
        title: 'GitHub projects get the full Actions page',
        detail:
          "A GitHub code project's Actions page now works like Bitbucket's Pipelines: turn Actions on or off, write and commit workflow files (starting from your organization's templates), and read and edit repository and environment variables, with secrets listed by name and added on GitHub. Reconnect GitHub with Configure Actions enabled to use the switch and variables.",
      },
      {
        kind: 'added',
        title: "A chat can set up a pipeline's variables, and Pipelines opens beside the chat",
        detail:
          "In a code project, a chat can now read the variables your pipelines get and add or change the plain ones while it drafts a pipeline, so the workflow arrives with the values it needs. Secured values stay yours: it sees them only by name, cannot change or remove them, and asks you to add any token or key on the Pipelines page. Open Pipelines (Actions on GitHub) from the chat's More menu to see what it wrote and change anything, in the same screen as the project page.",
      },
      {
        kind: 'added',
        title: 'Search and pages on the Code projects list',
        detail:
          'Your code projects and the ones shared with you are now two tables you can search by name, repository, description or owner and page through, ten at a time. Shared projects show their owner, and projects without a description get one from their README.',
      },
    ],
  },
  {
    date: '2026-11-10',
    entries: [
      {
        kind: 'added',
        title: "The assistant can list your projects, and won't make one twice",
        detail:
          'Ask a chat what projects you have and it lists your chat projects and code projects, including ones shared with you, with a link to each. When it sets up a code project it now checks first: a repository you already have a project on is not given a second one unless you ask for that.',
      },
      {
        kind: 'fixed',
        title: 'The assistant knows what a confirmed card created',
        detail:
          "When you confirm a preview card, the assistant now receives what the action returned, such as a new Zoom meeting's id and join link or a created issue's key, so it can carry on (send the invite, link the issue) without asking you to paste it. The card still shows only its receipt.",
      },
      {
        kind: 'added',
        title: 'Ask a chat about Renkei itself',
        detail:
          "Every chat can now act in Renkei for you: give you a link to any page or setting, tell you how much you have used, read and change your preferences (ask it for dark mode or line numbers and the page switches as it answers), set up a chat project or, with Bitbucket or GitHub connected, a code project, and keep prompts in your prompt libraries. Anything that changes something asks first. Operators can also ask for the organization's usage.",
      },
      {
        kind: 'added',
        title: 'Code sub-agents can work in the background',
        detail:
          'A code chat can now start sub-agents in the background and keep working while they run, instead of sitting in one long step until they report. While it waits for them the chat is free, so you can write to it and get an answer.',
      },
      {
        kind: 'fixed',
        title: 'A sub-agent cut off by a restart no longer looks like it is still working',
        detail:
          'If the service restarts while a background sub-agent is working, its card now shows it as interrupted within a couple of minutes and its task is marked failed with the reason, so the assistant is told and can start the work again.',
      },
      {
        kind: 'added',
        title: 'Stop a single sub-agent',
        detail:
          'A sub-agent that is still working can be stopped on its own: open it from its card in the thread and press Stop sub-agent, or ask the assistant in the chat to stop it. The rest of the reply and any other sub-agents carry on.',
      },
      {
        kind: 'changed',
        title: 'Sub-agents run side by side',
        detail:
          'When a chat hands several independent pieces of work to sub-agents in one reply, they now work at the same time, up to four at once, instead of one after another. In a code project each sub-agent that changes files works in its own copy of the repository on its own branch, so they cannot overwrite each other, and the chat merges each branch when its report is in.',
      },
      {
        kind: 'changed',
        title: 'Code projects commit and push as they work',
        detail:
          'A code chat now commits and pushes its branch as each piece of work stands instead of once at the end, and its sub-agents can commit and push their own work too (never a forced push). A restart of the sandbox or the server in the middle of a run no longer takes unpushed work with it.',
      },
      {
        kind: 'fixed',
        title: 'Activity log cards wrap long lines on a phone',
        detail:
          'On a phone, a log card drew every line uppercase and bold and cut a long message off at the right edge. Only the level badge is uppercase now, and the message wraps.',
      },
      {
        kind: 'fixed',
        title: "A preview card's confirmation no longer repeats under the card",
        detail:
          "Confirming or cancelling a preview card used to add a small line under it repeating what the card already showed, link and all. The card's own receipt is the record now; the model still replies to the decision.",
      },
      {
        kind: 'added',
        title: "Test a Mirth connector's connection",
        detail:
          "Ask an assistant to test a channel's connectors the way the Mirth Administrator's Test Connection, Test Read and Test Write buttons do: a TCP, HTTP or Web Service Sender reaches its endpoint, a File Reader or Writer its directory, a Document Writer its folder, with Mirth's own verdict per connector. Name one connector or test the whole channel; it needs only the Read channels permission and changes nothing.",
      },
      {
        kind: 'changed',
        title: 'Log lines name the person and the agent',
        detail:
          'Every line in Activity and the log search now says who did what, by display name and email, and names an agent with its owner, so a review reads what happened without looking up ids. Ids stay as searchable attributes.',
      },
    ],
  },
  {
    date: '2026-11-09',
    entries: [
      {
        kind: 'changed',
        title: 'Finished queue work is cleaned up',
        detail:
          'The queues behind agents, webhooks, embeddings and batch jobs now drop finished entries after two weeks and dead letters after thirty days, so the admin event monitor and the Agent queue panel stay quick however long Renkei has been running.',
      },
      {
        kind: 'added',
        title: 'Agent oversight shows whose agents are paused',
        detail:
          'A Paused people section at the top of Agent oversight lists everyone with an agent switched on whose agents cannot run while they are away, with why (their key is not delegated, they run only while signed in, they never set up a key), when they were last seen, how many agents they have on and how many runs are parked. A person fixes it by opening the app on a device that holds their key.',
      },
      {
        kind: 'fixed',
        title: 'Your agents keep running after a Renkei restart',
        detail:
          "Every restart of the key service used to forget who had delegated their key to their agents, so the agents of anyone not in the app at the time paused as “Paused: sign in” until their next visit, and nothing said so. With the key service's new instance key configured, a restart keeps every delegation, and your agents carry on while you are away. A run that does pause for your sign-in now sends you a notification that links to it, once, and a paused run is no longer halted automatically after a day: it waits and runs when you next sign in.",
      },
      {
        kind: 'changed',
        title: 'Picking runs on the Agent queue starts with Select',
        detail:
          'The Agent queue shows no checkboxes until you press Select; until then, a press anywhere on a run opens it. After Select, a press anywhere on a run or card picks it instead, Select all is always there to pick every run the tab matches, and Done goes back to browsing. Halting one run is now Select, the run, then Halt 1 selected.',
      },
      {
        kind: 'added',
        title:
          'Dead agent runs are halted automatically, and the Agent queue can halt every run at once',
        detail:
          'Every ten minutes, runs that will never finish on their own are halted: queued or running with no progress for a day, waiting more than an hour past their own deadline, or waiting with no deadline for a day. They show as Halted, and their owners see why. On the Agent queue page, ticking the box over a page now offers to pick every run the tab matches, not just the 50 shown, and Halt all halts them in batches while it counts up.',
      },
      {
        kind: 'fixed',
        title: "Canceling a queued run is instant, and you can see what is holding an agent's runs",
        detail:
          "Canceling a run that has not started now cancels it straight away, instead of waiting behind every job ahead of it in the agent's queue. An agent's runs page has a Queue panel that says which run is at the head of its queue and what state it is in (being worked on, retrying after an error, held by a worker that stopped, or not being picked up at all), with how many runs wait behind it, the last error, and anything the queue gave up on this week. Your Activity now shows when a run fails and will be retried, when a run is canceled, and when one is halted.",
      },
      {
        kind: 'added',
        title: "Operators can see every agent's queue at once, and clear it",
        detail:
          "Agent oversight has an Agent queue page (also linked from the Agents page for operators): every run in the organization that has not finished, oldest first, with its agent, its owner, its status and how long it has been in the queue. Halt one run from its row, or pick several and halt them together to clear a backlog. With the organization's log level set to debug, Activity also notes each run as it is queued.",
      },
    ],
  },
  {
    date: '2026-11-08',
    entries: [
      {
        kind: 'fixed',
        title: 'No sliver of text above a day heading in the chat list',
        detail:
          'On a phone, as the chat list scrolled, a hairline of the row passing under the Today or This week heading could show above it. The heading now covers it.',
      },
      {
        kind: 'fixed',
        title: 'A new chat shows in the menu as soon as you send its first message',
        detail:
          "A chat started with + New used to stay out of the menu's chat list until its first reply had finished, which on a long reply looked like the list never updated. It is now listed the moment the first message is sent, under a title taken from it.",
      },
      {
        kind: 'added',
        title: 'Halt stuck runs, and tables that keep their headings and pager in view',
        detail:
          "A run queued or running for over two hours can now be halted: from its own page, or all of an agent's stuck runs at once from its runs list, where a banner says how long they have been stuck, and a halted run says so on its status. The assistant can halt them too, and points to halting when you ask it to cancel a run that is stuck. A cancel only asks a running agent to stop, so it never reached a stuck run. The runs list has quick filters for Stuck, Halted and Paused (waiting on your sign-in) beside the plain statuses. The runs list and the In flight overview now scroll inside their own frame, with the column headings stuck to the top and the pager stuck to the bottom of the screen; on a phone they show as cards with the pager below. The pager always shows how many runs a tab holds, filtered or not.",
      },
      {
        kind: 'added',
        title: 'See what every agent has in flight, and page through all its runs',
        detail:
          "The Agents page opens with an In flight table: for each agent, how many runs are queued, running or waiting on you, how old the oldest is, and whether anything looks stuck (queued or running for over two hours). Stuck agents come first, and each row opens the runs behind it. On a phone the overview shows as cards. The overview and the agent cards each page ten at a time, holding their height so the page buttons stay put, and an agent's runs are now a table you can page through 50 at a time, with a Queued tab of its own.",
      },
      {
        kind: 'fixed',
        title: 'A stuck run you stopped shows as canceled',
        detail:
          'Stopping a run whose worker had already died used to leave it running until the cleanup sweep closed it as a failure. The sweep now closes it as canceled, the way you asked.',
      },
      {
        kind: 'fixed',
        title: 'Agents no longer stall behind a run that stopped responding',
        detail:
          "A run whose worker crashed or hung could hold up every later run of the same agent for days, leaving them queued without ever starting. It is now set aside as failed once it has used its retries, and the agent's next run goes ahead. A run that is slow but still working keeps going instead of being started a second time beside itself.",
      },
      {
        kind: 'changed',
        title: 'Rename prompt libraries and change their description',
        detail:
          "A library's name and description can now be edited from its page, not only its scope.",
      },
      {
        kind: 'added',
        title: 'Refine and draft prompts with AI',
        detail:
          'In the prompt editor, Refine rewrites a prompt so it is clearer and asks for what changes each time, and Draft with AI writes one from a description. You see the original beside the recommendation and the questions it would ask, steer it and try again, then accept it before saving.',
      },
      {
        kind: 'added',
        title: 'Prompt libraries for code projects',
        detail:
          'A library can be offered in code projects only, so development prompts stay out of ordinary chats. The prompt picker groups prompts by library, folds long libraries, can filter to one, and works from the keyboard.',
      },
      {
        kind: 'added',
        title: 'Prompts that ask for their details',
        detail:
          'Put {{name}} or {{name:type}} in a library prompt and picking it opens a form for the values, with required answers, options and help set in a short block at the end of the prompt. You can also let the assistant ask in the chat instead.',
      },
      {
        kind: 'added',
        title: 'The assistant can ask you a form',
        detail:
          'When it needs several details from you, the assistant now asks in a form in the chat — radio buttons, checkboxes, text, number and date boxes — and carries on with your answers. Once answered, the form folds into one line you can open to see what was asked and said.',
      },
    ],
  },
  {
    date: '2026-11-07',
    entries: [
      {
        kind: 'added',
        title: 'Previews: open what a code chat built, in your browser',
        detail:
          "A code chat can start the project's own server (a dev server, an API, a site) and hand you a link to open it signed in, or a share link anyone can open for a few hours. A preview can expose several named ports, and the chat's menu offers Open preview while one is up.",
      },
      {
        kind: 'added',
        title: 'The rest of git in code chats',
        detail:
          'A chat in a code project can now read the history, fetch, work with branches, stash, rebase and merge (stopping on conflicts and naming the files to fix), reset, clean, and narrow a large repository to the directories it needs. After a rebase it can replace its own remote branch safely; a plain force push is still impossible.',
      },
      {
        kind: 'changed',
        title: 'A code chat is ready to work the moment you open it',
        detail:
          "The repository is checked out and the chat's own working copy prepared as soon as a code chat is created or opened, instead of on its first message. A message sent before that finishes gets a short reply, and the chat continues on its own as soon as the checkout is ready.",
      },
      {
        kind: 'fixed',
        title: 'Renkei answers right after a deploy',
        detail:
          'After an update the app could take several minutes to start answering while every service restarted at once. It now answers as soon as it has started.',
      },
      {
        kind: 'added',
        title: 'Ask Mirth by the question, not the route',
        detail:
          'The agent can now read one alert in full by name, show which channels no enabled alert watches, list the channels feeding a collector, and find the channel listening on a port or sending to a host, URL or directory — whole answers in names instead of a clipped definitions dump.',
      },
    ],
  },
  {
    date: '2026-11-06',
    entries: [
      {
        kind: 'added',
        title: 'Download all your data',
        detail:
          'Preferences → Your data downloads every chat you own, your memory, projects and preferences as a zip, or a short profile of you to give another assistant such as ChatGPT, Claude or Gemini.',
      },
      {
        kind: 'added',
        title: 'Import chats and memories from ChatGPT, Claude or Gemini',
        detail:
          'Bring in a ChatGPT or Claude data export, Gemini activity from Google Takeout, or a pasted list of things about you. You see what was found before anything is added, and imported chats can be continued like any other.',
      },
      {
        kind: 'changed',
        title: 'Each preferences card saves on its own',
        detail:
          'The notification settings no longer share one Save at the bottom of the page: a card shows its own Save once you change something in it, and saving it leaves your unsaved changes in other cards alone.',
      },
      {
        kind: 'fixed',
        title: 'Fewer stalled chat turns and clearer worker errors',
        detail:
          'Chat turns that ran several tools at once no longer hit a database error while reporting progress, and the connector workers now log the real reason a request failed instead of an internal logging error.',
      },
      {
        kind: 'fixed',
        title: 'Old email-indexing jobs cleared out',
        detail:
          'Email jobs left over from before mail stopped being indexed are removed, so they no longer fail over and over in the background or sit in the queue holding copies of messages.',
      },
      {
        kind: 'fixed',
        title: 'Searching the activity log from a chat finds what you ask for',
        detail:
          "Asking the assistant for errors or warnings now returns them instead of nothing, a search it can't run explains why, and a long result says there is more and where the next page starts.",
      },
      {
        kind: 'fixed',
        title: 'Downloading OneDrive and SharePoint files',
        detail:
          'Getting a download link for a OneDrive or SharePoint file no longer fails with "Graph offered no download redirect" when Microsoft hands the link over only as a redirect, as it does for some workbooks, including ones shared from a colleague\'s OneDrive.',
      },
      {
        kind: 'added',
        title: 'Task lists in every chat',
        detail:
          "The assistant can plan multi-step work as tasks with subtasks and dependencies, hand tasks to sub-agents that work in the background, and pause until they finish — picking the conversation back up on its own when they report, fail or time out. Open Tasks from a chat's ⋯ menu to see what is under way, what is waiting and what has finished, or copy the list as Markdown.",
      },
    ],
  },
  {
    date: '2026-11-05',
    entries: [
      {
        kind: 'added',
        title: 'Move a chat into a project from the chat itself',
        detail:
          "Move to project… is now in an open chat's ⋯ menu as well as the sidebar's, so a chat started on its own can join a project, or leave one, without going back to the list.",
      },
      {
        kind: 'added',
        title: "Refine a project's instructions",
        detail:
          "A Refine button beside a project's instructions shows a model's clearer, better organized rewrite next to your draft. Tell it what to change and try again, then Accept to put it in the field; Save keeps it.",
      },
    ],
  },
  {
    date: '2026-11-02',
    entries: [
      {
        kind: 'fixed',
        title: 'Asking for a Zoom note from a given day finds it',
        detail:
          "Agents now look up a Zoom note by the day it was created instead of by the meeting's name, which newer notes, titled by Zoom from what was said, often don't carry. When you ask for your notes they no longer reach for the meeting transcript instead.",
      },
    ],
  },
  {
    date: '2026-11-01',
    entries: [
      {
        kind: 'fixed',
        title: 'Connect with every capability unticked no longer asks for all of them',
        detail:
          "On a connector's card, unticking every capability and pressing Connect used to take you to the vendor asking for everything your organization allows. Connect now stays off until at least one capability is ticked, and says so.",
      },
      {
        kind: 'fixed',
        title: 'A notification delete or Mark all as read the server refused no longer looks done',
        detail:
          'On the notifications page, a delete the server turned down used to hide the notifications anyway, and a refused Mark all as read hid the button as if everything were read. Now the delete dialog stays open to try again, and Mark all as read stays on screen.',
      },
      {
        kind: 'fixed',
        title: 'Commit dialog: files you untick stay unticked',
        detail:
          "In the code pane's Commit dialog, a file you had unticked was ticked again whenever the list of changed files refreshed (a save, or the chat finishing a turn), so it could end up in a commit you meant to leave it out of. Only files that newly appear start ticked now.",
      },
      {
        kind: 'fixed',
        title: 'Switch branch: a refused switch always says why',
        detail:
          "When switching a code chat's branch failed for a reason the server did not label (an error on its side, or no connection), the Switch branch dialog showed nothing and the branch simply stayed. It now shows the reason; a failed discard on a dirty checkout also keeps its message and the offer to try again.",
      },
      {
        kind: 'fixed',
        title: 'Deleting several artifacts again after a partial failure',
        detail:
          'When some of the files ticked for deletion could not be removed, pressing Delete again now retries only those files, instead of trying the ones already gone and reporting them as failures.',
      },
      {
        kind: 'fixed',
        title: 'A refused pull request subscription no longer looks saved',
        detail:
          "When subscribing to a pull request's pipeline outcomes (or turning on its fix or merge option) was refused, the checkbox stayed ticked beside the error as if it had worked. It now goes back to what is actually saved.",
      },
      {
        kind: 'fixed',
        title:
          "Agent models: picking another model from the provider's list clears an earlier test result",
        detail:
          'On the Agent models form, choosing a different model id from "List available models" left the previous "Test connection" success on screen, as if the new model had answered. It now clears, the same as typing a new model id does.',
      },
      {
        kind: 'fixed',
        title: 'Files added while the large-upload question is open wait for your answer',
        detail:
          'If you chose a few more files while Renkei was asking whether to go ahead with a large upload, they used to start uploading straight away. They now join the files waiting on your answer.',
      },
      {
        kind: 'fixed',
        title: 'Event previews show the right end time in every time zone',
        detail:
          'An action preview for a calendar event now shortens the end to just its time only when the event starts and ends on the same day as written. Before, depending on your own time zone, an overnight event could lose its end date, or a same-day event could repeat it.',
      },
      {
        kind: 'fixed',
        title: 'Mockup viewer: Fit to width always goes back to the top',
        detail:
          'After a zoom that could go no further (at 25% or 400%, or Reset at 100%), Fit to width or a new width button could leave the fullscreen mockup scrolled to an old spot instead of its top left. It now always starts from the top.',
      },
    ],
  },
  {
    date: '2026-10-31',
    heading: 'October, in short',
    entries: [
      {
        kind: 'added',
        title: 'Private by design',
        detail:
          'Every chat is sealed under its own key, temporary chats leave nothing behind, sessions time out, and models declare how they handle data. Agent actions can require approval by policy.',
      },
      {
        kind: 'changed',
        title: 'Agents rebuilt around instructions',
        detail:
          'An agent is instructions and a tool selection, not a step plan. Changes are staged as one batch to accept or decline, runs have hard limits, and agents can send out read-only sub-agents.',
      },
      {
        kind: 'added',
        title: 'Documents and the Artifacts library',
        detail:
          'Documents with fonts, colours, layouts and pictures; one searchable library of files for chats and projects, with select mode, OCR on request and larger uploads.',
      },
      {
        kind: 'added',
        title: 'Images, mockups and previews',
        detail:
          'Image generation models, animated GIFs, inline mockups, and a preview before a chat sends, creates or changes anything. A context meter shows how full a chat is, and long chats compact before they overflow.',
      },
      {
        kind: 'added',
        title: 'Code projects grow up',
        detail:
          'Pipelines and services beside the checkout, drag-and-drop files, @ path completion, downloads of a file, folder or checkout, pull request pipeline subscriptions and faster pages.',
      },
      {
        kind: 'added',
        title: 'More admin connectors',
        detail:
          'Salesforce Admin report types, Jira Administration (spaces, fields, automation rules, work types), ADManager Plus, Entra Developer, JSM Ops, Microsoft Teams and OneNote. Changes go to an operator for approval and run in the background.',
      },
      {
        kind: 'changed',
        title: 'One organization per deployment',
        detail:
          'Settings replace environment variables, applications ask consent before connecting, and sandbox features are switches under Settings.',
      },
      {
        kind: 'added',
        title: 'Everyday touches',
        detail:
          'Send later, keyboard shortcuts, copy a reply, unsent messages kept per chat, a Try again card on failed pages, reduce motion everywhere, and email cards that work on a phone.',
      },
    ],
  },
  {
    date: '2026-09-19',
    heading: 'September, in short',
    entries: [
      {
        kind: 'added',
        title: 'Chat with your organization’s models',
        detail:
          'Files, projects, prompt libraries, read-only sharing, per-tool permissions, search by what was said, archive, and memory of things about you. A chat pauses before it changes something.',
      },
      {
        kind: 'added',
        title: 'Voice',
        detail:
          'Voice conversations with press to talk, replies read aloud, and dictation into the message box.',
      },
      {
        kind: 'added',
        title: 'Code projects',
        detail:
          'A repository to work in: the first chat clones it, every edit shows its diff, a .env the model never sees, sub-agents, and new Bitbucket repositories from the project form.',
      },
      {
        kind: 'added',
        title: 'New connectors',
        detail:
          'Bitbucket (repositories, pull requests, pipelines), Mirth Connect, Hyland OnBase and OnBase Administration, and a WebEx bot that leaves you notes.',
      },
      {
        kind: 'added',
        title: 'Usage and oversight',
        detail:
          'My usage and Organization usage by person and model, agent oversight with token spend, and notifications you can mark read and page back through.',
      },
      {
        kind: 'changed',
        title: 'Agents',
        detail:
          'Schedules with time windows, run a scheduled agent from chat, force-halt a stuck run, improve an agent from its failures, and chosen knowledge with bulk delete.',
      },
      {
        kind: 'added',
        title: 'Jira',
        detail:
          'Edit a comment in place, ask for an issue’s change history, and components on tickets.',
      },
      {
        kind: 'changed',
        title: 'The app around it',
        detail:
          'Icons in the menu, light, dark or system theme, loading skeletons, tables as cards on a phone, and Organization usage under Access.',
      },
    ],
  },
  {
    date: '2026-08-26',
    heading: 'August, in short',
    entries: [
      {
        kind: 'added',
        title: 'Agent flow v3',
        detail:
          'Loops, groups and multi-way branches, and agents drafted from prose that describes triggers.',
      },
      {
        kind: 'added',
        title: 'Deciding when an agent runs',
        detail:
          'Scope agents to a space, sender or subject; narrow what wakes a WebEx agent; Activity says when a trigger filtered an event away; the step limit is yours to set.',
      },
      {
        kind: 'added',
        title: 'Knowing what your agents did',
        detail:
          'Choose which notifications you hear about, open what each is about, and keep them for a set number of days.',
      },
      {
        kind: 'added',
        title: 'Email and calendar cleaning',
        detail:
          'Write your own cleaning rules, reach invites and tasks, and start from a library of examples.',
      },
      {
        kind: 'fixed',
        title: 'Mail search and Jira components',
        detail:
          'Filtering by sender, flag or category works again, subject searches stop dropping matches, and components land on Jira and Service Management tickets.',
      },
      {
        kind: 'fixed',
        title: 'Silent failures',
        detail:
          'Agent failures name the step that stopped them, indexing says what it took in, and preview cards work a second time.',
      },
    ],
  },
];

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * A release's heading on the About page: `2026-08-25` → `25 August 2026`,
 * with no timezone in sight.
 *
 * Deliberately not LocalTime: a release date is a CALENDAR date, not an
 * instant. Parsing it as midnight UTC and rendering it in the viewer's zone
 * shows the day before for anyone west of Greenwich, which is both wrong and
 * the kind of wrong nobody reports.
 */
export function releaseDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  const name = MONTHS[month - 1];
  return name ? `${day} ${name} ${year}` : iso;
}
