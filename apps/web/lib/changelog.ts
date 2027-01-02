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
    date: '2027-01-02',
    entries: [
      {
        kind: 'changed',
        title: "Stopping someone's webhooks deletes their WebEx webhook",
        detail:
          "When a person's webhooks are stopped (thirty days away, the Stop webhooks button, or deactivation) their WebEx webhook is deleted at WebEx where their connection can still be opened. Where it cannot, its deliveries are refused as before.",
      },
      {
        kind: 'added',
        title: "Ask an administrator from a space's sharing dialog",
        detail:
          "When sharing a space to edit is refused because the person's permissions stop at reading, the dialog offers Ask an admin.",
      },
      {
        kind: 'changed',
        title: 'Tutorials speak only of what you have',
        detail:
          'A tour leaves out or rewords the steps about bots, connectors or pages your roles do not open. The Organization menu lists only the areas you run.',
      },
      {
        kind: 'added',
        title: 'The organization sets the ceiling inside projects and spaces',
        detail:
          "A project manager or a space's owner gives a role only within what the person's permissions allow. Roles beyond that are marked, and choosing one asks an administrator, who answers on Organization › Requests.",
      },
      {
        kind: 'changed',
        title: 'Invites come from people who may invite, and carry roles',
        detail:
          'An invite onto a project names the roles its newcomer gets in the organization. Making one needs the Invite people permission; Organization › Invites can make one for any running project.',
      },
      {
        kind: 'added',
        title: 'Default roles for each way of signing in',
        detail:
          "Organization › Sign-in sets the roles someone new gets, separately for your organization's sign-in and for each other way in.",
      },
      {
        kind: 'added',
        title: 'Finer permissions, on roles and on a person',
        detail:
          "Permissions are finer and ticked a group at a time. A person can hold permissions of their own beside their roles, and what they may do is everything those add up to. Roles are given only in Renkei: the identity provider's role claim is no longer read.",
      },
      {
        kind: 'changed',
        title: 'Sign in again, in place',
        detail:
          'A change that needs a recent sign-in (roles, how people sign in, linking an account) now offers the sign-in right there and comes back to the page, instead of asking you to sign out first.',
      },
      {
        kind: 'added',
        title: 'Webhooks stop for people who have stopped coming',
        detail:
          "After thirty days without a sign-in a person's Outlook and WebEx webhooks are stopped, and start again when they next sign in. An administrator can stop one person's at once from their page on Organization › Access, and the list there can show who has not been seen for thirty days.",
      },
      {
        kind: 'added',
        title: 'Deactivate a person',
        detail:
          'An administrator can deactivate someone on Organization › Access: they are signed out, cannot sign in, hold no permissions, are offered in no list of people and their bots and webhooks stop. Nothing of theirs is removed, they stay on their projects marked Inactive, and reactivating puts them back as they were.',
      },
      {
        kind: 'added',
        title: "A person's token usage on their page",
        detail:
          "Under Access, a person's page shows what they have used this week and this month against the limits that apply to them, boosts included, with a press through to Token limits.",
      },
      {
        kind: 'changed',
        title: 'Organization accounts are opened by role',
        detail:
          "An organization's connector account is opened to people and to roles, chosen on the account, in place of identity provider groups. An account that was opened by group is opened to nobody through it until a role is chosen.",
      },
      {
        kind: 'added',
        title: 'Token limits by role',
        detail:
          "A role's page sets a weekly and a monthly token limit for whoever holds it. A person's limit is the highest any of their roles sets, and the organization's where none does. Exemptions and boosts for one person work as before, and Token limits shows each person against their own limit.",
      },
      {
        kind: 'changed',
        title: "Access shows each person's roles, and each person has a page",
        detail:
          "Organization › Access lists everyone with the roles they hold, under a search and a filter by role. A name opens that person's page: their roles, connectors, account actions and a link to their usage. A role's page has an Add people button that adds several people at once, and a Remove on each; a connector's page lists the roles with access to it.",
      },
      {
        kind: 'added',
        title: 'Each role has its own page',
        detail:
          'Organization › Roles opens a page per role: what it may do, the connectors it is offered, and a searchable list of the people who hold it.',
      },
      {
        kind: 'changed',
        title: 'Connectors and organization bots are restricted by role',
        detail:
          "Who a connector is for, and who may ask one of the organization's bots, is now a list of Renkei roles instead of groups from your identity provider, so it holds however a person signs in. Every connector starts open to everyone; bots opened by group need their roles chosen again.",
      },
      {
        kind: 'fixed',
        title: 'Tutorials and Preferences show only what is yours',
        detail:
          'Someone invited onto a project no longer sees tutorials, Preferences sections or a project Chat tab for parts of Renkei they cannot use. Each follows the permissions your roles give you. Tutorials also wait until your encryption key has been handed to you, so the first one no longer opens over that step.',
      },
      {
        kind: 'fixed',
        title: 'The sign-in page shows when a password is the only other way in',
        detail:
          "With password sign-in switched on and no other provider, a signed-out visitor was sent straight to the organization's sign-in. They now get the sign-in page, with both.",
      },
      {
        kind: 'changed',
        title: 'Sign-in and Mail moved to People and records',
        detail:
          'How people sign in and the mail setup are now their own pages under Organization › People and records, no longer part of Settings › General.',
      },
      {
        kind: 'added',
        title: 'Your logo and your words on the sign-in page',
        detail:
          "An administrator can upload a logo for light pages and one for dark pages, and choose what the organization's sign-in button says, on Organization › Sign-in. A preview beside the form shows the sign-in page as people will see it.",
      },
    ],
  },
  {
    date: '2027-01-01',
    entries: [
      {
        kind: 'changed',
        title: 'Mail signing keys expire and renew themselves',
        detail:
          'Each key Renkei signs its mail requests with is good for ninety days. Two weeks before it ends the next is made and published, it takes over a day later, and the expired one leaves the key set. Settings › General › Mail shows when each key expires.',
      },
      {
        kind: 'changed',
        title: 'Mail is set up in Settings, with a key the app makes itself',
        detail:
          "The organization's message service is now entered on Settings › General › Mail (its address, the client ID and the sender) instead of in environment variables, and a Send test button shows whether mail gets through. Renkei makes its own signing key and publishes the public half at a key set URL to register with the service, so no key is pasted anywhere. The MESSAGE_SERVICE_* variables are no longer read.",
      },
      {
        kind: 'added',
        title: 'Verification codes and invites by email',
        detail:
          "Where your organization has set up its message service, Renkei mails the code that verifies your email (Preferences › Profile) and mails an invite's link to the person invited.",
      },
      {
        kind: 'changed',
        title: 'Usernames for passwords, and verified email',
        detail:
          'A password is now typed with a username, which need not be an email and is matched whatever its case. Your email is separate and must be verified before you can use anything but Preferences; an administrator can mark it verified on Organization › Access.',
      },
      {
        kind: 'added',
        title: 'Add a password to your sign-in, and reset a forgotten one',
        detail:
          'If you sign in with Microsoft, Google or GitHub you can add a password on Preferences › Security once you have a passkey or an authenticator app; a password always asks for that second step. An administrator can make a password reset link on Organization › Access for someone who forgot theirs. The link lasts a day and works once.',
      },
      {
        kind: 'added',
        title: 'Manage how you sign in, and link another account',
        detail:
          "Preferences › Security now shows your sign-in methods. Link a Microsoft, Google or GitHub account by signing in to it, change your password, add or remove a passkey or authenticator app, and make new recovery codes. With a password, your last second step stays. An administrator can reset a person's second step from Organization › Access.",
      },
      {
        kind: 'changed',
        title: 'Scan to set up an authenticator app or a passkey on a phone',
        detail:
          "Setting up an authenticator app for password sign-in now shows a code to scan, beside the setup key. Passkey on a phone makes the passkey on a phone that scans the browser's own code.",
      },
      {
        kind: 'added',
        title: 'Sign in with a password and a second step',
        detail:
          'An administrator can now switch on password sign-in under Settings, General, Sign-in providers. Someone invited onto a project can then choose a password from the invite. A password is never enough alone: they set up a passkey or an authenticator app before they are in, get ten recovery codes, and are asked for the second step at every sign-in. Five wrong tries lock the sign-in for fifteen minutes.',
      },
      {
        kind: 'added',
        title: 'Invite people from outside onto a project',
        detail:
          'A project manager can now invite someone outside the organization as a contributor, stakeholder or follower, under People on the project. The invite is a link that works once within seven days; whoever opens it signs in with Microsoft, Google or GitHub where those are switched on, and joins the project. Administrators see and can end every open invite under Organization, Invites.',
      },
      {
        kind: 'added',
        title: 'Roles with permissions',
        detail:
          'Under Organization, Roles, an administrator can now make roles and tick what each may do. Roles are given to people under Organization, Access, and belong to the person whichever way they sign in. Administrator and User are built in, and roles your identity provider gives keep working as before.',
      },
      {
        kind: 'changed',
        title: "Sign-in checks the identity provider's signature",
        detail:
          "Signing in now verifies that your organization's identity provider signed the sign-in token, against the keys the provider publishes. An administrator can also register the organization with Microsoft, Google and GitHub under Settings, General, as further ways to sign in for people who are given one.",
      },
      {
        kind: 'added',
        title: 'Send files and calendar events with an email',
        detail:
          'When you ask for an email with a file, it goes as a OneDrive link under the text, so the recipient opens the one file rather than a copy; a file from the chat is put in your OneDrive first, or in SharePoint when you ask. Everyone in your organization can view it unless you say who should have access. Ask to attach the file itself and it goes as a copy, up to 25 MB. A calendar event can be attached too, for the recipient to add to their own calendar.',
      },
      {
        kind: 'added',
        title: 'Copy or download a whole chat as Markdown',
        detail:
          "A chat's Share dialog has Copy chat and Download chat for its owner: the whole conversation as Markdown, with its files as links, and with the tool calls from the arrow beside each button. On a phone, Download chat opens the share sheet.",
      },
      {
        kind: 'fixed',
        title: 'Rounder ends on the background indicator',
        detail:
          'On a phone, the indicator above the message box that counts helper bots and watched pull requests has room at both ends, so it reads as an even pill.',
      },
      {
        kind: 'changed',
        title: 'Suggested prompts are there when you reopen a chat',
        detail:
          'A chat you come back to shows the prompts it suggested last time straight away, and new ones are written only once the chat has moved on. Editing or resending a prompt no longer brings back the suggestions of the reply it replaced.',
      },
    ],
  },
  {
    date: '2026-12-31',
    entries: [
      {
        kind: 'fixed',
        title: 'No empty space after deciding several cards',
        detail:
          'Approving or declining several cards in one reply no longer leaves a growing blank space in the chat before the next message.',
      },
      {
        kind: 'fixed',
        title: 'Cards say who and what, in words',
        detail:
          'A card that adds or removes a Jira Service Management participant names the person, and shows an email or a name as it was given, instead of "This person". Salesforce cards call objects and fields what your org calls them, not their API names.',
      },
      {
        kind: 'added',
        title: 'Approve or decline several cards at once',
        detail:
          'When a reply shows two or more cards waiting on you, a bar under the last one offers Approve all and Decline all. Each card is still yours to edit or decide on its own first, a card that cannot go through says why and stays waiting, and the reply comes once, after the last one.',
      },
      {
        kind: 'changed',
        title: 'Questions about you are answered beside the chat',
        detail:
          "The questions Renkei asks about you are now offered in a bar above the message box and answered in a window of their own, so a chat that moves on no longer closes them. Not now puts them off; they are offered again a few times as you keep chatting. It may ask a follow-up or two, then writes About you for you; Edit it on Preferences › Profile, where Update with questions opens the same window. Your data export now includes About you and your teams' context.",
      },
      {
        kind: 'changed',
        title: 'Suggested prompts end the chat thread',
        detail:
          'In a chat the suggested prompts now come after the last reply, on your side of the thread, each shown whole. Pressing one puts it in the message box and the others go; empty the box and they are back.',
      },
      {
        kind: 'changed',
        title: 'Connectors, Prompt libraries and Memory are in Preferences',
        detail:
          'The three are sections of Preferences now, so the account menu is shorter. Code spaces shows in Preferences only once Bitbucket or GitHub is connected; without one, code themes are picked under Appearance. Old links still work.',
      },
      {
        kind: 'changed',
        title: 'Activity and usage are one page',
        detail:
          'My usage is now the first tab of Activity, with the log as the second. The old addresses still lead there.',
      },
      {
        kind: 'added',
        title: 'Suggested prompts in the composer',
        detail:
          'Chats and spaces now offer up to three prompts to send next, drawn from the conversation so far.',
      },
      {
        kind: 'added',
        title: 'About you',
        detail:
          'Tell Renkei about yourself on Preferences › Profile, or let a chat ask you with a short form. Your chats and bots carry it, except temporary chats.',
      },
      {
        kind: 'added',
        title: 'Teams',
        detail:
          "Form a team in Preferences › Teams and ask people in as members or leaders; they join when they accept. Leaders write a team context that members' chats and bots carry, and Profile shows what yours carry with room for notes of your own.",
      },
      {
        kind: 'added',
        title: 'Share with a team',
        detail:
          'A bot, chat, space, prompt library or file can be shared with a team you are on, and everyone on it gets access. People who join later get it too, and lose it when they leave.',
      },
      {
        kind: 'fixed',
        title: 'Library search ranks what holds your words first',
        detail:
          'A search now lists the items that contain every word you typed before anything found by meaning alone, and when nothing has every word it looks for items with most of them. Results found by meaning alone are listed only when they are a close match; the rest sit behind the weaker-matches link. Each row says whether every word or only some of your words appear. Mail, calendar, Teams and SharePoint are asked without filler words such as "and".',
      },
      {
        kind: 'changed',
        title: 'Library: Meetings and Messages',
        detail:
          "The Library's Meetings tab now holds your calendar's events together with Zoom's summaries and transcripts, and a new Messages tab holds WebEx messages and, searched live, your Teams chats and channels. The Events tab is gone. The words of your search are highlighted only where a word starts with one, and filler words like \"and\" are no longer highlighted.",
      },
      {
        kind: 'added',
        title: 'Network share files in the Library',
        detail:
          'Files on the network shares you have connected are found in the Library, under Files, by their name and the folder they are in. Nothing is read from a share but its listings, and you are shown a file only when your own account on the share can see it. A new or renamed file appears within about six hours.',
      },
      {
        kind: 'changed',
        title: 'Library: the date range sits beside the tabs',
        detail:
          'On the Library page the date range, and on a wide screen how many results to show, are on the same line as the tabs. The Conversations tab is called Meetings. The links to Artifacts and network shares under the results are gone.',
      },
      {
        kind: 'fixed',
        title: 'The sandbox browser opens pages behind a proxy that re-signs https',
        detail:
          "Where a sandbox's traffic leaves through a proxy that re-signs https, as on Azure, every page the assistant's browser opened failed with a certificate error. The browser now trusts the certificate authorities its machine was given, as the sandbox's other tools already did.",
      },
    ],
  },
  {
    date: '2026-12-30',
    entries: [
      {
        kind: 'changed',
        title: 'One Library, with one search over your files and your tools',
        detail:
          'Library is one page now: one search box, and tabs for All, Files, Mail, Events, Tickets, Pages and more. Under the results Renkei already holds, the same words are asked of Microsoft 365, Outlook mail and calendar, Jira and Confluence as you, marked Live, and a tool that is slow or fails is named. Your OneDrive can be added as a source of its own, and your uploads and the files chats made, with those shared with you, are found by name and summary. Sources opens from a link on the page; the old Knowledge addresses lead here.',
      },
      {
        kind: 'added',
        title: 'Rows, columns, selection, copy and paste in the sheet editor',
        detail:
          "In a workbook or CSV file, press a row or column header to select it and press it again (or right-click) to insert or delete rows and columns; formulas, merged cells and charts follow. Drag a column's right edge to resize it. Drag or Shift-click to select a block of cells, press the corner or Ctrl+A for the whole sheet, and copy it into Excel or anywhere else; paste cells from a spreadsheet into the grid. In Word and PowerPoint files, Shift- or Ctrl-click selects several paragraphs or slides to copy, and lines pasted into a paragraph become paragraphs.",
      },
      {
        kind: 'changed',
        title: 'Undo, floating comments, and a viewer for pictures and PDFs in the file panel',
        detail:
          'In the editor, Ctrl+Z (⌘Z) takes the last change back without adding a version, and Ctrl+Shift+Z or Ctrl+Y makes it again. A comment thread now floats over the slide, paragraph or sheet it is about instead of pushing the content down. Pictures and PDFs open in the same panel to be looked at; any other kind says it is unsupported and offers its download.',
      },
      {
        kind: 'added',
        title: 'Work on SharePoint and OneDrive files here, and save them back',
        detail:
          'Ask a chat to open a SharePoint or OneDrive file and it shows under the reply. Edit opens it as it is there now; your changes go back as one new version when you press Save, or close the editor. If someone changed it meanwhile, it asks first: take their version, or overwrite it. The version list is SharePoint’s or OneDrive’s own, and the file does not count against your storage here. Archiving a chat drops its copies; they are fetched again when you, or the model working for you, next open the file.',
      },
      {
        kind: 'added',
        title: 'Edit Library files, and open Office files in their desktop app',
        detail:
          'A Word, PowerPoint, Excel or CSV file in the Library has Edit, which shows it in the same editor a chat does. Open, there and under a file in a chat, starts Word, Excel or PowerPoint on the file. What is saved from the desktop app is not a new version here.',
      },
    ],
  },
  {
    date: '2026-12-29',
    entries: [
      {
        kind: 'added',
        title: 'Workbooks show formula results and draw their charts',
        detail:
          "A sheet opened beside the chat shows what each formula comes to, under the cell's number format, and the formula itself while the caret is in the cell; results follow every change. The sheet's bar, line, area and pie charts are drawn where the sheet has them, from the same figures, and the sheet preview in the chat shows results too, also for a workbook a script wrote and nothing has calculated. The file keeps its formulas and charts as written, and after an edit each formula's new result is kept beside it for readers that do not calculate.",
      },
      {
        kind: 'changed',
        title: 'Files a reply makes show where it made them',
        detail:
          'A file a reply produced is now previewed at the point in the reply where it was made, with the words that follow after it, instead of all files gathering under the reply.',
      },
      {
        kind: 'added',
        title: 'Edit Word, PowerPoint, Excel and CSV files beside the chat',
        detail:
          "Open under a file a reply produced opens it beside the chat: retitle and reword slides, add speaker notes, reorder, copy, add and remove them; type into a Word file's blocks as text on a page, and from the grip beside one drag it, set it in or out, or turn it into a heading, a list or a quote; change a workbook's cells and rename, reorder, add and remove its sheets from the tabs under the grid; change a CSV or TSV file's cells in the same grid. Each change is made to the file itself, with no model call, and kept as a version you can look at, download and restore. Anyone who can open the file can comment on a slide, paragraph or sheet; Ask in chat hands the open comments to the assistant, which can make the same small changes in place instead of writing the file again.",
      },
      {
        kind: 'added',
        title: 'Report a problem and rate chat replies',
        detail:
          "Report a problem from the account menu or an error page, with your recent warnings and errors if you tick the box, and rate a chat reply thumbs up or down with an optional comment. Both go to your organization's administrators, who read, copy and remove them on Organization › Reports and can ask a chat for them. Administrators are told of each reported problem; ratings can be switched on in Preferences › Notifications and then arrive as one count an hour at most.",
      },
      {
        kind: 'added',
        title: 'Download your recovery key, and start over if it is lost',
        detail:
          'The key dialog and Preferences › Security now save your encryption key as a file as well as copying it. If the key is lost, "I lost my key" on the dialog that asks for it lets you start over with a new one after signing in again: what was kept under the old key cannot be opened afterwards.',
      },
      {
        kind: 'changed',
        title: 'Batch jobs is shown only to the people who use it',
        detail:
          'The Batch jobs pages, their menu row and their tutorial are now shown to administrators and to the groups your organization names for the Renkei batch jobs connector. With no group named, only administrators see them.',
      },
    ],
  },
  {
    date: '2026-12-28',
    entries: [
      {
        kind: 'fixed',
        title: 'An email card whose draft is gone from Outlook can be cleared',
        detail:
          'Discard on an email preview card now settles the card when its draft was already sent or deleted in Outlook, instead of showing an error and keeping its buttons. Asking the assistant to mark such a card as sent or discarded now works too.',
      },
      {
        kind: 'added',
        title: 'A chat offers what it needs connected',
        detail:
          'When what you ask needs something you have not connected, or have connected and switched off in that chat, the reply now carries a card: Connect signs you in and brings you back to the chat, Turn on switches it on, and Continue picks the question back up. What you connect or switch on this way is also on in your new chats; the chat’s tools button still takes it off.',
      },
    ],
  },
  {
    date: '2026-12-27',
    entries: [
      {
        kind: 'changed',
        title: 'Find a person by typing',
        detail:
          'Everywhere you pick a person — organization usage, project people, owners, risk watchers and sponsors, sharing a chat, a space, a file or a bot, and who an organization bot or account is open to — is now the same box: open it to see everyone, or type a name or an email to narrow the list, and choose with the mouse or the keyboard.',
      },
    ],
  },
  {
    date: '2026-12-26',
    entries: [
      {
        kind: 'changed',
        title: 'Where tokens go counts every token',
        detail:
          'What the tokens were now has rows for Compaction, Briefings, Projects and CI assistance, and Other for the rest, so the rows add up to the whole; a row you have not used is left out. Organization usage also shows Bot maintenance and Knowledge indexing, which count against nobody’s token limit. Token counts on the usage screens go up to billions and trillions.',
      },
      {
        kind: 'changed',
        title: 'Dates and times are easier to fill in on a phone',
        detail:
          'An empty date or time now says what to add, and one that can be left empty has a button to clear it. When a share ends is now a day and, if you want one, a time; with no time it ends at the end of that day.',
      },
      {
        kind: 'changed',
        title: 'Assigning a deliverable asks only who',
        detail:
          "Assign, on a project's Plan and Overview, opens a small dialog to choose a person. Edit still has everything, and deleting a deliverable or a milestone is now in the menu at the foot of its Edit dialog.",
      },
      {
        kind: 'fixed',
        title: 'Project cards fit a phone',
        detail:
          "On the Projects page, a project with a long name or milestone no longer runs its card off the side of a phone's screen.",
      },
      {
        kind: 'fixed',
        title: 'Chats know a bot can read in bulk with one program',
        detail:
          "Asked to build or change a bot, a chat or the bot builder could say bots cannot run a program over their tools, and wrote instructions without one. Both now know a bot can, where your organization's sandbox runs them.",
      },
    ],
  },
  {
    date: '2026-12-25',
    entries: [
      {
        kind: 'fixed',
        title: 'Copied tables keep backslashes',
        detail:
          'Copying a table out of a reply as Markdown now keeps a backslash in a cell as typed, so a cell holding a backslash before a pipe no longer splits into two columns when pasted.',
      },
      {
        kind: 'fixed',
        title: 'Working through steps is offered with every sandbox feature off',
        detail:
          'The assistant was not offered its one-program way of working through many steps in an organization that had no other sandbox feature switched on. It now is wherever a sandbox is set up.',
      },
      {
        kind: 'changed',
        title: 'Helper bots read as one line, with Details',
        detail:
          'A helper bot in a chat is now a single line with a Details button that opens its task, its latest tool calls, its report and Stop. The indicator above the message box counts steps being worked through apart from helper bots, and on a phone puts each number under its icon so everything fits.',
      },
      {
        kind: 'added',
        title: 'The assistant can work through many steps in one go',
        detail:
          'For work that is many tool calls and little judgement (reading everything a search found, checking a long list, totalling across systems), the assistant and your bots can now write one program that makes the calls and hands back only the result. It shows as one line in the chat with the step it is on; Details lists the steps, the calls and the program, and has Stop. Long ones run in the background, keep each finished step, and carry on from the last one after a restart. It is built in wherever a sandbox is set up, the CLI included.',
      },
      {
        kind: 'fixed',
        title: 'Dates on a phone: Activity’s End fields and project dates',
        detail:
          'On a phone, the empty End day and time on Activity no longer shrink to slivers, and a date picked in a project, milestone or deliverable form is kept when the picker fills it in with today.',
      },
      {
        kind: 'added',
        title: 'All-day events in Outlook',
        detail:
          'The assistant can create an all-day calendar event and turn an existing one into all-day, on the days it already falls on. All-day events read as their first and last day.',
      },
      {
        kind: 'changed',
        title: 'Project timeline: colours, flags and details',
        detail:
          "Each milestone has its own colour on a project's timeline, which you can change from the square beside its name. Rows that are blocked, late or at risk are marked, and hovering a row shows its dates, progress, blockers and risks. The chat box is on a project's Overview too, and Close project moved into Edit details.",
      },
      {
        kind: 'changed',
        title: 'Projects: a plan you can rearrange',
        detail:
          'Milestones and deliverables can be moved, a deliverable can be blocked with a reason, and a posted update can be corrected or deleted. People are one sortable table, and guided tours replace the explanatory text on the screens.',
      },
      {
        kind: 'added',
        title: 'Public projects, followers and a timeline',
        detail:
          "A project can be made public and followed. The Projects page lists your projects by your role with a chat box about all of them, and a project's Overview draws its milestones as a timeline.",
      },
      {
        kind: 'added',
        title: 'Projects: chat, asks, decisions and risks',
        detail:
          'A project now has a Chat tab with the usual chat box, an Asks tab for questions and requests, an FAQ, and a decision log the team votes in. Risks are rated by severity and likelihood, and a project can be completed, cancelled or archived.',
      },
    ],
  },
  {
    date: '2026-12-24',
    entries: [
      {
        kind: 'fixed',
        title: 'Spaces slow to fetch from storage open again',
        detail:
          'A space whose saved files took more than a minute and a half to fetch from storage could not be opened again. The fetch now runs for as long as the files keep coming, and large attachments download the same way.',
      },
      {
        kind: 'changed',
        title: 'Logs name the space, the repository and the release',
        detail:
          "New log lines about a space carry its name and its repository, so you can search for repo:'owner/name'. The version on each line, and the build shown on About, is now the release that is running.",
      },
      {
        kind: 'fixed',
        title: 'Spaces with a lot in them open again',
        detail:
          'A space left idle whose files take more than five minutes to bring back no longer fails every time it is opened. While its sandbox is coming up, the chat says so and carries on once it is ready.',
      },
      {
        kind: 'changed',
        title: 'Problems shown above the message box',
        detail:
          'When dictation cannot reach the voice service, or a file does not upload, the message now floats above the box for a few seconds instead of taking up room under it.',
      },
      {
        kind: 'added',
        title: 'Files, prompts, dictation and bots on Home',
        detail:
          "The message box on Home now takes what a chat's does: attach files or drop them on the page, pick from your prompt libraries, dictate, or hand the message to a bot with @.",
      },
    ],
  },
  {
    date: '2026-12-23',
    entries: [
      {
        kind: 'added',
        title: 'Say what your briefing looks for',
        detail:
          "Preferences › Briefing shows the words each connector is read with, ready to edit. Yours are used in place of your organization's, and you can put the standard words back at any time.",
      },
      {
        kind: 'fixed',
        title: 'Read aloud leaves out what you finished',
        detail:
          'Something you marked done on your briefing is taken out before the new script is written, and checked again after, so it is not read to you.',
      },
      {
        kind: 'changed',
        title: 'Home puts the briefing in a better order',
        detail:
          'What is yours to do comes first, then who you are waiting on, your day and the counts. A wide screen shows them in two or three columns.',
      },
      {
        kind: 'added',
        title: 'Pick tools and a model on Home',
        detail:
          'The message box on Home has the Tools button and the model picker, so a chat can start with a connector that is not in your defaults. What you pick is for that chat; Save as my default in Tools keeps it for every new one.',
      },
      {
        kind: 'changed',
        title: 'Tools sits in the message box',
        detail:
          "Choose which connectors a chat may use from the Tools button beside the paperclip, or under + on a phone. What a single tool may do in the chat, such as allow, ask or block, is now under Tool permissions in the chat's More menu.",
      },
      {
        kind: 'fixed',
        title: 'Briefing suggestions reach the chat box whole',
        detail:
          'Picking a longer suggestion on Home put a cut-off sentence in the message box. The box now gets every word; only the button is shortened. Briefings written from now on have this.',
      },
      {
        kind: 'added',
        title: 'Notifications from a watched pull request',
        detail:
          'When a chat of yours is watching a pull request, you are told when its pipeline ends, and when it is merged, declined, reviewed or commented on. Change it in Preferences, under Notifications.',
      },
      {
        kind: 'changed',
        title: 'Notifications show what they are about',
        detail:
          "A code chat's notifications have the code icon instead of the chat bubble, and a deployment's show whether it worked or failed instead of the Renkei logo.",
      },
      {
        kind: 'changed',
        title: 'Opening a chat reads its notifications',
        detail:
          'However you get to a chat, every notification waiting about it is marked read, not only the one you pressed.',
      },
      {
        kind: 'fixed',
        title: 'Briefings and bots work on the newest Claude models',
        detail:
          "With a newer Sonnet, Opus or Fable as the organization's model, briefings stopped being written, bots could not run, and refining a prompt or naming a chat failed. They work again.",
      },
      {
        kind: 'fixed',
        title: 'The pipeline builder knows its own earlier file',
        detail:
          'After you change a pipeline in the builder and before the new file merges, the page no longer says the one on the branch was built elsewhere or edited. It says the branch does not have the last file the builder wrote yet.',
      },
    ],
  },
  {
    date: '2026-12-22',
    entries: [
      {
        kind: 'fixed',
        title: "Re-run a Bitbucket pull request's checks from a chat",
        detail:
          "Ask a chat to run a Bitbucket pull request's pipeline again and it now can, on the same commit or the newest one. Before, it could only re-run a branch or a tag, so a pull request's checks needed a new commit to start again.",
      },
      {
        kind: 'fixed',
        title: 'Follow a helper bot as it works',
        detail:
          "Open a helper bot's card in the chat and its tool calls are listed as it makes them, the latest on top, with buttons to page back through the earlier ones. The full transcript now reads as a chat, and follows the helper bot as it works instead of appearing only at the end. A helper bot working in the background no longer has its card stuck on an early step after the reply that started it is over.",
      },
      {
        kind: 'added',
        title: 'The files beside a code chat keep up by themselves',
        detail:
          'The file tree and the file you have open now follow the checkout as it changes, whether a chat writes a file, a command deletes one or the branch is switched, with no refresh. What changed flashes for a moment: green for added, amber for changed, red for deleted. Turn the flashing off under Preferences › Code spaces.',
      },
      {
        kind: 'fixed',
        title: 'Your tool permissions show what you chose',
        detail:
          "Preferences › Tool permissions could open with a tool's saved choice looking blank. It now always shows the answer you saved.",
      },
      {
        kind: 'changed',
        title: 'Home uses the whole width',
        detail:
          'On a desktop the briefing fills the page, with your calendar on its own at the right. What is good to know sits on the left under what needs you, or in a column of its own on a wide screen.',
      },
      {
        kind: 'added',
        title: 'Hear your briefing',
        detail:
          'Turn on Read my briefing aloud under Preferences › Briefing, and Home can play it to you in your own voice settings. Talk it through reads it in a voice conversation, then listens, so you can ask about it out loud straight away. Nothing plays until you press a button.',
      },
      {
        kind: 'fixed',
        title: 'The right time when you are travelling',
        detail:
          'If you chose a time zone in Preferences and are somewhere else, Home says whose times it shows and what time it is where you are, and chats, briefings and bots are told both. Bots now go by your day and time zone too, where they went by UTC.',
      },
      {
        kind: 'added',
        title: 'A model of its own for briefings',
        detail:
          "Admin › Briefings picks the model everyone's briefings are written with. Without one they use the organization's default, and no longer the model a person picked for their chats. The usage counts for the organization and not against anyone's limit.",
      },
      {
        kind: 'added',
        title: 'Follow up from your briefing',
        detail:
          'Each item on Home has a Follow up button with a few things your assistant could do about it, such as drafting a reply. The one you pick goes into the message box for you to change and send.',
      },
      {
        kind: 'added',
        title: 'Mark things done on your briefing',
        detail:
          'Each item on Home has a Done button. It is crossed off at once and your briefing is put together again without it in a few moments, from what was already read. Done by mistake? Undo it, or put it back from the Done list. It stays off later briefings unless something new happens on it.',
      },
      {
        kind: 'fixed',
        title: 'Your briefing knows what day it is where you are',
        detail:
          "Late in the day, a briefing could call something from this afternoon yesterday's, because it was told the date in UTC. It now goes by your own calendar, and your meetings are read in your time zone.",
      },
      {
        kind: 'added',
        title: 'Choose your time zone',
        detail:
          'Preferences › Time zone, under Account, sets the clock your briefing and your chats go by. Left alone, it follows your browser, and now moves with you when you travel.',
      },
      {
        kind: 'fixed',
        title: 'Pausing a reply being read holds until you resume',
        detail:
          'After Pause, the voice could carry on by itself when its next sentence arrived, or when the voice menu was opened. It now stays paused and Resume picks up where it left off.',
      },
      {
        kind: 'fixed',
        title: 'The voice list opens at once',
        detail:
          "In Preferences and in the chat's voice menu, the list of voices no longer freezes the page as it opens, is searched, or the pointer moves over it, and the voices are not loaded again each time the menu opens.",
      },
      {
        kind: 'fixed',
        title: "A voice's sample is that voice, HD voices included",
        detail:
          "Pressing play on a Dragon HD voice read the sample in the organization's default voice, and choosing one was not kept. Each now speaks as itself, in the sample, in replies and once saved. HD voices speak at their own pace, so the speed is switched off while one is chosen. Pressing play on one voice while another was still loading no longer leaves the second silent.",
      },
      {
        kind: 'added',
        title: 'A chat watching a pull request now watches the pipeline its merge starts',
        detail:
          'Ask a code chat to merge a pull request and watch the pipeline, and it no longer sleeps and looks again later. The watch carries on to the pipeline the merge starts on the branch it went into, on GitHub and Bitbucket, whether the chat merged it, the watch merged it on green, or someone merged it on the host; the chat is woken with how that pipeline ended, and the row above the message box says what it is waiting for. A pipeline that is run again, by the chat or on the host, is heard as a new outcome too, and on Bitbucket a re-run that passes is no longer read as the failure it repeats. If no pipeline starts within an hour of the merge, the watch ends on its own. On GitHub, hearing a merge made on github.com needs the App to subscribe to Pull requests events.',
      },
      {
        kind: 'changed',
        title:
          'Everyone working on a repository sees the same environments, pipelines and deployments',
        detail:
          "Two people with a code space each on the same repository now share its environments, each branch's pipeline, its deployment history and its health check-ins, and are both told when a deployment fails, without sharing their code spaces. A code space itself stays yours unless you share it. A space shows these once its owner has opened it with Bitbucket or GitHub connected and able to read the repository.",
      },
    ],
  },
  {
    date: '2026-12-21',
    entries: [
      {
        kind: 'changed',
        title: 'Connecting something says it worked and takes you back',
        detail:
          'After you sign in to Outlook, Jira or anything else, Renkei now says it is connected and returns you to where you started: Home, or the chat that gave you the link. Connecting something your briefing reads has a new briefing written straight away, without waiting for its next time.',
      },
      {
        kind: 'changed',
        title: 'A chat tells you what to connect when it cannot see something',
        detail:
          "Ask a chat for your calendar, your tickets or anything else you have not connected, and it now says it cannot see that yet and gives you a link straight to where you connect it. Before, it could only say it had no way to tell, or send you to the chat's tools button, which lists only what is already connected.",
      },
      {
        kind: 'changed',
        title: 'Home tells you when there is nothing connected for a briefing to read',
        detail:
          'With none of your mail, calendar or work connected, Home now says so and offers Connect something, which opens Connectors, where it used to say a first briefing was on its way or that nothing needed you. Once something a briefing reads is connected, Home is as before.',
      },
      {
        kind: 'fixed',
        title: 'A link to something you have not connected now shows where to connect it',
        detail:
          'A link to a connector from a chat, from the search bar or from Preferences › Notifications now opens Connectors on the right product even when you have never added it: SharePoint and Jira show their own Connect card, and anything else is found for you in the list. Before, such a link could open the top of the page, the Outlook card, or a search with nothing in it.',
      },
    ],
  },
  {
    date: '2026-12-20',
    entries: [
      {
        kind: 'added',
        title: 'Themes, fonts and spacing: make Renkei look the way you like',
        detail:
          'Preferences › Appearance now offers a colour theme, a font and a spacing, each picked on its own beside Auto, Light and Dark. There are seven themes, among them Slate, Sand, Evergreen, Plum and a high-contrast one, six fonts and four spacings from compact to large. Nothing changes until you pick. Administrators manage the lists and their defaults on Settings › General, where a theme whose text would be hard to read is refused.',
      },
    ],
  },
  {
    date: '2026-12-19',
    entries: [
      {
        kind: 'changed',
        title: 'Token usage at a glance: one bar for input, cache read, cache write and output',
        detail:
          "Where tokens go on My Usage and Organization Usage now opens with one bar in four colours, counted the way your model provider counts them, so the figures can be held beside the provider's own dashboard. What the tokens were is a press away under it. Tokens by surface and Tokens by model are coloured the same way, and the chat's model menu shows the last request as one bar of the model's window; pressing it opens the detail.",
      },
      {
        kind: 'changed',
        title: 'Chats start with the tools your organization uses',
        detail:
          "The connector tools people in your organization call most are offered to a chat up front, with no search first. Once enough use is on record, tools of Renkei's own that nobody has been calling are found by search instead of being sent with every request, which leaves more of each request for the conversation.",
      },
      {
        kind: 'added',
        title: 'Ask which tools are used, by people or by bots',
        detail:
          "In a chat, ask for tool usage to get every tool called, past the top ten the usage pages show, with how many calls people made in their chats and how many bots made, or either alone. Your own for everyone; the whole organization's for operators. Tools of Renkei's own that a chat calls (files, charts, tasks, code) are now counted too, so Top tools lists them from now on.",
      },
      {
        kind: 'changed',
        title: 'Long chats re-read less of their prompt',
        detail:
          "The part of a chat's instructions that changes during a conversation (the hour, memory, the file list) is now sent after the part that stays the same, so the provider keeps the long part cached instead of reading it afresh each hour or after each upload. An attached PDF is sent to models that read documents as the document alone, without a second copy of its text.",
      },
      {
        kind: 'fixed',
        title: 'Compaction is counted once',
        detail:
          'Tokens spent folding a long conversation into a summary were missing from the usage ledger for chats and counted twice for bots. They are now recorded once, as compaction.',
      },
      {
        kind: 'changed',
        title: 'Code chats carry less standing context',
        detail:
          'The instructions Renkei gives the model in a code chat say the same in fewer words, and the reminders an auto-mode task was given are not sent again once that turn is over. A screenshot or other picture a tool returned in an earlier turn of a code chat is no longer resent with every request either; the model takes it again when it needs it.',
      },
      {
        kind: 'added',
        title: 'See where your tokens go',
        detail:
          "My usage and Organization usage now split tokens by what they were: Renkei's own context and tool definitions, instructions, memory, files, your messages, tool results and earlier replies on the way in, and the response, thinking and tool calls on the way out, with the cached share and what compaction cost beside. The context ring in a chat's model menu lists the same for the last request. The split is an estimate scaled to the provider's own totals, and starts with calls made from now on.",
      },
      {
        kind: 'fixed',
        title: 'Long choices fit a phone in settings',
        detail:
          'A select sized to its words, like who must accept bot changes in Organization settings, no longer runs off the side of a phone; its words are cut short instead.',
      },
      {
        kind: 'changed',
        title: "A code space's repository card is on its Repository tab",
        detail:
          'The card naming the repository, its checkout and its size limit moved from over the chats to the Repository tab; a local space still shows its machine over its chats.',
      },
      {
        kind: 'added',
        title: "Archived chats on a space's Chats tab",
        detail:
          "A space's Chats tab can list its archived chats instead of the open ones, and on a code space the token total counts the chats listed.",
      },
      {
        kind: 'fixed',
        title: "A code space's Actions or Pipelines tab fits a phone",
        detail:
          "On a phone, the tab's heading and its line sat beside the buttons and were squeezed into a narrow column over them; the buttons now go under the heading.",
      },
    ],
  },
  {
    date: '2026-12-18',
    entries: [
      {
        kind: 'fixed',
        title: 'Opening a chat or a page no longer does nothing now and then',
        detail:
          'A click sometimes went nowhere because the server closed an idle connection just as the proxy in front of it reused it. The server now keeps idle connections longer than the proxy does, so the proxy always closes them first.',
      },
      {
        kind: 'fixed',
        title: "A code chat's Jira card opens your site",
        detail:
          "The Jira issue card on a code chat linked to an address made of the site's id, which goes nowhere; it now opens the issue on your Jira site.",
      },
      {
        kind: 'changed',
        title: "A code space's Environments are a tab",
        detail:
          "Environments sit beside Actions or Pipelines as a tab of the code space, and a space's tabs that don't fit a narrow screen go under More instead of scrolling sideways. Links to the old Environments page still land there.",
      },
      {
        kind: 'changed',
        title: "A task's steps read like a chat",
        detail:
          "How it did it on a task's page is now open and reads like a chat: the bot's words, each call as a line whose details fold out, and what came back as a message, without the markers Renkei adds around tool results.",
      },
      {
        kind: 'changed',
        title: 'Asking a bot reads like a conversation',
        detail:
          'A bot you ask in a chat shows the task as a message to it and its answer as its own message, with no fold to open, and a finished answer is there as soon as the chat opens.',
      },
      {
        kind: 'added',
        title: "Rename a chat from a space's chat list",
        detail:
          "Your own chats in a space's Chats tab have a Rename button, so a chat started from the CLI can be given a name you will recognise.",
      },
      {
        kind: 'added',
        title: 'The CLI offers your earlier chats',
        detail:
          'Running renkei in a folder where you already have chats lists them first, newest first, so you can carry one on or start a new one (renkei --new skips the list). A folder used before on the same computer finds its code space again, and /rename names the chat.',
      },
      {
        kind: 'added',
        title: 'Actions and Pipelines on a code space',
        detail:
          "A code space on GitHub has an Actions tab, and one on Bitbucket a Pipelines tab, listing the repository's newest runs with their state, branch, who started them and how long they took, filtered by branch or state.",
      },
    ],
  },
  {
    date: '2026-12-17',
    entries: [
      {
        kind: 'changed',
        title: 'Bots asked in a chat know who is asking',
        detail:
          'A bot you ask from a chat is now told your name and email, so it can address you and say whose request it is working on.',
      },
      {
        kind: 'changed',
        title: 'A reply that runs out of time or steps says which',
        detail:
          "A long reply that reaches its time limit now stops as interrupted, saying it ran out of time, and one that reaches its step limit says so, instead of a generic error. A single slow answer from the model no longer outlasts the reply's own time.",
      },
      {
        kind: 'fixed',
        title: 'Claude helper bots no longer fail after finding more tools',
        detail:
          'A helper bot on a newer Claude model that searched for more tools, or ran out of steps and had to write its report, failed with an error from Anthropic. Both now work. A helper handed a task that has already finished now says to create a new task, so the assistant does not retry the same one.',
      },
    ],
  },
  {
    date: '2026-12-16',
    entries: [
      {
        kind: 'changed',
        title: 'Bots, cards, knowledge, memory and the sandbox are built into every chat',
        detail:
          'Like projects, they are on in every chat, chat space and code space and no longer listed in the Tools picker or your default tools. Each reaches only what is yours. A temporary chat still has no memory, and there knowledge can be searched and read but not written. Logs, batch jobs and deployments stay a choice in the picker.',
      },
      {
        kind: 'added',
        title: 'Do from any chat what you can do on a project',
        detail:
          "Projects are built into every chat, chat space and code space, and no longer listed in the Tools picker. Ask a chat to start a project, move a milestone, a deliverable or the project's target date, put people on it or name its sponsors, answer or send a request, post the update, read or add its files, hand your work to one of your bots, or anything else you could do on the project's pages: what it may do is what your role there allows, a stakeholder included. A bot never starts a project, brings in bots or posts an update, and changing people or answering a request waits for its owner.",
      },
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
    entries: [
      {
        kind: 'fixed',
        title: 'Deleting a knowledge note clears it from the selection',
        detail:
          "On an agent's Knowledge panel, deleting a note you had ticked no longer leaves the toolbar counting it as selected.",
      },
      {
        kind: 'fixed',
        title: 'The chat stays at the bottom as a preview card grows',
        detail:
          'When you are at the end of a chat, a preview card that grows to fit its form keeps the end of the chat in view, instead of the chat jumping later when the next message arrives.',
      },
      {
        kind: 'changed',
        title: 'Reduce motion is respected everywhere',
        detail:
          'With your device set to reduce motion, Renkei no longer slides, fades or spins anything: panels, toasts and preview cards appear in place, and jumping to a section no longer scrolls smoothly.',
      },
      {
        kind: 'changed',
        title: 'My usage charts the same breakdowns as Organization usage',
        detail:
          'My usage now shows your tokens by surface over time, an activity calendar, tokens by model, your top agents and your top tools, for the period you pick. It is only ever your own usage, with no rankings of other people.',
      },
      {
        kind: 'changed',
        title: 'Send later suggests the time you asked for',
        detail:
          'When the assistant drafts an email with a send time, the card fills in that date and time under Send later, and the button reads Schedule. Date and time are two fields, so they are easy to change on a phone.',
      },
      {
        kind: 'fixed',
        title: 'Email cards work on a phone',
        detail:
          'Fields on the email preview card are 16px, so iOS no longer zooms in when you tap one, and every field stays inside the card instead of spilling past its edge.',
      },
      {
        kind: 'changed',
        title: "Service desk request cards show the form's required fields",
        detail:
          "The create-request card now reads the request type's form and shows its required fields, components and priority as labelled pick lists (components as a search box with removable chips) instead of ids. A request missing a required field is refused with the accepted values named, and requests can carry participants.",
      },
      {
        kind: 'changed',
        title: 'Preview cards show names, not ids',
        detail:
          "Cards for Jira, Confluence, Microsoft 365, Teams, GitHub, Bitbucket, Salesforce, Mirth, OnBase and Zoom now show a sprint, page, folder, channel or document by its name instead of an internal id. When a name can't be found the card says so in words rather than showing an id.",
      },
      {
        kind: 'added',
        title: 'Schedule an email to send later',
        detail:
          'Outlook sends, replies and forwards can be scheduled for a later time, and the email preview card has a Send later picker. Outlook holds the message in its Outbox and sends it then; deleting it there cancels it.',
      },
      {
        kind: 'fixed',
        title: "Salesforce Admin reports take a joined object's columns",
        detail:
          'A report on a custom report type that joins down from its base object, such as client accounts with their referrals, now names the joined object\'s columns the way Salesforce takes them, so the referral columns no longer fail with "Invalid field name".',
      },
      {
        kind: 'fixed',
        title: "Salesforce Admin reports take a report type's lookup columns",
        detail:
          "A report on a custom report type can now include a lookup shown as itself, such as a referral's client account name, and building a report type over an object no longer fails on an owner field that can be a user or a queue.",
      },
      {
        kind: 'added',
        title: 'One Changes page for every admin connector',
        detail:
          "Operators get a Changes item in the menu, with a count of what is waiting for approval, listing Salesforce and Jira admin changes together — waiting, running and recent — with who asked and a filter by connector. Each row opens that change's review page.",
      },
      {
        kind: 'added',
        title: 'Copy a reply with its tool calls or its prompt',
        detail:
          "A chat reply's Copy still copies just the answer. The arrow beside it now also offers Copy with tool calls, which adds each tool call's input and result, and Copy with context, which adds the prompt you sent before the reply.",
      },
    ],
  },
  {
    date: '2026-10-30',
    entries: [
      {
        kind: 'added',
        title: 'Salesforce Admin adds fields to report types',
        detail:
          "The Salesforce Admin connector can propose adding fields to an existing custom report type, including fields reached through a lookup such as the client account's Medicare number, so reports built on it can show them. Everything already in the report type stays as it is, and Salesforce checks the change before an operator applies it.",
      },
      {
        kind: 'fixed',
        title: 'Salesforce Admin names custom report type columns correctly',
        detail:
          "Reports proposed on a custom report type now use the column names Salesforce expects, including fields reached through a lookup such as the client's account, and a column the report type does not have is refused before the request reaches operators.",
      },
      {
        kind: 'fixed',
        title: 'Salesforce Admin can propose new report types',
        detail:
          'Proposing a custom report type no longer fails with "Specify a valid report type": a report type that does not exist yet is now recognised as new.',
      },
      {
        kind: 'added',
        title: 'Salesforce Admin builds report types and reports',
        detail:
          'The Salesforce Admin connector can propose a custom report type, and reports on it or on any report type in a new or existing folder. Salesforce checks each one first, and an operator reviews and applies it, the same as a new object.',
      },
      {
        kind: 'added',
        title: 'Temporary chats',
        detail:
          'Start a chat as temporary from the switch on an empty chat or New temporary chat in the chat menu: it neither reads nor saves your memories, a ghost marks it in the menu and title bar, and it is deleted 24 hours after its last activity.',
      },
      {
        kind: 'fixed',
        title: 'Code downloads work from the iOS home-screen app',
        detail:
          'Downloading a file, a folder or the whole checkout of a code project goes through the same link every other download in Renkei uses, so in the iOS home-screen app one tap opens the share sheet with the file, instead of stranding you on a file view.',
      },
      {
        kind: 'changed',
        title: 'Tools opens as a dialog you can search',
        detail:
          'The Tools picker in a chat, on a project page and in the new code project form is a dialog: a search box narrows the connectors, the list scrolls on its own, and Save as my default, Clear my default and Done stay in view.',
      },
      {
        kind: 'fixed',
        title: "The file tree's row menu is easier to see, and dialogs are centred on a phone",
        detail:
          "The tree's per-row menu no longer looks washed out or gets cut off by the panel's edge, and dialogs open in the middle of the screen on a phone as they do on a desktop.",
      },
      {
        kind: 'changed',
        title: 'Tools, Download and Share sit behind one menu on a project page',
        detail:
          'The project header keeps the name and New chat; the rest is under its menu button.',
      },
      {
        kind: 'added',
        title: 'Download a file, a folder or the whole checkout',
        detail:
          "The file tree's menu downloads a file as itself or a folder as a zip, and the project page's menu downloads the whole checkout as a zip, ignored files such as node_modules included.",
      },
      {
        kind: 'added',
        title: 'Type @ in a code chat to complete a file path',
        detail:
          "Typing @ in a code project's chat lists matching paths from the checkout as you type, with the match highlighted; arrows and Enter take one.",
      },
      {
        kind: 'added',
        title: 'Drag files into and around the code file tree',
        detail:
          'Drop files from your desktop on a folder or on the tree to upload them there, and drag a file or folder onto another folder, or onto the tree, to move it.',
      },
      {
        kind: 'added',
        title: "Add files shows each file's progress, and keeps uploading if you close it",
        detail:
          "Add files in a code chat can put files in the checkout or among the project's artifacts, lists each file with its own progress and result, filters to the failures, and goes on uploading after the dialog closes: the title bar shows an indicator, and the file tree picks the files up as they land.",
      },
      {
        kind: 'changed',
        title: 'Code project pages open faster',
        detail:
          "A code project's page shows its chats and details as soon as they are read, and fills in the checkout's state, the environment and the README as the sandbox and the git host answer, instead of waiting for all of them.",
      },
    ],
  },
  {
    date: '2026-10-29',
    entries: [
      {
        kind: 'fixed',
        title: "The menu's chat list refreshes when you come back to the tab",
        detail:
          'A chat that finished while the tab was in the background, as on a phone, now shows in the menu once you return to it, instead of waiting for a page reload.',
      },
      {
        kind: 'added',
        title: 'Microsoft Teams, on your Microsoft 365 connection',
        detail:
          'Two new panels on the Microsoft 365 card. Teams lets the assistant read and search your chats, teams and channels as you, see who is available, and send a chat message or post in a channel — only from a preview card you approve. Nothing from Teams is indexed.',
      },
      {
        kind: 'added',
        title: 'OneNote, on your Microsoft 365 connection',
        detail:
          'OneNote lets the assistant list your notebooks, sections and pages, read a page to summarize or quote it, and — from a preview card — create sections and pages, add to a page, or delete one. Shared notebooks on SharePoint sites and in your teams are reachable with the shared-notebook permission. An administrator adds the Teams and OneNote permissions to the Entra app registration and allows them on the Microsoft connector page first; anyone already connected re-authorizes to pick them up.',
      },
      {
        kind: 'changed',
        title: "A project's artifacts are listed a page at a time",
        detail:
          'A project holding many files shows ten at a time on its page, with a pager to move through the rest.',
      },
      {
        kind: 'fixed',
        title: "A chat's sandbox files stay in that chat",
        detail:
          "Files staged or made in the sandbox from one chat no longer show up for the assistant in your other chats. A code project's chats share one scratch space, kept apart from every other project's.",
      },
      {
        kind: 'changed',
        title: 'Activity no longer needs Jira',
        detail:
          'People without a Jira connection now see their own activity instead of being asked to connect Jira first.',
      },
      {
        kind: 'fixed',
        title: 'Activity shows why something failed',
        detail:
          'When something says it failed, such as an OCR read, an upload, a connector or a background job, the reason is now logged and appears in your own Activity view, including failures your browser saw.',
      },
      {
        kind: 'fixed',
        title: 'Panning a mockup with the hand tool always moves it',
        detail:
          'Dragging with the hand tool over a mockup could go to the mockup itself and leave the view where it was.',
      },
      {
        kind: 'fixed',
        title: "A file's summary appears once its text is read",
        detail:
          'The artifacts library keeps refreshing after a file\'s text has been read until its summary arrives, instead of waiting on "Summary on its way…" until you reload.',
      },
      {
        kind: 'fixed',
        title: 'Links with an id that looks like a card number come through intact',
        detail:
          "Redaction no longer mistakes the digits at the start of an id inside a link, such as a Jira change request's review link, for a payment card number.",
      },
    ],
  },
  {
    date: '2026-10-27',
    entries: [
      {
        kind: 'fixed',
        title: 'Cleaner script editor opens again',
        detail:
          'The script editor on Email sanitizer settings loads with TypeScript checking instead of showing an error page.',
      },
    ],
  },
  {
    date: '2026-10-25',
    entries: [
      {
        kind: 'fixed',
        title: 'OCR text shares on the first tap in the iOS app',
        detail:
          'Download the text from a read file opens the share sheet straight away on an iPhone or iPad home-screen app, instead of needing a second tap.',
      },
      {
        kind: 'added',
        title: 'Documents in usage',
        detail:
          'Summaries, picture descriptions and OCR pages are counted under Documents on the admin and personal usage pages, billed to the person who uploaded the file.',
      },
      {
        kind: 'added',
        title: 'OCR on request, and pictures described',
        detail:
          "PDFs and images can be read with OCR from the file's details or in bulk, with progress and an estimate. A photo with no text is described from the picture itself, and the full text can be downloaded.",
      },
      {
        kind: 'added',
        title: 'Select mode and upload progress in the Artifacts library',
        detail:
          'Checkmarks show only after pressing Select, and a click on a row ticks it. Uploads stay on the table, with one progress bar across all the files.',
      },
    ],
  },
  {
    date: '2026-10-25',
    entries: [
      {
        kind: 'fixed',
        title: 'Large uploads are no longer cut off at 10 MB',
        detail:
          'Uploads over 10 MB were silently truncated on the way to the server. They now go through whole, up to the largest attachment size an organization can set (100 MB). An upload that is still cut short is refused with a message rather than saved as a partial file.',
      },
      {
        kind: 'fixed',
        title: 'Removing an artifact from a project no longer errors on a second click',
        detail:
          'Removing a file from a project now takes it off the list at once and ignores repeat clicks, so a double click no longer returns an error.',
      },
      {
        kind: 'added',
        title: 'Chats can rename and delete your files',
        detail:
          'Ask a chat to rename a file you own, or to delete it. A file a project or a colleague still uses is not deleted; the chat says who uses it.',
      },
      {
        kind: 'added',
        title: 'Select several artifacts to add to a project or delete',
        detail:
          'On the Artifacts page, tick files to add them to a project or delete them together. Deleting warns first about any project or colleague that loses a file.',
      },
      {
        kind: 'changed',
        title: 'Large files are not read into a chat in full',
        detail:
          "A file over 5 MB attached to a chat is no longer put into the model's context. The model reads it in pages on request, so a big upload cannot fill the context window.",
      },
      {
        kind: 'changed',
        title: 'Max attachment size accepts units',
        detail:
          "Type a size such as 70MB or 2GB in the admin settings' Max attachment size field instead of a byte count. Chat files from tools and the sandbox now follow that setting too, so raising it lets larger files be kept.",
      },
    ],
  },
  {
    date: '2026-10-24',
    entries: [
      {
        kind: 'changed',
        title: 'Salesforce and Jira changes are approved by an operator and run in the background',
        detail:
          'Anyone can now ask for a change to Salesforce or Jira, but only an operator approves it, and it deploys on that operator’s own connection. Approving no longer holds the page: the change is queued, runs on the server, shows what it is doing (and where a deploy has got to), and notifies both the person who asked and the operator when it finishes or fails. Operators are notified when a request is waiting, see everyone’s requests with who asked, and can decline one with a reason the requester reads.',
      },
      {
        kind: 'added',
        title: 'Ask an operator for a Salesforce or Jira change in words',
        detail:
          'Anyone connected to Jira or the Salesforce CRM connector can describe the change they want and why — no admin connection needed — and an operator who administers it builds it as a proposal that Salesforce or Jira validates, or declines it with a reason. Only operators with a Salesforce Admin or Jira Administration connection can approve. Follow a request from the Change requests link on the connector card.',
      },
      {
        kind: 'added',
        title: 'Unsent messages are kept per chat',
        detail:
          "What you have typed in a chat's message box but not sent is saved a moment after you stop typing, so it is still there after a reload, when you switch chats, and when you open the chat on another device.",
      },
      {
        kind: 'fixed',
        title: 'Applying a Salesforce change no longer fails after it validates',
        detail:
          'A proposal that Salesforce had validated could still fail when applied with a message about tests not running; it now deploys normally instead.',
      },
      {
        kind: 'fixed',
        title: 'Salesforce Admin proposals validate again',
        detail:
          'Proposing or applying a Salesforce change no longer fails with an invalid multipart request error, so new objects and fields can be proposed and deployed.',
      },
      {
        kind: 'fixed',
        title: 'Chats no longer lose all their tools',
        detail:
          "A fault in one Salesforce Admin tool could stop every connector's tools from loading, so a chat reported it had none. That tool is fixed, a broken tool is now skipped instead of taking the rest down, and a chat's find_tools always answers, saying what is enabled or that the tool service failed.",
      },
      {
        kind: 'added',
        title: 'Keyboard shortcuts',
        detail:
          'Press C anywhere you are not typing to start a chat in a box with attachments, prompts, dictation and a model picker. Press Cmd or Ctrl J for your recent chats, and Option or Alt with H, P, A, comma or ! to jump to Home, Projects, Artifacts, Preferences or Notifications. Keys are shown for your own keyboard, and a short tour on the home page covers them.',
      },
      {
        kind: 'changed',
        title: 'Code project pages open faster',
        detail:
          "A project's README is read from GitHub in one request instead of several, and the page checks the session and loads its preferences once rather than several times in a row.",
      },
      {
        kind: 'added',
        title: 'A page that fails shows a Try again card',
        detail:
          'When a page cannot load, it shows what happened inside the app, with a Try again button and a reference code for support, instead of a blank application error screen.',
      },
      {
        kind: 'fixed',
        title: 'A dropped connection to the key service no longer errors the page',
        detail:
          'A momentary loss of the connection to the key service used to show every chat on a page as unreadable and the key banner as unreachable; reads are now retried on a fresh connection, and the service keeps connections open long enough that the drop stops happening.',
      },
      {
        kind: 'changed',
        title: 'The chat filter sits on the day heading row',
        detail:
          "The Active and Archived filter is on the top day heading's row and stays there while the chat history scrolls.",
      },
      {
        kind: 'changed',
        title: 'The chat filter is always visible in the app menu',
        detail:
          'The Active and Archived filter sits above the chat history and stays in view while the history scrolls.',
      },
      {
        kind: 'changed',
        title: 'Day headings stay on screen in the app menu',
        detail:
          "While you scroll the chat history, the day heading stays at the top of the list until the next day's heading takes its place, and the filter sits on the top heading.",
      },
      {
        kind: 'changed',
        title: "The menu's chat list always shows four chats",
        detail:
          'The chat list in the app menu keeps room for at least four chats before the menu itself has to scroll.',
      },
      {
        kind: 'fixed',
        title: 'The app menu no longer scrolls as a whole',
        detail:
          'Only the chat list scrolls, so the version line stays at the foot of the menu on desktop and in the phone drawer.',
      },
    ],
  },
  {
    date: '2026-10-23',
    entries: [
      {
        kind: 'changed',
        title: 'Tidier menu on desktop',
        detail:
          'The version stays pinned at the foot of the menu and only the chat list scrolls. On a phone the search is a magnifier that opens a full-width field.',
      },
      {
        kind: 'added',
        title: 'One search for the whole app',
        detail:
          'The search in the top bar finds chats, projects, pages, settings, connectors, artifacts and organization settings. A setting, connector or organization setting opens scrolled to the place that holds it.',
      },
      {
        kind: 'added',
        title: 'Artifacts: search by what a file is about',
        detail:
          "With the new Summarize artifacts with the default model switch on (admin → Settings → Knowledge search, off by default), each file that lands in Artifacts gets a short summary and keywords from the organization's default model, shown on the file and searched by the Artifacts search alongside file names. A file a chat writes is described by that chat's own model as it writes it, switch or not. The file's text itself stays sealed; only the summary and keywords are stored in the clear.",
      },
      {
        kind: 'changed',
        title: 'Artifacts: paged list, phone layout, menu under Knowledge',
        detail:
          "The Artifacts page shows 25 files a page in a list that scrolls in its own box, with the filters and pager staying put; a link to a file opens the page it is on. On a phone the rows are cards and a tap opens the file's details over the list, with a back button. The Artifacts entry in the menu now sits in Workspace under Knowledge.",
      },
      {
        kind: 'changed',
        title: 'Files are encrypted at rest',
        detail:
          'A file uploaded to a chat, a project or the Artifacts library, and every file the assistant writes, is now stored encrypted under the same key as its text, so the file store holds nothing it can read. Files stored earlier are encrypted the first time they are opened.',
      },
      {
        kind: 'changed',
        title: 'New repositories start with a main branch',
        detail:
          'A repository created from the new-project form now has one commit on its default branch (a README), so a pull request has a branch to target from the start. Before, the repository was empty until the first chat cloned into it.',
      },
      {
        kind: 'added',
        title: 'A local file store for development',
        detail:
          "Set BLOB_STORE_PROVIDER=local and BLOB_STORE_LOCAL_DIR to keep uploaded files on the machine's own disk instead of Azure, for a laptop or the browser test suite. Controls on the Artifacts surfaces now explain themselves on hover in the app's own style rather than the browser's tooltip.",
      },
      {
        kind: 'added',
        title: 'Artifacts: one library of files for chats and projects',
        detail:
          'The files you upload and the files chats generate now live in one place, Artifacts, owned by you and held by projects and chats by reference: attach the same manual, guide or design doc to any number of code projects without a second copy, keep a short guide in context on every turn or let the model search a long one on demand, share a file for others to use in their own projects, hand it over, copy one that was shared with you, and drop a file into a project chat to keep it for the project. Project files from before are carried across as they were.',
      },
      {
        kind: 'changed',
        title: 'Dependencies brought up to date',
        detail:
          'Every package the app and workers build on moved to its current release: Next.js, React, Playwright, Zod, Kysely, the Markdown and Word renderers, the logging library and the lint and test tooling. Nothing changes in how the app behaves; this keeps security fixes flowing.',
      },
      {
        kind: 'added',
        title: 'Jira automation rules on your own Atlassian API token',
        detail:
          'Jira’s Automation API refuses OAuth apps, so the Jira Administration card now takes your Atlassian API token. With it saved, you can list rules, enable or disable them, create or change a rule, or run a manual rule on issues — each proposed first and applied by you.',
      },
      {
        kind: 'added',
        title: 'Jira work types, screens and request types as proposed changes',
        detail:
          'A Jira admin can ask for a work type (with an icon, in a space’s scheme, set up like another type), changes to a screen’s tabs and fields, or a request type on a service project’s portal; each is proposed first and applied from the review page. Request types run on your Jira Service Management connection, which needs its new “Set up request types” box.',
      },
      {
        kind: 'added',
        title: 'Chats get their own titles',
        detail:
          'A new chat is titled from its first message by the model, and you can ask the chat to rename itself at any time.',
      },
      {
        kind: 'changed',
        title: 'Agent model settings open in a dialog',
        detail:
          'Editing an organization agent model opens its form in a dialog over the list. Context window and max output tokens take counts such as 200k, 1.5m or 8000.',
      },
      {
        kind: 'fixed',
        title: 'Long text in chat action cards wraps instead of running off the card',
        detail:
          'A card that says what the chat did, such as a calendar event it created, now wraps a long title or name onto more lines rather than cutting it off. An Outlook event’s ID no longer appears on the card.',
      },
    ],
  },
  {
    date: '2026-10-20',
    entries: [
      {
        kind: 'changed',
        title: 'Chat shows a preview before anything is sent, created or changed',
        detail:
          'When the chat wants to act in Jira, Confluence, Outlook, SharePoint, OneDrive, Webex, Zoom, GitHub, Bitbucket or any other connected system, it now shows you a card with what it is about to do, and nothing happens until you press the button. Every action has one, not only email and tickets. Agents are unchanged, and so is a code project in auto mode: its repository, tracker and wiki actions still run without asking, while mail, messages and documents in the same chat still wait for your card.',
      },
      {
        kind: 'added',
        title: 'Start an API-triggered agent from chat',
        detail:
          'Ask the chat to run an agent that has an API trigger, and it asks you to allow the run the same way it does for a scheduled agent — showing the inputs it will pass. You do not need to set a schedule. An agent with no schedule and no API trigger still cannot be started from chat.',
      },
    ],
  },
  {
    date: '2026-10-20',
    heading: 'Documents with real formatting, pictures in them, and chats that know their context',
    entries: [
      {
        kind: 'added',
        title: 'Documents with fonts, colours, layouts and pictures',
        detail:
          'Ask the chat or an agent for a Word document, a slide deck, a PDF or a workbook that is more than plain headings and paragraphs — a chosen font and colour scheme, text placed where you want it on a slide, a slide background, cell formatting, a picture or a chart placed in the page, a template filled in — and it writes the document with Python on the sandbox worker, which now carries python-docx, python-pptx, reportlab, pypdf, Pillow and matplotlib. Needs the organization’s Python scripts switch under Settings → Sandbox; the simple, text-only document is still made the quick way.',
      },
      {
        kind: 'added',
        title: 'Update a file in place',
        detail:
          'A workbook, document, deck or PDF pulled from a network share, or attached to a chat, can be opened, changed and saved as a new version with its formatting, formulas and styles kept — then sent back where it came from, or handed to you under the chat’s Artifacts.',
      },
      {
        kind: 'added',
        title: 'Pictures drawn for your documents',
        detail:
          'When you ask for a document with a cover, an illustration or a picture on a slide, the chat describes the picture to the image model itself and places it in the document; the reply says the picture came from its own description rather than your words. Agents can now generate pictures too, into their scratch space, for the documents they make.',
      },
      {
        kind: 'added',
        title: 'Files a script makes land under the chat’s Artifacts',
        detail:
          'What a Python script writes in the chat’s sandbox — a document, a workbook, a converted file — can now be brought back into the chat, where you download it or copy it to a network share like any other file. In the other direction, a picture or chart the chat just made can be handed to the sandbox by name.',
      },
      {
        kind: 'added',
        title: 'A context meter in every chat',
        detail:
          'A small ring beside the composer shows how much of the model’s context window the next message will use, in chats, project chats and code project chats. It appears when an admin has recorded a context window for the model (admin → LLM models) and resets after a compaction.',
      },
      {
        kind: 'changed',
        title: 'Chats compact before they overflow, and recover when they do',
        detail:
          'Auto-compaction now watches the model’s actual context window rather than a fixed count, folding the conversation when the next request would fill it. A “prompt too long” error compacts the chat and retries instead of failing the turn.',
      },
      {
        kind: 'changed',
        title: 'Code project chat keeps its width beside the code pane',
        detail:
          'The chat column next to the code pane no longer collapses below 400 pixels, and the composer folds its tool buttons by its own width rather than the window’s.',
      },
      {
        kind: 'changed',
        title: 'Agents ask questions the way a colleague would',
        detail:
          'An agent’s question card is either a conversation — a plain message with one reply box — or a batch of separate questions, each a complete sentence with its evidence and its own answer control (text, a choice, several choices, yes/no, a number or a date). Every question can be skipped, every choice offers “Something else” with a box of your own, and a batch ends with “Anything else I should know?”.',
      },
      {
        kind: 'changed',
        title: 'Long agent runs stay inside the model’s context',
        detail:
          'An agent run that grows past what its model can hold folds its earlier turns into notes — progress, exact facts, what changed and how it went, questions and answers, dead ends — and carries on. The run page shows where a fold happened.',
      },
      {
        kind: 'fixed',
        title: 'Email replies and forwards are editable on the card',
        detail:
          'To, Cc, Subject and the reply’s own text can be edited on every email card before sending. Discarding one card no longer leaves the next one read-only.',
      },
    ],
  },
  {
    date: '2026-10-18',
    heading: 'Agents rebuilt around instructions',
    entries: [
      {
        kind: 'changed',
        title: 'An agent is instructions and a tool selection, not a step plan',
        detail:
          'Agents no longer walk a plan of steps, branches and loops. You write what the agent is for — goal, context, approach, tools, actions, when it is done, rules — and pick the tools it may use; it works toward the goal on its own, choosing its calls and retrying as it judges. Existing agents were converted automatically, with their steps turned into a numbered approach; runs that were in flight at the upgrade were cancelled.',
      },
      {
        kind: 'added',
        title: 'Changes are staged as one batch to accept or decline',
        detail:
          'An agent cannot change anything itself. It proposes an ordered batch of actions, each with its reason, and you accept or decline the batch as a whole with an optional comment; accepted batches run in order and stop at the first failure. An agent can be set to accept its own batches, but a high-impact tool, or an organization policy that requires approval, still waits for a person.',
      },
      {
        kind: 'changed',
        title: 'Hard limits on a run',
        detail:
          'A run gets 30 minutes of active time by default (waiting on a person does not count) and 150 tool calls, both set under admin → Settings → Agents. The old step and attempt limits are gone.',
      },
      {
        kind: 'added',
        title: 'Drafting knows every tool you have',
        detail:
          'Drafting an agent lists every tool available to its owner, checks that the instructions only name tools in the selection, and turns on questions when the instructions have the agent ask mid-run.',
      },
      {
        kind: 'added',
        title: 'Agents can send out read-only sub-agents',
        detail:
          'An agent can hand a self-contained investigation to a sub-agent that works over the read tools the agent names and reports back — up to three at a time and ten per run, each counted against the run’s budget.',
      },
      {
        kind: 'added',
        title: 'Crawl a section of a website in one approved step',
        detail:
          'Instead of approving one page visit at a time, an agent (or a chat) plans a crawl — one site, the pages named or a pattern to follow, how deep — and the sandbox reads the pages in the background, keeping each page’s main text and tables. A crawl can be saved as a recipe to run again, and a stopped one resumes where it was.',
      },
      {
        kind: 'fixed',
        title: 'Agents see staged results in full',
        detail:
          'A page or document an agent read through a staged action came back cut at 4,000 characters, which made long pages look like they ended early. Staged results are now kept whole up to the same limit as a direct read, a cut says so plainly, and the run page shows every tool result in full.',
      },
      {
        kind: 'changed',
        title: 'The day of the week, and your time zone',
        detail:
          'The date and time tools name the weekday, and the chat is told your time zone so “next Tuesday” and “this afternoon” resolve to the right moment.',
      },
    ],
  },
  {
    date: '2026-10-09',
    heading: 'One organization per deployment, and settings instead of environment variables',
    entries: [
      {
        kind: 'changed',
        title: 'One organization per deployment',
        detail:
          'Renkei now runs one organization per deployment. Addresses lose their organization segment, and a fresh deployment shows a first-run setup page for the identity provider, gated by a setup secret the operator sets in the environment. Existing data, keys and sessions keep working after the upgrade; see the deployment guide before migrating.',
      },
      {
        kind: 'added',
        title: 'The organization has a name',
        detail:
          'Admins set the organization’s name under Settings; it shows wherever the organization is named, including the consent page.',
      },
      {
        kind: 'changed',
        title: 'Sandbox features are switches under Settings',
        detail:
          'The browser, charts, code workspaces, services, Python scripts and whether scripts may use the worker’s network are now organization settings under Settings → Sandbox, rather than variables in the deployment. The script memory ceiling, service memory and process limits, log level and the AD Manager product name moved there too, and apply without a restart.',
      },
      {
        kind: 'added',
        title: 'A consent page when an application connects',
        detail:
          'When Claude Code, Cursor, an editor or another MCP client connects to Renkei, a page names the application, where its access would go and as whom it would act, and asks you to allow or deny; it warns when the application registered itself in the last hour. Clients must use PKCE, and new organizations start with self-registration of clients turned off (admin → Settings → MCP clients).',
      },
      {
        kind: 'changed',
        title: 'Group membership is never assumed',
        detail:
          'A person is in exactly the groups their sign-in token names under the configured claim, and in none when no claim is configured; a connector restricted to an audience is closed to everyone until a claim is set. Deployments that relied on the conventional “groups” claim keep it, now as a visible setting under Settings → Identity.',
      },
      {
        kind: 'fixed',
        title: 'Connect tests a new Mirth, AD Manager or file share credential again',
        detail:
          'Testing a connection with a credential you had typed but not yet saved failed with a missing-credential error. The typed credential is used for the test.',
      },
    ],
  },
  {
    date: '2026-10-08',
    heading: 'Your own encryption key, security hardening, and Python over your files',
    entries: [
      {
        kind: 'added',
        title: 'Every chat is sealed under its own key, held by the people who may open it',
        detail:
          'Each chat has a data key of its own, wrapped for each person who may read it and opened under that person’s key. Sharing a chat rewraps its key for the person you share with; unsharing forgets that wrapping; deleting the chat deletes the key. Connector credentials are sealed under their owner’s key the same way. You enrol your key when you sign in, approve a new device by typing a short code, and can rotate it; an operator can shred a person’s key.',
      },
      {
        kind: 'changed',
        title: 'Mail, calendar and To Do are read live, never indexed',
        detail:
          'Outlook mail, calendar and To Do tasks have left the knowledge index. Every read goes to Microsoft with your own access at the moment you ask.',
      },
      {
        kind: 'changed',
        title: 'Sessions time out, and an operator can sign everyone out',
        detail:
          'A session idle for 12 hours (an organization setting) ends; signing in again picks up where you were. Operators have “Sign out everywhere” on the Access page.',
      },
      {
        kind: 'changed',
        title: 'Agent actions can require approval by policy',
        detail:
          'An organization setting makes an agent’s acting steps wait for approval — by default for runs started from outside, such as a webhook — and a fixed list of high-impact tools always does. Anything an agent reads from a trigger or a tool is marked as untrusted content it must not take instructions from.',
      },
      {
        kind: 'added',
        title: 'Models declare how they handle data',
        detail:
          'Each model records where it runs, what it retains and whether a business associate agreement covers it, with a warning badge when it does not. An organization setting refuses uncovered models for the connectors that carry patient data, in chat and in agents. Every read of patient data through Mirth, OnBase or a file share is written to an append-only access trail.',
      },
      {
        kind: 'added',
        title: 'Host keys and transport security on connectors',
        detail:
          'An SFTP file share verifies the server’s host key — pinned by an admin or trusted on first use — and refuses a change. Turning transport security off for Mirth, AD Manager or OnBase is refused for production labels and public hosts, audited, and shown with a banner.',
      },
      {
        kind: 'changed',
        title: 'Logs are kept 90 days and chats a year by default',
        detail:
          'Organizations that never set a retention keep logs 90 days and chats 365 days; setting either to 0 still keeps them forever.',
      },
      {
        kind: 'added',
        title: 'Run Python over the files in your sandbox',
        detail:
          'Ask the chat to match two spreadsheets by a key column, filter or total thousands of rows, or convert a file, and it writes a Python script that runs on the sandbox worker over copies of your staged files — as you, with no network, under a memory and time ceiling — and stages back what it writes. The script does the matching, so a value cannot land on the wrong row. Turned on per organization under Settings → Sandbox.',
      },
      {
        kind: 'fixed',
        title: 'The browser reads long pages in full',
        detail:
          'A long passage on a page — a job description, a policy — was cut at a thousand characters in the browser’s view. It is now read line by line as the page shows it, so the whole text comes back.',
      },
      {
        kind: 'fixed',
        title: 'Blank cells and rows keep their place in spreadsheets',
        detail:
          'Reading a workbook as text no longer shifts a row’s values left past an empty cell, and a workbook made from CSV keeps a blank line as an empty row.',
      },
    ],
  },
  {
    date: '2026-10-06',
    entries: [
      {
        kind: 'added',
        title: 'JSM Ops maintenance windows',
        detail:
          'Ask for a maintenance window and the chat lists the planned and active ones, the alert sources a window would silence, creates one for a period after you confirm the preview, and cancels one that is still ahead.',
      },
      {
        kind: 'changed',
        title: 'Typing while a reply runs shows Send, not Stop',
        detail:
          'While a reply is running, the composer shows Stop only when the box is empty. As soon as you type or attach something the blue send button returns, and pressing it queues your message behind the reply instead of stopping it.',
      },
    ],
  },
  {
    date: '2026-10-01',
    heading: 'Image generation, sub-agents, and code project refinements',
    entries: [
      {
        kind: 'added',
        title: 'Animated GIFs from the chat',
        detail:
          'Ask the chat for a GIF or an animation and it draws a few small frames (up to 512 pixels a side, so each costs little) and plays them as a looping GIF right in the conversation, saved under the chat’s Artifacts. It can also animate a picture already in the chat.',
      },
      {
        kind: 'added',
        title: 'Chat preview window and Download button for generated pictures',
        detail:
          'Ask the chat to generate an image and it now shows in a preview window within the chat. Hover or tap to see the full image and download it as a file, keeping it alongside your conversation.',
      },
      {
        kind: 'added',
        title: 'Image chat with verbatim prompt and preferred model',
        detail:
          'The chat shows exactly what prompt was sent to the image model, lets you pick which image model to use (gpt-image or FLUX), tracks usage separately, and the ledger shows how many images were generated.',
      },
      {
        kind: 'added',
        title: 'Dedicated image generation models',
        detail:
          'Use OpenAI’s GPT-4o image model or FLUX for high-quality image generation directly within chat, with better control over the generation process and results.',
      },
      {
        kind: 'added',
        title: 'Save SVGs the model presents as PNG or .svg files',
        detail:
          'When the model generates or presents SVG code in a chat, save it directly as an SVG file or render and save it as a PNG, so you can use it in your own projects.',
      },
      {
        kind: 'added',
        title: 'Handle mass chat uploads with warnings and OCR',
        detail:
          'Uploading many files at once now shows a file manifest, warns if some files cannot be processed, performs OCR on scanned documents, and displays a counter chip showing upload progress.',
      },
      {
        kind: 'fixed',
        title: 'Sub-agent card shows correct state while running',
        detail:
          'The sub-agent card no longer incorrectly shows as failed while the agent is still running, and the queued run modal no longer errors when displaying sub-agent status.',
      },
      {
        kind: 'changed',
        title: 'Larger code checkouts, and a way to ask for more',
        detail:
          'A code project’s checkout can now grow to 8 GB (it was 2 GB), and an admin can change that limit under Settings. If a project needs more, ask from its page with a reason; an admin approves or denies it, and an approval raises that project only.',
      },
      {
        kind: 'added',
        title: 'Sub-agents are resilient and long-running with elapsed time',
        detail:
          'Code sub-agents now run longer without timing out, are resilient to temporary failures, show elapsed time for each step, and display better status when running in auto mode.',
      },
      {
        kind: 'fixed',
        title: 'Queued chat messages survive page reloads',
        detail:
          'When you queue multiple messages in a chat, they are now persisted server-side so they will not be lost if you refresh the page or close the browser.',
      },
      {
        kind: 'changed',
        title: 'Composer redesigned on phones',
        detail:
          'On smaller screens, the voice and dictation buttons, along with the prompt composer, are now tucked into a two-level menu, giving more room for the actual message box.',
      },
      {
        kind: 'added',
        title: 'Chats can show mockups inline',
        detail:
          'Ask how a screen, form or layout would look and the reply shows it — a live preview right in the chat. Click to open full screen, zoom in, pan, and see it at phone, tablet or desktop width.',
      },
      {
        kind: 'changed',
        title: 'Code render with syntax highlighting and line numbers',
        detail:
          'Code fences and backtick blocks in chat prompts now render with syntax highlighting and a line-number gutter, making it easier to reference specific lines in code discussions.',
      },
      {
        kind: 'changed',
        title: 'Improved code block styling',
        detail:
          'Code block headers and footers are now transparent and lighter in dark mode, making code more readable and the UI cleaner.',
      },
      {
        kind: 'added',
        title: 'Chat widget decisions persist across devices',
        detail:
          'Your widget preferences in chats now sync across all your devices, so approval cards and other widget choices follow you wherever you are working.',
      },
      {
        kind: 'changed',
        title: 'Widget decisions batched before reply',
        detail:
          'When a reply contains multiple widget decisions, they are now batched together before the reply is sent, improving performance and consistency.',
      },
      {
        kind: 'changed',
        title: 'Voice recognition is faster with improved interruption',
        detail:
          'Voice barge-in now judges words instead of noise floor, enabling much faster interruption. The recognizer takes a sentence in about 1.2 seconds and streamed first words appear almost immediately.',
      },
      {
        kind: 'added',
        title: 'PR pipeline subscriptions with status monitoring',
        detail:
          'Code projects can now subscribe to pull request pipeline updates via webhooks, showing pipeline status directly in the code chat and monitoring CI results.',
      },
      {
        kind: 'changed',
        title: 'Code project page layout optimized by usage',
        detail:
          'The project page sections are now arranged based on how frequently each part is used, putting the most-accessed features front and center.',
      },
      {
        kind: 'changed',
        title: 'Branch switching improved with better UX',
        detail:
          'The branch picker now shows clickable options, has a more visual design on phones, and moving between branches is simpler with an overflow menu.',
      },
      {
        kind: 'fixed',
        title: 'Branch switching works with uncommitted changes',
        detail:
          'You can now switch branches even when you have uncommitted changes in the code project, and file management is integrated into the code pane.',
      },
      {
        kind: 'added',
        title: 'Auto-detect Jira and GitHub issues from pull requests',
        detail:
          'Sub-agents now automatically detect related Jira issues and GitHub issues mentioned in a pull request, linking them for context.',
      },
      {
        kind: 'fixed',
        title: 'Outlook calls wait their turn instead of failing when the mailbox is busy',
        detail:
          'Exchange runs only a few requests against one mailbox at a time, and a chat, an agent’s bulk mail job and the inbox sync could all reach it at once — every call past the limit came back as “Microsoft Graph answered 503 — CommandConcurrencyLimitReached”. Renkei now holds its own calls to that limit per mailbox, waits the pause Microsoft asks for and retries a throttled read before reporting it.',
      },
      {
        kind: 'added',
        title: 'Survive restarts mid-turn with suspension and resumption',
        detail:
          'Chats can now be suspended and resumed mid-turn if the worker restarts, tools are properly drained, and in-flight operations are stopped gracefully rather than abandoning work.',
      },
      {
        kind: 'changed',
        title: 'Code run waits as long as commands may take',
        detail:
          'The code_run tool no longer times out prematurely, giving long-running commands the time they need to complete.',
      },
      {
        kind: 'added',
        title: 'Shared ExternalLink component for consistency',
        detail:
          'All external links throughout the UI now use a consistent component, ensuring predictable behavior and proper handling of new-tab opening.',
      },
      {
        kind: 'fixed',
        title: 'iOS PWA push subscriptions survive silent rotation',
        detail:
          'Push notification subscriptions in the iOS PWA no longer get lost when the app goes to the background and the worker restarts.',
      },
      {
        kind: 'fixed',
        title: 'Jira external links open in new tab, not webview',
        detail:
          'External Jira issue links in the iOS PWA now open in a new tab rather than the webview, providing better navigation.',
      },
      {
        kind: 'fixed',
        title: 'Bitbucket host detection improved',
        detail:
          'The connector now correctly detects Bitbucket API endpoints regardless of connection configuration.',
      },
      {
        kind: 'changed',
        title: 'Inbox and calendar sync runs one catch-up per burst of notifications',
        detail:
          'Microsoft sends several notifications for one mailbox change, and each used to start its own sync round even though the first already caught everything up. Notifications that arrive while a round is still queued now fold into it, which cuts the background traffic on a busy mailbox.',
      },
      {
        kind: 'added',
        title: 'ADManager Plus connector for service desk account actions',
        detail:
          'Manage user accounts directly through ADManager Plus, with support for password resets, account unlocking, and directory queries with customizable templates.',
      },
      {
        kind: 'added',
        title: 'Entra Developer connector for app provisioning',
        detail:
          'Provision and manage Entra applications, set API permissions, configure exposed scopes, and manage app roles — all through Renkei.',
      },
      {
        kind: 'fixed',
        title: 'ADManager Plus password reset uses correct endpoints',
        detail:
          'The connector now uses the actual endpoints documented by ADManager Plus instead of guessing, and properly supports domain-aware account targeting.',
      },
      {
        kind: 'fixed',
        title: 'ADManager Plus handles large organizations',
        detail:
          'Fixed "unreachable" errors when testing connectivity against large ADManager Plus installations.',
      },
      {
        kind: 'added',
        title: 'Dynamic field editing on Jira approvals',
        detail:
          'When approving or editing a Jira action, you can now modify any field and it is typed against the live Jira schema for that project.',
      },
      {
        kind: 'changed',
        title: 'Reasoning effort applies to Claude models too',
        detail:
          'A model row’s Reasoning effort now sets how long Claude 4.6 and later deliberate before answering and how many tool rounds they take, the same way it already did for the GPT reasoning models — low, medium, high, xhigh or max, blank for the provider’s default.',
      },
      {
        kind: 'fixed',
        title: 'Free domain registration blocked for security',
        detail:
          'Free and consumer email domains are now blocked from self-service organization registration to prevent abuse.',
      },
      {
        kind: 'fixed',
        title: 'Project chats use project tool defaults, not personal',
        detail:
          'New chats in a project now correctly use the project’s configured tool defaults instead of falling back to personal preferences.',
      },
      {
        kind: 'added',
        title: 'See where a reply’s time went',
        detail:
          'The collapsed “Thought · 3 tool calls” line under a reply now says how long the model’s own calls took apart from the tools they waited on — “12s model, 41s tools” — and each tool call in it carries its own time, so a slow reply reads as thinking or as one slow tool at a glance.',
      },
      {
        kind: 'fixed',
        title: 'Replies in long chats start sooner',
        detail:
          'Every Send used to re-read the whole conversation into the model’s cache before the reply could begin, because the prompt carried the time to the second. It now carries the hour, so a chat’s history is read from the cache from one turn to the next and the reply starts on its first line instead of after a pause.',
      },
      {
        kind: 'added',
        title: 'A Pipelines page for each Bitbucket code project',
        detail:
          'A Bitbucket code project’s page now carries a Pipelines card — on or off, whether a bitbucket-pipelines.yml is on the branch, how many variables, and the last run — that opens the project’s own Pipelines page: the recent runs with their state, ref and timing, a Run pipeline button to start one on a branch or tag, the switch to turn Pipelines on for the repository, a way to start the pipeline file from one of the org’s pipeline templates (a new admin catalog, seeded with Node, Python and a bare skeleton, editable like project templates) and commit it to the branch — or edit the one there — without a chat, and the repository’s pipeline variables and each deployment environment’s, each set edited as one text box — KEY=value a line, as a .env, with “secret” in front of a secured one — and applied as the difference. None of this is a chat tool: a chat can commit the YAML and start or stop runs, but the switch and the variables are set on the page, by a person, and a secured value is never shown again. The Bitbucket connector gains a “Set pipeline variables” checkbox for it.',
      },
      {
        kind: 'added',
        title: 'A code project can run services beside its checkout',
        detail:
          'A chat in a code project can start a container — Postgres, Redis, a message broker — beside the checkout for the project’s tests, from the images the organization allows, and every command it runs then gets the service’s address and whatever it exports (a DATABASE_URL, say), over the project’s .env. The project page carries a Services card that opens the project’s own Services page: what is running, its address, every service’s logs in one tail that follows as they write, a Stop, and a form to start one yourself. Which images may run is the organization’s list, under Organization → Code services: a whole private registry, a namespace on one, or single public images by name, with the credential a private registry is pulled with sealed on the sandbox worker. Off unless the deployment turns it on.',
      },
      {
        kind: 'changed',
        title: 'Files in the code pane are coloured the same way',
        detail:
          'A file opened beside a code chat is coloured in the same palette as code quoted in a reply, in light and dark. On a phone, where the pane is a plain text area, the text is coloured now as well, as it is typed. More file types are recognised: Terraform, Protobuf, PowerShell modules, batch files, .properties, the .env variants and the common dotfiles.',
      },
      {
        kind: 'changed',
        title: 'Code in a reply is easier to read',
        detail:
          'A code block in a chat now names its language in a header, with Copy always beside it, and colours more of the code: keys apart from values in JSON and YAML, types apart from keywords in SQL and TypeScript, operators and punctuation set back. Blocks fenced as postgres, psql, mysql, env, ps1 or a Dockerfile colour too, where they were plain before, and a tool call’s input and its JSON result are coloured the same way.',
      },
      {
        kind: 'added',
        title: 'Jira Administration, for Jira admins',
        detail:
          'A new connection on the Connectors page, separate from Jira. Once connected, the assistant can say what you can administer, list custom fields and show a field’s contexts and options, lay out how a space is configured — its schemes, which of them other spaces share, and who holds each role — and read your Plans. An organization admin sets it up under Connector setup and can limit it to Jira admins.',
      },
      {
        kind: 'added',
        title: 'Change a field’s options, after you review it',
        detail:
          'Ask the assistant — or have an agent — add, rename, disable or reorder the options of a Jira select field, and it proposes the change instead of making it. Nothing reaches Jira until you open the proposal’s review page and apply it, on your own Jira Administration connection. Renkei checks the field again first and stops at anything that has changed since; nothing is ever deleted. Proposals wait under Jira admin changes, linked from the Jira Administration card, for a day.',
      },
      {
        kind: 'added',
        title: 'Jira space templates, and new spaces from them',
        detail:
          'Save how a Jira space is set up — its schemes, default assignee, category and the groups in each role — as a template your Jira admins share, and check any space against one to see where it has drifted. Ask for a new space from a template, or like an existing space, and it is proposed for your review: the page lists every scheme it will run on and labels each access change, and nothing is created in Jira until you apply it. Templates are listed under Space templates, next to the proposed changes on the Jira Administration card.',
      },
      {
        kind: 'added',
        title: 'Components and versions for new spaces',
        detail:
          'A space template keeps the space’s components too, and a new space from a template — or like another space — gets them, with any more components and the first versions you name for it. Checking a space against its template now covers its components.',
      },
      {
        kind: 'added',
        title: 'A field on a space’s screens, after you review it',
        detail:
          'Ask for a field on a Jira space — a new one, or one you already have — and it is proposed for your review: Renkei uses a field of the same name and type rather than making a second, gives the space options of its own, and puts the field on each screen the space uses. When another space shows one of those screens too, the proposal names that space and waits for your say-so, and the review page says it again. Nothing changes in Jira until you apply it. This and a new space’s components take a new box on the Jira Administration connection, “Space components, versions and screens”: reconnect with it ticked once an organization admin allows it under Connector setup.',
      },
      {
        kind: 'fixed',
        title: 'The Connectors page loads for people connected to Jira',
        detail:
          'Anyone with Jira connected got “This page couldn’t load” on Connectors. The page shows again, Disconnect Jira included.',
      },
      {
        kind: 'fixed',
        title: 'Creating a Jira version or component',
        detail:
          'Asking for a new release version or component in a Jira project now goes to the addresses Jira documents for creating them. A version can be marked released as it is made, and a component lead can be named by email.',
      },
      {
        kind: 'fixed',
        title: 'The sprint summary includes unassigned work',
        detail:
          'Issues in the current sprint that nobody had picked up were missing from the sprint and daily summaries. They are listed now, marked unassigned.',
      },
    ],
  },
  {
    date: '2026-09-19',
    heading: 'Voice conversations: speak and listen',
    entries: [
      {
        kind: 'added',
        title: 'A voice conversation says what it is doing',
        detail:
          'While a reply is worked out, voice mode no longer goes quiet. The assistant says what it is about to do before it does it — “Looking for a slot with Priya and Marcus on Thursday” — the same line shows under the wave, a lookup it did not introduce is announced anyway, and a long silence gets a “still working on it”. Replies in a voice conversation are written to be heard: short sentences, no tables or lists unless asked.',
      },
      {
        kind: 'added',
        title: 'Allow or deny by voice',
        detail:
          'When a chat in a voice conversation needs permission to act, the ask is spoken and shown with its three buttons. Say “allow”, “always allow” or “deny” — or press one — and the reply carries on. Speaking while the ask is open no longer cancels the reply.',
      },
      {
        kind: 'added',
        title: 'Voice on the usage pages',
        detail:
          'My usage now shows how much has been read aloud to you and how long you have spoken to the chat over the period. Organization usage shows the same for the whole organization or one person, with two new leaderboards: who is read to the most, and who talks to the chat the most.',
      },
      {
        kind: 'fixed',
        title: 'A reply is read as one voice, not sentence by sentence',
        detail:
          'The sound no longer stops and starts between the sentences of a reply: each is fetched and prepared ahead and joined to the last with a natural sentence break, and the speaker stays open for the whole reply and the whole of a voice conversation. Only a sentence the speech service has not delivered yet leaves a gap.',
      },
      {
        kind: 'added',
        title: 'Pause a reply being read',
        detail:
          'Under a reply, Listen becomes Pause while it is read and a Stop appears beside it. Pause holds the reading where it is; Resume carries on from the same word.',
      },
      {
        kind: 'changed',
        title: 'A Bluetooth headset keeps its stereo profile more often',
        detail:
          'Turning off “Cancel echo on this device” now turns off the browser’s noise suppression and automatic gain as well, since any one of them makes a headset switch to its hands-free profile, and on iPhone and iPad the page tells the system it is only playing back except while the microphone is actually open. In a voice conversation the microphone is now open only when it can be used: between Talk and Done with press-to-talk, and — with echo cancellation off — only while the assistant is neither thinking nor speaking, so the reply plays in stereo; Stop brings the microphone back at once. The speaker menu can also choose which microphone and, where the browser allows, which speaker this device uses.',
      },
      {
        kind: 'changed',
        title: 'A voice conversation waits longer before it answers',
        detail:
          'Pausing to find the next word no longer sends what you had said so far: the microphone now waits about a second and a half of silence before it takes a sentence as finished. Dictation waits the same.',
      },
      {
        kind: 'added',
        title: 'Press to talk in a voice conversation',
        detail:
          'A new Voice preference makes the conversation a walkie-talkie: press Talk, say what you want, press Done — or the space bar for either — and nothing is sent while you think. Ten seconds of silence ends a recording on its own, and pressing Talk over a reply interrupts it. Off by default.',
      },
      {
        kind: 'fixed',
        title: 'The first word of a reply is no longer cut off',
        detail:
          'On a Bluetooth speaker or headset, the short silence while the next sentence of a reply was fetched could send the device to sleep, and the start of the sentence was lost to it waking up. The speaker is now kept open between sentences, and for the whole of a voice conversation.',
      },
      {
        kind: 'fixed',
        title: 'Web search reaches chats once an admin switches it on',
        detail:
          'After an admin set up the web-search connector, it was missing from the Tools picker and from Default tools in Preferences for hours, and a chat could not search the web even when asked to. It now appears for everyone as soon as it is saved — including people who have not linked any connector of their own.',
      },
    ],
  },
  {
    date: '2026-09-18',
    heading: 'A chat asks before it acts',
    entries: [
      {
        kind: 'added',
        title: 'A chat pauses before it changes something',
        detail:
          'When a chat is about to create a Jira issue, send a WebEx message, write a memory note, save a file or push a commit, it stops and asks. The ask appears in the thread where the reply paused — Allow once, Always allow or Deny — and a notification reaches you if you are not looking. Deny, or leave it an hour, and the assistant says what it was going to do instead of doing it. Stop still cancels the turn, and the ask is still there after a reload.',
      },
      {
        kind: 'added',
        title: 'Decide per tool what a chat may do',
        detail:
          'Preferences now lists every tool that acts on your behalf, folded by connector, with three answers for each: Ask, Allow or Block. Set a whole connector at once, or one tool before it has ever been called. A blocked tool is withheld from the model entirely, and an “Always allow” you gave from a chat shows up here where it can be taken back.',
      },
      {
        kind: 'changed',
        title: 'A system notification opens what it is about',
        detail:
          'Clicking a notification now marks it read and takes you to the thing itself — the issue in Jira, the space in WebEx — or to its place in Renkei when the new “open in the source application” preference is off. A browser push opens the source beside your Renkei tab rather than over it; a push about a chat opens the chat.',
      },
    ],
  },
  {
    date: '2026-09-18',
    heading: 'WebEx notes that show as unread',
    entries: [
      {
        kind: 'added',
        title: 'A WebEx bot that leaves you notes',
        detail:
          'Your organization can add a WebEx bot under Connector setup. With one, every note Renkei leaves you — a digest, a reminder, an agent saying what it did — arrives as a direct message from the bot, so WebEx shows it unread and notifies you. A note posted to your own "Note to Self" space is yours, which is why WebEx has always shown those as already read; without a bot, notes still go there.',
      },
    ],
  },
  {
    date: '2026-09-18',
    heading: 'Voice',
    entries: [
      {
        kind: 'added',
        title: 'Replies read aloud',
        detail:
          'When your organization has set up a speech service, a speaker button in the chat reads each reply as it arrives — turn it on for every chat, or press Listen under any one reply. Pick the voice, the pace and the language under Preferences or from the speaker menu itself.',
      },
      {
        kind: 'added',
        title: 'Voice conversations',
        detail:
          'Start a voice conversation from the speaker menu and talk instead of typing: each thing you say is sent as a message, the reply is read back to you, and speaking over it stops it so you can steer. Works in any chat, including chats inside projects and code projects, and the chat keeps the whole conversation in writing.',
      },
      {
        kind: 'added',
        title: 'Dictate into the box',
        detail:
          'A microphone beside the message box turns what you say into text there — pause, and your words appear to read over, fix and send like anything typed. The lighter way to talk to the chat when you do not want the full-screen conversation.',
      },
      {
        kind: 'added',
        title: 'A wave that moves with the voice',
        detail:
          'In a voice conversation the voice is drawn as a wave in a soft glow that swells with your microphone while you talk and with the speaker while the assistant does; it drifts gently when there is nothing to hear. The assistant and you each have your own colour — a rainbow and emerald to start; pick either, or one hue, from the speaker menu or under Preferences.',
      },
      {
        kind: 'added',
        title: 'Voice under Connector setup',
        detail:
          'Administrators configure the speech service — a region or custom endpoint, a key, a default voice and language — under Connector setup, and can test it from there. Until it is configured and enabled, nothing about voice is shown to anyone.',
      },
    ],
  },
  {
    date: '2026-09-18',
    heading: 'Chats, found and read more easily',
    entries: [
      {
        kind: 'added',
        title: 'Search chats by what was said',
        detail:
          'The sidebar’s search box used to match only titles and project names. It now also finds chats by a phrase in your messages or the replies, and shows a snippet around the match under the chat’s title. Tool calls, tool results and thinking are never searched.',
      },
      {
        kind: 'changed',
        title: 'Tables read as cards on a phone',
        detail:
          'A table in a reply with more than a couple of columns was squeezed until keys and dates wrapped one character per line. On a narrow screen each row is now a card of “Header: value” lines; wider screens keep the table.',
      },
      {
        kind: 'added',
        title: 'Copy a table out of a reply as a table',
        detail:
          'Selecting part of a reply that includes a table and copying it now puts a Markdown table on the clipboard — column names included, even for a partial selection or the phone’s card layout — ready to paste into Jira, Confluence or another chat.',
      },
      {
        kind: 'changed',
        title: 'A new chat exists before you type',
        detail:
          '“+ New” now opens a chat straight away, so the first Send is an ordinary message: no reload of the thread mid-reply, and nothing typed or queued is lost. An empty chat stays out of the sidebar until its first message, and one left empty is cleaned up a day later.',
      },
      {
        kind: 'added',
        title: 'New chat from the “⋯” menu, and Clear search',
        detail:
          'A chat’s overflow menu now offers New chat, landing in the same project when the chat has one. The sidebar’s filter menu gains Clear search whenever the search box has text.',
      },
    ],
  },
  {
    date: '2026-09-18',
    entries: [
      {
        kind: 'fixed',
        title: 'No more flash of the app before the sign-in page',
        detail:
          'Opening any page while signed out — or with a session that had expired — could briefly show the menu and a loading skeleton before jumping to sign in. The check now happens before anything is sent, and you come back to the exact page you asked for, filters included.',
      },
      {
        kind: 'fixed',
        title: 'Service desk request types by name',
        detail:
          'Creating a service desk request, listing its components or asking for a request type’s fields with the type’s name — “Application Error” rather than its number — failed with a conversion error. A name now works everywhere a request type is asked for, and an unknown name is answered with the types the desk offers.',
      },
      {
        kind: 'fixed',
        title: 'Agents see whole tool results',
        detail:
          'An agent step was handed each tool result cut off at about 8,000 characters with a bare “[truncated]” marker, so a long component list or a page of search results reached the model mid-item and looked complete. The cap is now the same generous one a chat uses, and when it does bite the marker says how much was cut and tells the model to narrow or page. The debug paste records how much of each result the model read.',
      },
    ],
  },
  {
    date: '2026-09-17',
    heading: 'Jira comments and search results',
    entries: [
      {
        kind: 'fixed',
        title: 'Jira comments arrive whole',
        detail:
          'Listing an issue’s comments clipped each one at 300 characters, so an incident timeline or a pasted log could be seen only up to its first paragraph. Comments now come through in full, with their exact timestamp and a mark when they were edited, and a long thread is paged rather than cut.',
      },
      {
        kind: 'added',
        title: 'Edit a Jira comment in place',
        detail:
          'Fixing a typo in a comment meant deleting it and posting again. A new Jira tool edits a comment where it is, keeps a service desk internal note internal, carries any visibility restriction across, and returns the previous text so the edit can be undone.',
      },
      {
        kind: 'fixed',
        title: 'Extra fields on a Jira search read as text',
        detail:
          'Asking a Jira search for an extra field such as the description returned the head of Jira’s raw document tree, cut at 500 characters. Extra fields now render as Markdown, whole, the way an issue’s own page already did.',
      },
    ],
  },
  {
    date: '2026-09-17',
    entries: [
      {
        kind: 'added',
        title: 'Ask for a Jira issue’s change history',
        detail:
          'A new Jira read tool lists every change on an issue — status, assignee, priority, sprint, estimates, custom fields — with when it happened and who made it. Narrow it to one field or a date range, and ask for the newest changes first.',
      },
    ],
  },
  {
    date: '2026-09-17',
    heading: 'Organization usage, per person',
    entries: [
      {
        kind: 'added',
        title: 'See one person’s usage on Organization usage',
        detail:
          'Pick a person to scope the whole page to them: their tokens by surface and by model, agent runs, tool calls, the trend over time, their top agents and tools — and, in place of the active-user rate, how many days of the period they were active, drawn as a small calendar of shaded squares. The top-users list keeps the top five and shows where the chosen person ranks below them.',
      },
      {
        kind: 'added',
        title: 'Today and yesterday on Organization usage',
        detail: 'Two more periods beside 7, 30 and 90 days. Either draws the day by the hour.',
      },
      {
        kind: 'added',
        title: 'Tokens by model on Organization usage',
        detail:
          'Which models the spend went to over the period, with each one’s share and call count — org-wide, or for the chosen person.',
      },
      {
        kind: 'changed',
        title: 'People has become Access, and Organization usage',
        detail:
          'Who is connected to what is now the Access page: one table of every person and the connectors they hold, with the disconnect button on the row. What else the People page said about someone — their groups and the agents they own — sits above that person’s usage when they are picked on Organization usage. The People page and its per-person pages are gone; the old Grants link lands on Access.',
      },
    ],
  },
  {
    date: '2026-09-17',
    heading: 'Knowledge search',
    entries: [
      {
        kind: 'fixed',
        title: 'Searching several sources no longer loses the good matches',
        detail:
          'A search across every source, or across a quiet one and a noisy one, could return poor hits or nothing while the same query against the quiet source alone found strong matches. The index is now searched more widely before the source and date filters apply, so the close match is found wherever it sits. Applies to the search page and to agents and chats searching knowledge alike.',
      },
      {
        kind: 'changed',
        title: 'The search page fits a phone',
        detail:
          'The controls sit in three rows — the query, then period and limit, then sources — instead of one row that wrapped unpredictably. The query-syntax help is behind an (i) button, shown on hover or a tap. The “N withheld” counts under the results are gone.',
      },
      {
        kind: 'fixed',
        title: 'Rename, move, share and delete dialogs from the chat list work again',
        detail:
          'On a desktop the dialog opened from a chat row’s “⋯” menu looked see-through and could not be clicked; on an iPhone it was clipped to the width of the drawer. The dialogs now open over the whole page.',
      },
    ],
  },
  {
    date: '2026-09-16',
    entries: [
      {
        kind: 'added',
        title: 'Copy a reply',
        detail:
          'A Copy button under each assistant reply puts just its prose on the clipboard — no thinking, no tool calls — the way code blocks could already be copied.',
      },
      {
        kind: 'added',
        title: 'Told when a chat or agent is shared with you',
        detail:
          'Two new notifications, on by default in the app: someone sharing a chat with you, and someone sharing an agent. Under Notifications you can also turn on a desktop push when a reply lands in one of your chats while no Renkei tab is in front.',
      },
      {
        kind: 'fixed',
        title: 'Approval and question cards now reach the notification feed',
        detail:
          'An agent asking for approval or asking a question only ever sent email or WebEx, though the preferences page promised “Always” in the App column. Both now appear in the in-app feed and can push, as the page said.',
      },
      {
        kind: 'changed',
        title: 'Knowledge search is faster and never hangs',
        detail:
          'Semantic search now hits an index instead of scanning every chunk, many more searches can run at once, and a search stuck behind a queue gives up after ten seconds with a clear failure rather than waiting indefinitely.',
      },
      {
        kind: 'fixed',
        title: 'The Code page recognizes a full Bitbucket connection',
        detail:
          'With every Bitbucket permission approved, the Code page could still say the connection lacked repository, branch and pull request access and refuse to create a code project, while the Connectors page showed it connected. Bitbucket reports its scopes in its own vocabulary; the Code page now reads them the way the rest of the app does.',
      },
      {
        kind: 'changed',
        title: 'Colleagues looked up in the live directory, several at once',
        detail:
          'The directory tool takes a list of names or addresses in one call, so finding a few people no longer costs a call each. A chat also prefers the directory over indexed documents or messages for someone’s profile or contact details, and prefers a live tool over knowledge search for anything very recent.',
      },
    ],
  },
  {
    date: '2026-09-16',
    entries: [
      {
        kind: 'added',
        title: 'Agents can render documents too',
        detail:
          'A code chat could already turn Markdown into a Word document or PDF, headings into a slide deck, or a table into a spreadsheet. Any agent step can now do the same on its own, staging the file in the sandbox for another connector — SharePoint, OneDrive, a Jira attachment, a network share, OnBase — to pick up and send on.',
      },
      {
        kind: 'changed',
        title: 'Remembering is its own step, not a side effect',
        detail:
          'A step used to attach a memory note to the same call that declared it had succeeded, failed or was skipped, so a routine outcome could quietly leave a note behind. Remembering is now a separate, free tool call a step makes only when it means to — an agent that must not repeat itself across runs now needs to say so and remember the fact explicitly.',
      },
      {
        kind: 'fixed',
        title: 'Long text on an agent’s page no longer breaks the layout',
        detail:
          'A memory entry, an Improve finding, or a trigger’s last error message with nothing to break on — a long id, URL or path — could overflow its box and push the page out of shape. These now wrap like everything else.',
      },
    ],
  },
  {
    date: '2026-09-15',
    heading: 'Mirth Connect joins the connectors',
    entries: [
      {
        kind: 'added',
        title: 'Connect with your own Mirth account, per server',
        detail:
          'An organization registers any number of Mirth Connect instances — dev, test, prod, one per site — and each person connects their own Mirth username and password to whichever they use, from the Connectors page. The credential is checked against the live server before it is stored, so a wrong password fails immediately rather than later.',
      },
      {
        kind: 'added',
        title: 'Permissions you actually recognize',
        detail:
          'Instead of one read/act/destructive ladder, pick permissions by area — channels, messages, alerts, code templates, users, events, server — with Read only, Operate, Develop and Everything presets to start from. Mirth’s own server-side roles still have the final say.',
      },
      {
        kind: 'added',
        title: 'Deleting, purging or restoring asks first',
        detail:
          'Deleting a channel, purging messages, deleting an alert, restoring the server and similar irreversible actions always show a preview card to confirm, whatever permissions are granted.',
      },
      {
        kind: 'added',
        title: 'Most of the Mirth REST API, reachable by name',
        detail:
          'Channels, messages, alerts, code templates, users, the event log and server configuration — hand-written tools for the everyday ones and generated tools covering the rest of Mirth’s roughly two hundred routes. Say a channel, alert or code template by name, or “prod” for an instance, and Renkei resolves it; replies naming an id show its name too.',
      },
    ],
  },
  {
    date: '2026-09-15',
    heading: 'Long chats keep going',
    entries: [
      {
        kind: 'added',
        title: 'A long chat compacts itself',
        detail:
          'Once a chat’s history grows past a size the model can comfortably hold, Renkei folds everything but the most recent messages into one rolling summary — identifiers, file paths, commands and their outcomes, decisions, open items — and keeps going instead of failing or degrading. It happens on its own before a turn would overflow, the model can call it itself, or you can ask directly: type /compact, or pick “Compact this conversation” from the / menu. A card shows the fold in progress, and a small marker stays once it is done.',
      },
      {
        kind: 'added',
        title: 'Send your next message while one is still running',
        detail:
          'Sending used to be blocked until the current reply finished. It now queues instead — shown in the composer, each item removable on its own or all at once — and the moment the running turn ends, the next queued message goes out with no click needed.',
      },
    ],
  },
  {
    date: '2026-09-15',
    entries: [
      {
        kind: 'fixed',
        title: 'A connected Bitbucket account could end up with no tools',
        detail:
          'Renkei trusts a connection’s scopes by matching the ones it requested against the ones the provider reports as granted — but Bitbucket reports granted scopes under a vocabulary that shares nothing with the names Renkei requests, so the match came back empty and a perfectly healthy connection could silently offer no Bitbucket tools at all. A connection is now trusted as granted unless at least one recognized name comes back, the same rule already used for providers that cannot narrow scopes at consent. Its label on the Connectors page also read as the raw id “atlassian-bitbucket” rather than “Bitbucket”; both are fixed together.',
      },
      {
        kind: 'fixed',
        title: 'A stuck tool call no longer hangs the whole reply',
        detail:
          'A code chat’s own sandbox and file tools had no timeout of their own, so one that hung kept the whole turn waiting forever; it now times out on the same budget every other tool call gets, and the turn moves on. A reply cut off mid tool call — by an error, a timeout, or Stop — now shows the arguments that had actually streamed in rather than an empty call.',
      },
      {
        kind: 'fixed',
        title: 'Long unbroken text no longer overflows chat, cards or logs',
        detail:
          'A URL, token or hash with nowhere to break could spill out of its bubble, card or panel instead of wrapping. Chat messages, cards, memory and library views, an agent’s run-live view, and the logs viewer now all wrap it in place.',
      },
      {
        kind: 'changed',
        title: 'Code projects require a working Bitbucket connection',
        detail:
          'A project could be created without the Bitbucket scopes the feature actually needs, and only fail once a chat tried to clone, push or open a pull request. Creating one now checks your connection first and names exactly which Connectors-page boxes to tick; inside a code project’s chat, Bitbucket can no longer be switched off.',
      },
    ],
  },
  {
    date: '2026-09-14',
    heading: 'Sandbox reliability across restarts and replicas',
    entries: [
      {
        kind: 'fixed',
        title: 'A dropped sandbox checkout no longer ends the chat',
        detail:
          'If the sandbox’s checkout of your repository went missing mid-turn — swept from disk, the sandbox restarted, a replica lost track of it — every code tool call failed and the chat was stuck. Tools now re-clone the checkout, or adopt a fresher one another chat already made, and run the same call again in it, saying so in the reply; past two recoveries in one turn they stop and say to report it rather than loop. A new code_clone tool lets the assistant check and recover the checkout on demand.',
      },
      {
        kind: 'fixed',
        title: 'Browser tool sessions survive a restart or a different replica',
        detail:
          'The browser tool’s cookies, current page and element references lived only in the memory of whichever sandbox replica handled the call — a later call landing on a different replica, or a restart, meant starting the browser task over with no explanation. Sessions are now saved, encrypted, to the shared sandbox disk after every action and picked up by whichever replica runs next; typed secrets are still never saved this way.',
      },
      {
        kind: 'fixed',
        title: 'An unlocked secret stays unlocked across a restart',
        detail:
          'Unlocking a passphrase-protected browser secret only unlocked it on the sandbox replica handling that call — a later call on a different replica, or a worker restart, found it locked again well within its own unlock window. The unlocked key is now written to the shared disk, sealed to its owner, for the rest of that window; locking it anywhere locks it everywhere.',
      },
      {
        kind: 'fixed',
        title: 'Fixed a permissions bug that could block a code chat from its own workspace',
        detail:
          'The sandbox creates each tenant’s workspace directory meant to be reachable but not listable; a safety measure elsewhere in the worker was silently sealing it further at creation, so a different caller’s process could fail to even reach its own subdirectory. The directory is now set to the permissions it was always meant to have.',
      },
    ],
  },
  {
    date: '2026-09-14',
    heading: 'Dark mode keeps up, and pages stop flashing blank',
    entries: [
      {
        kind: 'fixed',
        title: 'Dark mode applies immediately and stays in sync',
        detail:
          'Switching tenants, recovering from a hydration error, or reopening a backgrounded tab could leave the page in light styling regardless of your saved preference, and picking a theme in Preferences did not reach your other open tabs. The theme is now force-applied on every mount, tabs stay in sync with each other, and Auto re-checks the system theme whenever a tab regains focus or is restored, not only when it changes live.',
      },
      {
        kind: 'added',
        title: 'Loading skeletons instead of a blank page',
        detail:
          'Most pages under Admin, Agents, Chat, Code, Connectors, Files, Knowledge, Logs, Notifications and usage now show a placeholder while their data loads. A button that triggers a refresh — enabling an agent, running it now, cancelling a run — also stays in its busy state until the page’s data has actually updated, instead of looking clickable again before anything changed.',
      },
    ],
  },
  {
    date: '2026-09-14',
    heading: 'The sidebar grows up',
    entries: [
      {
        kind: 'added',
        title: 'Icons for every row in the menu',
        detail:
          'Home, Agents, Knowledge, Files, Chat, Projects, Code, Prompt libraries, Memory, Notifications, Preferences, Connectors, Batch jobs, My usage, Activity, Organization, About — each row in the left-hand menu now carries a small icon next to its label, not just text.',
      },
      {
        kind: 'changed',
        title: 'Chat rows are simpler, and code chats join the list',
        detail:
          'Rows no longer spell out a project name or owner underneath the title. A code project’s chats, previously visible only from the project’s own page, now appear in this same list alongside every other chat, marked with a small project indicator instead.',
      },
      {
        kind: 'fixed',
        title: 'Signed-out visitors no longer see a flash of the page first',
        detail:
          'Activity, Tools and My usage could render before the sign-in check that would redirect a signed-out visitor away had finished, showing a flash of the real page first. The check now runs before anything renders.',
      },
    ],
  },
  {
    date: '2026-09-14',
    heading: 'Organization usage, and your own',
    entries: [
      {
        kind: 'added',
        title: 'An Organization usage page for operators',
        detail:
          'Tenant-wide token spend broken down by surface — chat, chat projects, code projects, agents — who is using it, and leaderboards including which agents get the most done per thousand tokens.',
      },
      {
        kind: 'added',
        title: 'My usage gets the same breakdown',
        detail:
          'The token-by-surface chart and a most-efficient-agents leaderboard now sit on your own usage page too, scoped to your own agents.',
      },
    ],
  },
  {
    date: '2026-09-14',
    heading: 'Creating and naming repositories from Renkei',
    entries: [
      {
        kind: 'added',
        title: 'Create a brand-new Bitbucket repository from the project form',
        detail:
          'A new Code project used to need an existing repository, found by browsing or searching. “Create new” now makes an empty, private repository in the workspace and project you choose, right from the form, and uses it exactly like a browsed one from there.',
      },
      {
        kind: 'added',
        title: 'A code project takes its name from the repository',
        detail:
          'Naming a project used to be required and separate from picking its repository. The name now defaults to the repository’s own name and is optional to override; the project page’s title itself can be renamed in place with a double-click, or the pencil that appears on hover.',
      },
      {
        kind: 'fixed',
        title: 'New code projects could not list some Bitbucket workspaces',
        detail:
          'The project-creation form’s workspace browser called an older Bitbucket endpoint that a newer style of connected token gets refused for, even though the same account’s chat tools worked fine. Both now go through the same lookup, with the same fallback.',
      },
    ],
  },
  {
    date: '2026-09-14',
    heading: 'Notifications: read them all, and reach back further',
    entries: [
      {
        kind: 'added',
        title: 'Mark every notification as read at once',
        detail:
          'One button marks every unread notification, not just the ones currently loaded on the page.',
      },
      {
        kind: 'added',
        title: 'Load older notifications',
        detail:
          'The page used to show only the newest page with no way back. Scroll near the bottom and a “Show more” button pages backward, up to a hundred at a time.',
      },
      {
        kind: 'fixed',
        title: 'Every notification opens something',
        detail:
          'A saved note, a created card, or a run failure with no obvious link of its own used to be an unclickable dead card. It now opens the run it came from.',
      },
    ],
  },
  {
    date: '2026-09-14',
    heading: 'Code projects: a repository to work in',
    entries: [
      {
        kind: 'added',
        title: 'Code projects',
        detail:
          'Under Chat, a new Code page holds projects with a Bitbucket repository on them: pick the repository by browsing your workspaces and projects, or by searching by name, and every chat inside the project can read, search and edit the code, run its own tests and builds, commit, push, and open a pull request — with Jira and your other connectors beside it. Code chats run as long working sessions rather than under an ordinary chat’s limits.',
      },
      {
        kind: 'added',
        title: 'A .env the model never sees',
        detail:
          'Paste the repository’s .env when you make the project, or replace it later from the project page or the chat’s Environment button. Values are sealed on the sandbox and never shown again — not to you, not to the model; commands get them in their environment, and they are masked out of everything the model reads. Only the names are listed.',
      },
      {
        kind: 'added',
        title: 'The first chat clones the repository, and says so',
        detail:
          'Nothing is cloned when a project is made. The first message in a chat clones the repository into the sandbox with your own Bitbucket access, shown right under your message as “Cloning the repository…” and then “Cloned the repository” with the result. Before that the project page already shows the file tree and README straight from Bitbucket, with the branch the project points at.',
      },
      {
        kind: 'added',
        title: 'Every edit shows its diff',
        detail:
          'When the chat writes or edits a file, the call in the transcript opens to that file’s diff, side by side on a wide screen and stacked on a phone, with +added −deleted on the line. A Changes button in the chat’s title bar carries the checkout’s uncommitted totals and opens every diff with the context lines you want, and a button there asks the chat to commit, push and open a pull request.',
      },
      {
        kind: 'added',
        title: 'Add files to the repository from the chat',
        detail:
          'An Add files button in a code chat takes files you pick or drop and puts them in the repository’s checkout as untracked files the chat can read, use and commit.',
      },
      {
        kind: 'added',
        title: 'The chat can hand work to sub-agents',
        detail:
          'A code chat can give a self-contained task, with its own instructions, to a sub-agent that works in the same repository and reports back — for independent parts of a larger change, or an investigation that would flood the conversation. The chat you are talking to stays in charge of committing and pushing.',
      },
      {
        kind: 'added',
        title: 'A developer’s brief by default',
        detail:
          'A new code project starts with standing instructions — read the repository first, work test-first, keep changes small and complete, run the project’s own checks, keep the docs true, commit with clear messages — shown in the form and on the project page so you can change them before or after.',
      },
      {
        kind: 'changed',
        title: 'Git calls read as git',
        detail:
          'Commit, push, pull, clone, branch, merge and pull request calls in a chat carry their own names and glyphs in the transcript, and a diff is marked ±.',
      },
    ],
  },
  {
    date: '2026-09-14',
    heading: 'Connectors you choose, a theme you choose, and a few fixes',
    entries: [
      {
        kind: 'added',
        title: 'Your Connectors page shows what you use',
        detail:
          'The Connectors page lists the connectors you added or connected, and the rest sit behind “Add connector” — a search over what your organization offers, by name or by what you would type (“email”, “tickets”). Administrators set up connectors from a searchable catalog, one page per connector, and can limit a connector to people in named sign-in groups.',
      },
      {
        kind: 'added',
        title: 'Light, dark, or follow the system',
        detail:
          'Preferences gains an Appearance setting. The choice is remembered in the browser too, so a page never flashes the wrong theme while it loads.',
      },
      {
        kind: 'added',
        title: 'WebEx attachments can be staged and read',
        detail:
          'A WebEx message’s attachments can be pulled into your sandbox scratch space with your own access, so their text can be read and the file forwarded into Jira, OnBase or Confluence. Message lists now say when a message carries files.',
      },
      {
        kind: 'fixed',
        title: 'Jira update notifications link to the ticket',
        detail:
          'A notification for an issue the assistant updated rendered as plain text; it now opens the issue like the ones for created, commented and transitioned issues.',
      },
      {
        kind: 'fixed',
        title: 'WebEx room lists were cut at thirty',
        detail:
          'Listing rooms walks every page and can be searched by title, with a total and an offset for the next page, instead of showing the first thirty and no more.',
      },
      {
        kind: 'fixed',
        title: 'A new chat kept the tools you picked',
        detail:
          'Toggling the toolset before a chat’s first message was lost the moment the chat was created. It is kept now — and the assistant is nudged to look up a tool it has not been offered up front before asking you for something a lookup could supply.',
      },
      {
        kind: 'changed',
        title: 'Tool calls fold without boxes',
        detail:
          'Thinking and tool calls in a chat fold on a plain line with a chevron rather than a boxed card.',
      },
    ],
  },
  {
    date: '2026-09-14',
    heading: 'OnBase Administration: who can see what',
    entries: [
      {
        kind: 'added',
        title: 'Find OnBase users and user groups',
        detail:
          'New tools list user groups and users by name and id, show who is in a group and which groups a person belongs to, and answer "who may see this document type?" from either side — so a name like "Clinical Staff" is enough wherever OnBase wants a group id.',
      },
      {
        kind: 'added',
        title: 'Grant a document type to user groups',
        detail:
          'A document type nobody has been granted is invisible in every OnBase client and in OnBase Configuration, even though it exists and has an id. Grant it (or a document type group) to user groups by name; existing grants are read first and kept, so naming one group never revokes the others.',
      },
      {
        kind: 'changed',
        title: 'Creating a document type warns when nobody can see it',
        detail:
          'Creating a document type now takes user groups by name, and when none are given the answer says plainly that the document type will not show up for anyone until one is granted — instead of reporting a clean success.',
      },
      {
        kind: 'changed',
        title: 'OnBase ids come with their names',
        detail:
          'Every OnBase Administration record now carries the name beside each id it references — the document type group, disk group, file type, keyword type, user group or user — and people are shown with their real name and email where the account can read them. A reference to something that no longer exists says so instead of leaving a bare number.',
      },
      {
        kind: 'added',
        title: 'See your own OnBase rights',
        detail:
          'One tool shows the product rights, configuration rights and privileges the connected account holds — the first thing to check when OnBase refuses a change, or to see whether a licensed module such as Medical Records is enabled.',
      },
    ],
  },
  {
    date: '2026-09-14',
    entries: [
      {
        kind: 'added',
        title: 'Agent oversight as cards, with token spend per agent',
        detail:
          'Each agent is a card: on/off switch, owner, last run, runs and failures, tokens in with the cached part, tokens out — for the period you pick, now including Yesterday — and a sort puts the most expensive agents first instead of a click into each one. An org card above splits the total by model.',
      },
      {
        kind: 'added',
        title: 'An agent’s tokens broken down by model and by step',
        detail:
          'An agent’s usage is a stack of cards for the period you pick: overall, by model, and by step — numbered as the steps outline numbers them, with a model filter. Both the owner’s page and the admin view have it.',
      },
      {
        kind: 'changed',
        title: 'Token usage records which model was used',
        detail:
          'Every model call now records the provider and model it went to, so spend can be read against each model’s price rather than as one undifferentiated count. Usage recorded before this cannot be attributed and is shown as such.',
      },
      {
        kind: 'added',
        title: 'Cached prompt tokens shown on their own',
        detail:
          'How much of the input the model served from its prompt cache — billed at a fraction of the input price — now shows beside every tokens-in figure, on Agent oversight, on an agent’s usage and in the by-model split.',
      },
    ],
  },
  {
    date: '2026-09-09',
    entries: [
      {
        kind: 'added',
        title: 'The assistant remembers things about you',
        detail:
          'Outside a project, tell it to remember something and the note carries into every chat you have, not just this one. See what it has saved, add a note yourself, edit or forget one, under Memory in the sidebar next to Projects and Prompt libraries.',
      },
      {
        kind: 'added',
        title: 'The assistant can look back at your other chats',
        detail:
          'Ask about something from a different conversation and it can search your other chats by title and content, or open one and read it back. A project’s own chats keep their own separate memory and are never searched this way.',
      },
      {
        kind: 'added',
        title: 'Your agents can see what is remembered about you',
        detail:
          'An agent you run can read the same memory your chats keep about you — read-only: it can never add to it or erase it, only your own chats and the Memory page can do that.',
      },
    ],
  },
  {
    date: '2026-09-04',
    entries: [
      {
        kind: 'added',
        title: 'Resend or edit a message you sent',
        detail:
          'Under any of your messages in a chat: Resend sends it again as it was, Edit puts it back in the box to change first. Either way the replies after it are removed and the model answers afresh.',
      },
      {
        kind: 'added',
        title: 'An Artifacts button for the files the assistant produces',
        detail:
          'Whenever a tool the assistant used hands back a file — a screenshot, a rendered PDF, a download — it is kept with the chat. An Artifacts button in the chat’s title bar lists them, each ready to download.',
      },
      {
        kind: 'added',
        title: 'Set up file storage for the organization',
        detail:
          'Operators configure the Azure Blob Storage account that holds chat uploads and the files the assistant produces under Organization → Storage, with a connection test before saving. Without storage, the chat offers no uploads and the assistant is told not to produce files.',
      },
      {
        kind: 'added',
        title: 'Save or copy a produced file',
        detail:
          'Pick a file under Artifacts to download it, or copy it to a network share you have connected, written with your own credentials.',
      },
      {
        kind: 'added',
        title: 'Archive chats',
        detail:
          'Archive a chat from its row menu to tuck it away without deleting it. The funnel in the chat list’s search box chooses whether you see active chats, archived ones, or both; Unarchive restores one.',
      },
      {
        kind: 'changed',
        title: 'Your chats are always a click away',
        detail:
          'The chat list and its search now sit in the menu on every page, and each chat shows the project it belongs to underneath its name.',
      },
      {
        kind: 'changed',
        title: 'My usage counts your chats',
        detail:
          'Tokens spent in the chat were already part of your totals; the Tokens card now says how many of them the chat accounted for.',
      },
      {
        kind: 'changed',
        title: 'Chat picks up where you left off',
        detail:
          'Chat in the menu opens your most recent chat; the “+ New” beside it starts a fresh one. With no chats yet, Chat starts a new one.',
      },
      {
        kind: 'fixed',
        title: 'Fields no longer zoom the page on a phone',
        detail:
          'Tapping into a search box, a form field or the chat’s message box on an iPhone used to zoom the whole page in and leave it there. Every field is now set at a size the phone does not zoom for.',
      },
      {
        kind: 'fixed',
        title: 'The chat’s message box stays above the keyboard',
        detail:
          'On a phone the on-screen keyboard used to cover the message box and the end of the conversation. The chat now shrinks to the space above the keys, so what you are typing and the latest reply stay in view.',
      },
    ],
  },
  {
    date: '2026-09-04',
    heading: "Chat with your organization's models",
    entries: [
      {
        kind: 'added',
        title: 'A chat, under "Chat" in the menu',
        detail:
          "Talk to the models your organization has configured, with your own tool access: the model's reply streams in as it is written, its reasoning and every tool call it makes show up inline, and you can stop it mid-answer. Chats are kept, grouped by day in the menu, and can be renamed, archived or deleted. Switch models at any point in a conversation.",
      },
      {
        kind: 'added',
        title: 'Files in chats',
        detail:
          'Drop, paste or pick files into a message. The model reads documents, spreadsheets and PDFs, and can stage a file into your sandbox to work on it. Files can be downloaded back from the chat at any time.',
      },
      {
        kind: 'added',
        title: 'Projects: shared context across chats',
        detail:
          'A project holds instructions, files and a memory that every chat inside it sees, and its members each chat with that same context. Share a project with named people as viewers or editors, or publish it to the whole organization. Move an existing chat into a project (or back out) whenever you like.',
      },
      {
        kind: 'added',
        title: 'Prompt libraries',
        detail:
          'Save the prompts you keep retyping into a library, share it with named people or the whole organization, and insert any prompt into a chat by typing "/" in an empty message box.',
      },
      {
        kind: 'added',
        title: 'Share a chat read-only',
        detail:
          'Share a chat with named people the way you share an agent. They can read it and watch it live, but only you can continue it.',
      },
      {
        kind: 'added',
        title: 'Choose which tools a chat may use',
        detail:
          'Each chat starts with a small core (knowledge search and the sandbox) and you switch other connectors on per chat or per project. Everything a chat does with a tool is done as you, under the same limits and logging as any other tool call.',
      },
      {
        kind: 'added',
        title: 'A retention window for chats',
        detail:
          'Admins can set how many days chats are kept (Settings). The default keeps them until deleted.',
      },
    ],
  },
  {
    date: '2026-09-04',
    heading: 'OnBase Administration joins the connectors',
    entries: [
      {
        kind: 'added',
        title: 'Create and configure document types and keyword types',
        detail:
          'New tools create document types, keyword types, and the groups they belong to, and change which keywords a document type has — reading current values first and merging your change in, so naming one keyword to update never erases the others.',
      },
      {
        kind: 'added',
        title: 'A configuration change history',
        detail:
          'See who changed what and when — a document type renamed, a keyword type’s settings adjusted — filterable by item, person, or date.',
      },
      {
        kind: 'added',
        title: 'Connect with your own OnBase Administration account',
        detail:
          'A separate connection from OnBase document access above, on its own card under Hyland: sign in on your organization’s identity provider and every configuration change is made as you. Connecting one does not connect the other.',
      },
      {
        kind: 'added',
        title: 'OnBase Administration setup for administrators',
        detail:
          'Operators register a second Hyland client for configuration access, alongside the one for documents, with the same connection test before saving.',
      },
    ],
  },
  {
    date: '2026-09-03',
    heading: 'Getting unstuck',
    entries: [
      {
        kind: 'added',
        title: 'Force-halt a run that will not respond to Cancel',
        detail:
          "Admin oversight of a run is normally read-only, but a run whose worker has genuinely wedged — not even a container restart frees it — can now be force-halted from the run's admin page. It ends the run immediately and clears its queued work, even while that work still looks like it is being processed.",
      },
      {
        kind: 'fixed',
        title: 'A canceled run no longer shows a step stuck on "Running"',
        detail:
          "If a run's worker crashed mid-step and the run was then canceled before anything ever resumed it, that step could stay marked Running forever even though the run itself had ended. It is now closed out and marked canceled along with the run, so its record shows what actually happened instead of a step frozen in place.",
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Your usage, and agents that learn from their failures',
    entries: [
      {
        kind: 'added',
        title: 'A "My usage" page',
        detail:
          'One place for everything done as you: tokens your agents spend, how many runs they made and how many failed, and every tool call under your account. Pick a window from a week to a year and see the trend for tokens, runs, or tool calls in your own timezone, with a per-agent breakdown and tokens per run.',
      },
      {
        kind: 'added',
        title: 'Every run and every model call is recorded, not just counted',
        detail:
          'Renkei now keeps a timestamped record of each agent run (its outcome, what it cost, and on failure which step it stopped at and why) and of each model call\'s token use, kept for a year by default. "My usage" lists the failures that keep recurring — the same agent stopping at the same step for the same reason — and links you to the fix.',
      },
      {
        kind: 'added',
        title: 'Improve an agent with your org’s model',
        detail:
          'On an agent you own, "Improve" asks the org’s model to read the agent’s recent failures and token spend and report what to change — for accuracy, reliability, and cost. "Draft these fixes" turns the report into a revision the builder offers you to review; nothing changes until you save it.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'WebEx deep linking and desktop notifications',
    entries: [
      {
        kind: 'added',
        title: 'Click notifications to open WebEx messages and receipts',
        detail:
          'Desktop notifications for WebEx actions now use webexteams:// deep links that open the message or receipt directly in WebEx when clicked.',
      },
      {
        kind: 'fixed',
        title: 'Card headers wrap long titles on narrow screens',
        detail:
          'Agent and organization card headers no longer collapse when titles are long on mobile or narrow viewports.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Smarter schedules: time windows and recurrence',
    entries: [
      {
        kind: 'added',
        title: 'Schedules can limit hourly rules to specific times',
        detail:
          'A rule that fires every hour can now be constrained to active hours \u2014 "every hour, but only 8am to 6pm" \u2014 with support for split days (e.g. overnight windows as two entries). Schedules with an explicit time like "daily at 3pm" are unaffected. Works for both agent triggers and batch-job schedules.',
      },
      {
        kind: 'added',
        title: 'Batch jobs can run on a schedule',
        detail:
          'Set a batch job to repeat daily, weekly, monthly or on custom rules, the same way agents do. Schedules are managed from a dedicated page where you can edit, view run history and clone existing schedules.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Document processing with Mistral OCR',
    entries: [
      {
        kind: 'added',
        title: 'Extract text from images and PDFs',
        detail:
          'Batch jobs can now run the Mistral OCR pipeline to turn documents into searchable text. Admins configure the OCR service on the connectors page; the pipeline appears as a batch-job source and can be scheduled to run on a recurring basis.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Run a scheduled agent without waiting',
    entries: [
      {
        kind: 'added',
        title: 'Start a scheduled agent now, from chat',
        detail:
          'Your MCP client can bring a scheduled agent\u2019s next run forward with agent_run_now, instead of editing the schedule to make it fire. It only applies to an agent that is on and has a schedule switched on \u2014 anything else comes back saying which of the two is missing \u2014 and the schedule itself is untouched, so the next run still happens at its own time.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Agent knowledge you chose',
    entries: [
      {
        kind: 'fixed',
        title: 'Notes an agent files are no longer added to its own knowledge',
        detail:
          'A step that saved an organization note also, invisibly, added it to that agent’s permanent knowledge — so an agent doing its job slowly grew its own instructions with material nobody chose to put there. Saving a note is now just saving a note; agent knowledge is what you add on the agent’s Knowledge panel, or what it writes deliberately. Everything already there is left alone, and can be cleared below.',
      },
      {
        kind: 'changed',
        title: 'Runs get an index of the agent’s knowledge, not the ten newest notes',
        detail:
          'A run used to receive the ten most recently written notes, trimmed — so once an agent held more than ten, it silently saw whichever were newest rather than whichever were relevant, and had no way to know the rest existed. It now sees every note’s title up front (short notes in full) and reads the ones that look useful.',
      },
      {
        kind: 'added',
        title: 'Select and delete knowledge in bulk',
        detail:
          'Tick several notes and remove them together, or clear an agent’s knowledge entirely — the same two-click confirmation as clearing its memory. Long identifiers in a note now wrap inside their card instead of spilling out of it.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Editing an agent from outside the builder',
    entries: [
      {
        kind: 'fixed',
        title: 'The builder respects your organization’s step limit',
        detail:
          'An organization can raise how many steps an agent may hold, but the builder still refused to save past twenty — it was checking against the built-in default instead of your setting, so the Update button stayed disabled on an agent the server would have accepted.',
      },
      {
        kind: 'added',
        title: 'Change one step without resending the whole agent',
        detail:
          'Editing an agent over MCP meant sending its entire definition back, every untouched step copied out word for word — so slipping one new step between two others risked quietly rewriting something else. There is now a patch tool that inserts, replaces, removes or moves individual steps, positioned as “after this one” or “before that one”, and applies all of the changes or none of them.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'OnBase stops spending licences it does not need',
    entries: [
      {
        kind: 'fixed',
        title: 'One OnBase session per person, not one per request',
        detail:
          'Every OnBase tool call opened a brand-new OnBase session and consumed a licence, so an agent reading ten documents held ten at once and released none for five minutes — on a busy day, enough to exhaust the pool and make perfectly good requests fail. Renkei now reuses your session across calls, and hands it back when it is finished.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Connected tools show up when you connect them',
    entries: [
      {
        kind: 'fixed',
        title: 'Newly connected tools no longer wait behind a stale list',
        detail:
          'Renkei told every client it would announce changes to its tool list, and then never announced any — so a client could reasonably hold the list it fetched on the day it connected, and a connector added afterwards stayed invisible to it. Renkei no longer makes that promise, and the version it reports now changes whenever your tools do.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Telling a step how hard to try',
    entries: [
      {
        kind: 'fixed',
        title: 'Number fields let you type the number you meant',
        detail:
          'Typing a negative offset into a date chip was close to impossible: clearing the field snapped it back to 0, which swallowed the minus sign, so “-3” came out as 3. Number fields now let you empty them while you type and settle on a valid value when you leave — and the browser’s stepper arrows, which crowded the smaller fields, are gone.',
      },
      {
        kind: 'changed',
        title: 'Tries are typed, not picked from a list',
        detail:
          'A step’s “give up after N tries” was a dropdown listing one option per allowed value, so an organization that raised the ceiling to 100 got a hundred-item list to scroll. It is now a number field.',
      },
      {
        kind: 'added',
        title: 'Steps can say which try they are on',
        detail:
          'Two new chips, “This try” and “Total tries”, read as 1 and 3 in an instruction — so a step can tell the agent “this is try 2 of 3, narrow the search this time” instead of repeating itself identically on every retry. They work in corrective guidance too, and the skills an agent calls now know when they are being retried.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Fewer round trips looking things up',
    entries: [
      {
        kind: 'changed',
        title: 'Look several field groups up in one go',
        detail:
          'Listing Jira fields took one filter per call, so an agent confirming a project’s schema — health, risk, story points — spent a call on each and could run out of budget before it had the whole picture. The lookup now takes a list of filters and reports the matches under each one. The full field list was always fetched and filtered locally anyway, so the extra filters cost nothing.',
      },
      {
        kind: 'changed',
        title: 'Look several people up in one go',
        detail:
          'Searching for Jira users took one name per call, so resolving a meeting’s attendees or a change’s reviewers cost a round trip each. The search now accepts a list of names and emails and reports the matches under each one — naming the people it could not find rather than quietly dropping them, and still answering with what it did find when a lookup fails partway.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Bitbucket joins the Atlassian connectors',
    entries: [
      {
        kind: 'added',
        title: 'Read your repositories and their history',
        detail:
          'Workspaces, projects, repositories, branches, tags, commits, diffs, file contents and full-text code search — everything needed to answer "what changed and where" without opening Bitbucket.',
      },
      {
        kind: 'added',
        title: 'Work pull requests end to end',
        detail:
          'List and read pull requests with their reviewers, build statuses and diffs; open, update, comment (inline on a line, or in a thread), approve, request changes, resolve threads, manage the task checklist, merge, and decline.',
      },
      {
        kind: 'added',
        title: 'Opening and merging ask you first',
        detail:
          'Creating a pull request, merging one, and starting a pipeline each come with a preview card: the details are laid out — branches, approvals, strategy — and nothing happens until you confirm on the card.',
      },
      {
        kind: 'added',
        title: 'Pipelines: watch, run, and stop',
        detail:
          'List runs, drill into a run’s steps, read a failing step’s log, start the default or a named custom pipeline on a branch or tag, and stop one mid-run.',
      },
      {
        kind: 'added',
        title: 'Branches and single-file commits',
        detail:
          'Create and delete branches, and commit a one-file change to a branch directly — enough for an agent to fix a typo or update a config without a clone.',
      },
      {
        kind: 'added',
        title: 'Projects and who can reach them',
        detail:
          'Create, rename and delete the projects repositories are filed under; list workspace members and see who holds what on a project or repository; grant and revoke per-repository access for members and groups. Project-level permission changes are the one thing Bitbucket refuses to integrations outright — the tools say so and point at the repository grant instead. All behind a separate administration capability, off by default.',
      },
      {
        kind: 'added',
        title: 'Connect with your own Bitbucket account',
        detail:
          'A fourth panel on the Atlassian card. Operators register a Bitbucket OAuth consumer under Connector setup; each person connects their own account and can narrow what Renkei uses — repositories, pull requests and pipelines each split into read and act.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Bigger agents, threaded WebEx replies',
    entries: [
      {
        kind: 'fixed',
        title: 'Drafting keeps up with a raised step limit',
        detail:
          'The organization setting can allow agents up to a hundred steps, but describing a change in prose still drafted against the old ceiling of twenty — an agent that had grown past it could not be revised that way at all. Drafting now offers and accepts exactly what saving will.',
      },
      {
        kind: 'added',
        title: 'WebEx agents know which thread a message belongs to',
        detail:
          'A message trigger now carries the thread root alongside the message id, so an agent can answer inside the thread it was spoken in — instead of posting a new top-level message next to it.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Service Management requests agents raise',
    entries: [
      {
        kind: 'fixed',
        title: 'Request descriptions keep their formatting',
        detail:
          'A description written in markdown was read by Jira as wiki markup, so every heading came out as a nested numbered list ("1. 1. Summary"). Descriptions on new Service Management requests now arrive as rich text and render as written — headings, lists and links intact.',
      },
      {
        kind: 'fixed',
        title: 'The reply confirms who a request was raised for',
        detail:
          'Creating a request on someone\'s behalf echoed back whatever reporter it was asked to set, even as a bare account id. The reply now reads the reporter Jira actually recorded, names them, and says "Reporter was not set" — naming who Jira left instead — on the occasions the value did not stick.',
      },
    ],
  },
  {
    date: '2026-09-02',
    heading: 'Hyland OnBase joins the connectors',
    entries: [
      {
        kind: 'added',
        title: 'Search and read your OnBase documents',
        detail:
          'Find documents by document type and keyword values — plain names like "Vendor" work, the tools translate them — or run the custom queries your OnBase admins have already saved. Read a document as text, get a download link for the original file, and see its keywords, notes and history.',
      },
      {
        kind: 'added',
        title: 'File documents into OnBase',
        detail:
          'Upload a file and archive it under a document type with keyword values, update the keywords on an existing document (only the fields you name change; everything else is preserved), add notes, and move a document to another type.',
      },
      {
        kind: 'added',
        title: 'Connect with your own OnBase account',
        detail:
          "Each person signs in on the organization's own Hyland identity provider from the Connectors page, and every tool acts with exactly that account's OnBase permissions — what OnBase would not show you, Renkei cannot either.",
      },
      {
        kind: 'added',
        title: 'OnBase setup for administrators',
        detail:
          "Operators enter the OnBase API server and identity provider on the connectors admin page, with a connection test that checks the values in the form before saving. A dedicated Renkei service reaches the OnBase servers inside the organization's network.",
      },
    ],
  },
  {
    date: '2026-08-26',
    entries: [
      {
        kind: 'changed',
        title: 'The step limit on an agent is now yours to set',
        detail:
          'How many steps one agent may hold was fixed at twenty. It is now an organization setting on the admin settings page, adjustable from one to a hundred. Checked when an agent is saved; agents already over a lowered limit keep running until they are next edited.',
      },
    ],
  },
  {
    date: '2026-08-26',
    heading: 'Narrowing what wakes a WebEx agent',
    entries: [
      {
        kind: 'added',
        title: 'A WebEx trigger can keep to direct messages, or keep them out',
        detail:
          'A trigger on posted messages can now watch only one-to-one conversations, only group spaces, or both — alongside the space, sender and keyword filters, and checked the same way, before the agent starts.',
      },
      {
        kind: 'added',
        title: 'Agents can wait for particular words in a WebEx message',
        detail:
          'List the keywords that should wake an agent, and choose whether any one of them is enough or all of them have to appear. Checked before the agent starts, so a message that does not match costs nothing.',
      },
      {
        kind: 'added',
        title: 'A WebEx trigger can leave out a space or a person',
        detail:
          '"Every space except this noisy one", or "anyone except the build bot" — exclusions sit alongside the existing "only these" lists and can be combined with them.',
      },
      {
        kind: 'changed',
        title: 'Activity says when a trigger filtered an event away',
        detail:
          'An event turned away by a trigger\'s own filters used to leave no trace, which made "why did my agent not run?" unanswerable. It is now recorded, so a filter doing its job is distinguishable from a filter that is wrong.',
      },
    ],
  },
  {
    date: '2026-08-26',
    heading: 'Searching your mail',
    entries: [
      {
        kind: 'fixed',
        title: 'Filtering mail by sender, flag or category works again',
        detail:
          'Every one of those searches came back as an error from Microsoft rather than results, unless a date range happened to be set as well. Bulk mail jobs that selected messages the same way were failing for the same reason, and are fixed with it.',
      },
      {
        kind: 'added',
        title: 'Mail can be filtered by who it was sent to',
        detail:
          'New To and Cc filters on the structured mail search and on bulk mail jobs. They are matched while scanning rather than by Exchange, which cannot filter on recipients, so pair them with a folder or date range when looking further back.',
      },
      {
        kind: 'fixed',
        title: 'A subject search stops dropping matches',
        detail:
          'When a page filled up, the remaining matches on that page were discarded and no later page could reach them. Every match found while scanning is now returned.',
      },
      {
        kind: 'changed',
        title: 'Microsoft errors say what was actually wrong',
        detail:
          'A rejected mail query reported only "Microsoft Graph answered 400". It now repeats the reason Microsoft gave.',
      },
    ],
  },
  {
    date: '2026-08-26',
    heading: 'Knowing what your agents did',
    entries: [
      {
        kind: 'added',
        title: 'Renkei tells you what your agents did',
        detail:
          'A ticket filed, an email sent, a page written, a meeting booked — each one arrives as a card in the corner while you work, and stays on a Notifications page with an unread count in the menu. Previously a finished run said only how many tools it called.',
      },
      {
        kind: 'added',
        title: 'Choose which of those you hear about',
        detail:
          'Preferences lists the real actions each application can take — created a page, declined an invitation, transitioned an issue — and you tick the ones worth interrupting you. Anything you switch off is never recorded, so turning it back on is not retroactive.',
      },
      {
        kind: 'changed',
        title: 'A notification opens the thing it is about',
        detail:
          'Clicking the card goes straight to the Jira issue, the email, the Confluence page or the meeting. Destructive actions carry no link, because there is nothing left to open.',
      },
      {
        kind: 'added',
        title: 'Notifications are kept for a set number of days',
        detail:
          'An organization setting, fourteen days by default. Older ones are swept away; the runs they came from are unaffected.',
      },
    ],
  },
  {
    date: '2026-08-26',
    heading: 'Deciding when an agent runs',
    entries: [
      {
        kind: 'added',
        title: 'Agents can be scoped to a space, a sender or a subject',
        detail:
          'An event trigger gains "Only run when…" — particular WebEx spaces, named senders, a sender domain, words in a subject. The check happens before the agent starts, so a filtered event costs nothing at all and no model is asked to judge it.',
      },
      {
        kind: 'changed',
        title: 'Describing a filter in prose keeps it',
        detail:
          'Saying "when Priya emails about invoices" used to produce an agent that ran on every email. The filter now survives into the draft.',
      },
      {
        kind: 'changed',
        title: 'The canvas says which steps call a model',
        detail:
          'Steps that run as fixed code carry a small chip in their corner. Most of a flow is code; the marker makes it obvious where the cost and the uncertainty actually are.',
      },
    ],
  },
  {
    date: '2026-08-26',
    heading: 'Jira components',
    entries: [
      {
        kind: 'fixed',
        title: 'Components land on Jira tickets',
        detail:
          'Asking for a component on a new or updated issue used to be dropped in silence — Jira refused the field, Renkei retried without it, and reported success on a ticket that had no component. Both create and update now set it, and a name the project does not have is reported back alongside the ones it does.',
      },
      {
        kind: 'added',
        title: 'Service Management requests can carry components too',
        detail:
          'And there is now a way to ask which components a given request type will accept, since a service desk form does not necessarily offer every component its project has.',
      },
    ],
  },
  {
    date: '2026-08-25',
    heading: 'UI consistency and silent failures',
    entries: [
      {
        kind: 'fixed',
        title: 'Agent failures name the step that stopped them',
        detail:
          'The failure line in Activity read `failed at step "{failedStep}"` — the placeholder itself, never a step name. It now names the step, and says so plainly on the rare occasion the step cannot be identified.',
      },
      {
        kind: 'fixed',
        title: 'Indexing says which documents it took in',
        detail:
          'SharePoint, OneDrive, Jira and Confluence sweeps reported a count and a location. They now name the documents, issues or pages — up to five, with a count of the rest.',
      },
      {
        kind: 'fixed',
        title: 'Malformed searches get an answer, not a Jira error',
        detail:
          "A JQL query with an unclosed bracket, or with ORDER BY inside one, came back as \"Expecting ')' but got 'ORDER'\" and a character offset. Renkei now names the problem and suggests the corrected query.",
      },
      {
        kind: 'changed',
        title: 'Connectors are laid out as a grid',
        detail:
          'Two across on a wide screen, each card wide enough for the products nested inside it, with the MCP endpoint URL on a full-width row above them rather than buried in the flow.',
      },
      {
        kind: 'changed',
        title: 'Back and Remove look the same everywhere',
        detail:
          'Going back is a chevron in the title on every page, and removing something is an icon-and-label button in the top right of the panel it belongs to.',
      },
      {
        kind: 'changed',
        title: 'Mail classification is no longer in the menu',
        detail:
          'The page still exists and still works — it is the only place to correct how your own mail was classified — but it needed no daily visit. The WebEx org-bot card is gone; the feature it described is retired.',
      },
    ],
  },
  {
    date: '2026-08-25',
    entries: [
      {
        kind: 'fixed',
        title: 'Preview cards work a second time',
        detail:
          'Cancelling a preview left every later preview of the same kind stuck showing the cancelled state, with no fields and no button.',
      },
      {
        kind: 'fixed',
        title: 'Preview cards shrink when they finish',
        detail:
          'An approved or cancelled card kept the height of the form it was no longer showing.',
      },
      {
        kind: 'added',
        title: 'A link to what was just made',
        detail:
          'Creating a ticket, event or message gives you a link straight to it from the card.',
      },
      {
        kind: 'added',
        title: 'Service Management tickets carry the portal link',
        detail: 'As well as the agent one, so a reporter gets a URL they can actually open.',
      },
      {
        kind: 'fixed',
        title: 'Mentions in Jira comments work',
        detail: 'Including the [~accountid:…] form, which used to post as literal text.',
      },
      {
        kind: 'changed',
        title: 'People can be named by email on any Jira field',
        detail:
          'Reporter, assignee or a custom user picker — Renkei resolves the account itself instead of reporting that it could not.',
      },
    ],
  },
  {
    date: '2026-08-24',
    heading: 'Email and calendar cleaning',
    entries: [
      {
        kind: 'added',
        title: 'Cleaning rules are yours to write',
        detail:
          'One mechanism — a TypeScript function per rule, edited in-product with autocomplete and type checking — replaces the built-in heuristics, the banner phrase list and the separate card.',
      },
      {
        kind: 'added',
        title: 'Rules reach calendar invites and tasks',
        detail: 'Not just mail, and each rule declares what it applies to.',
      },
      {
        kind: 'fixed',
        title: 'Wrapped links are unwrapped before indexing',
        detail:
          'Safelinks, Proofpoint, Barracuda and Mimecast gateways, including several layers of nesting.',
      },
      {
        kind: 'added',
        title: 'A starter library of rules',
        detail:
          'Quoted reply chains, signature blocks, legal footers, external-sender banners and conferencing boilerplate, ready to paste in.',
      },
    ],
  },
  {
    date: '2026-08-24',
    heading: 'Knowledge and activity',
    entries: [
      {
        kind: 'changed',
        title: 'Search understands key/value questions',
        detail: 'And shows which source each result came from.',
      },
      {
        kind: 'changed',
        title: 'Activity logs read as sentences',
        detail: 'And carry far less noise.',
      },
      {
        kind: 'changed',
        title: 'Dates in agent steps are edited as chips',
        detail: 'Rather than typed as text and hoped over.',
      },
    ],
  },
  {
    date: '2026-08-22',
    heading: 'Agent flow v3',
    entries: [
      {
        kind: 'added',
        title: 'Loops, groups and multi-way branches',
        detail:
          'Agents can repeat over a list, repeat until something is true, group related steps, and branch more than two ways — including a route for when a decision itself fails.',
      },
      {
        kind: 'changed',
        title: 'Deeper flows stay readable',
        detail:
          'Vertical routers instead of ever-widening columns, collapsible containers, and drill-in.',
      },
      {
        kind: 'added',
        title: 'Agents can be drafted from prose that describes triggers',
        detail: 'Say when it should run and the draft comes back with the trigger attached.',
      },
    ],
  },
];

/** The running build, for the About page's footer. */
export function buildLabel(packageVersion: string): string {
  const commit = process.env.GIT_COMMIT;
  // The release the image was built as; a checkout has only package.json's.
  const version = process.env.APP_VERSION || packageVersion;
  return commit ? `${version}+${commit}` : version;
}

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
