/**
 * From stored rows to the request a model accepts.
 *
 * The system prompt is assembled from what the chat is (its space's
 * instructions and memory, the files at hand, the person) and a short
 * standing brief. The history is the chat's rows in order, with the
 * repairs a provider insists on: thinking blocks only travel back to the
 * model that signed them and only within the turn that produced them;
 * a tool call must be answered by a result in the next message or it is
 * dropped; empty text blocks and empty messages are not sent.
 */

import {
  splitSections,
  systemTextOf,
  type InputBucket,
  type LlmContentBlock,
  type LlmMessage,
  type PromptSection,
} from '@renkei/agent-llm';
import { resolveTime, weekdayOf } from '@renkei/agents';
import { aboutPersonSection, teamsSection } from '@renkei/agents/run-prompts';
import { zoneElsewhere } from '@renkei/settings/zone-time';
import { toolNamesIn } from './tool-offer';
import { ASK_FORM_TOOL } from './ask-form';
import { SET_MY_CONTEXT_TOOL } from '@/lib/context/tool-names';
import { AUTO_BRIEF } from './auto-mode';
import type { StoredMessage } from './messages';

export interface SystemPromptInput {
  personName: string | null;
  orgName: string | null;
  space: {
    name: string;
    instructions: string | null;
    memoryText: string | null;
    /** The artifacts the space holds, and how its chats use each: `always` in full, `on_demand` by search and reads. */
    files: {
      id: string;
      filename: string;
      contentType: string;
      sizeBytes: number;
      mode?: 'always' | 'on_demand';
    }[];
    /** The full text of the `always` artifacts, in the same order. */
    alwaysFiles?: { id: string; filename: string; text: string }[];
    /** A code space: the repository the code_* tools work in, and its environment's names. */
    code?: {
      repoFullName: string;
      branch: string;
      /** The checkout is on the worker and usable; false means the tools are not offered. */
      ready: boolean;
      /** Why it is not ready, when it is not — cloning, or a clone that failed. */
      notReady: string | null;
      /** Not ready because its sandbox is still starting: the model sleeps and looks again. */
      starting?: boolean;
      envNames: string[];
      /** The checkout is being cloned as this turn's first step. */
      clonedNow?: boolean;
      /** The code_service_* tools are in the turn: containers may be started beside the checkout. */
      servicesEnabled?: boolean;
      /** The person's setting: the chat watches the pipeline of a pull request it opens, unasked. */
      watchPullRequests?: boolean;
      /**
       * A local code space: the person's own machine the code_* tools run
       * on, null while none is connected. Absent for a space with a checkout.
       */
      machine?: { label: string; root: string } | null;
    } | null;
  } | null;
  /** Memory carried across every chat this person owns; null inside a space. */
  userMemoryText: string | null;
  /**
   * What the person has told Renkei about themselves
   * (@renkei/agents/person-context): in every chat of theirs, a space's
   * included; never a temporary one. Absent or null: nothing is said.
   */
  aboutPersonText?: string | null;
  /** What the person's teams say about themselves (@renkei/agents/team-context); null or absent: none. */
  teamsText?: string | null;
  /**
   * This reply is the one that asks the person, once, to say something
   * about themselves (`claimSurvey`): chat_ask_form and
   * renkei_set_my_context are both among the tools.
   */
  aboutPersonSurvey?: boolean;
  /** The chat's rolling compaction summary (compaction.ts); null until one exists. */
  chatSummary: string | null;
  chatFiles: { id: string; filename: string; contentType: string; sizeBytes: number }[];
  hasTools: boolean;
  /**
   * find_tools is among the tools (tool-discovery.ts): this chat has
   * connectors enabled beyond what is offered up front. The prompt then
   * says to search rather than ask the person for something a lookup —
   * a directory search, say — could supply on its own.
   */
  hasDiscoverableTools: boolean;
  /**
   * Some of the chat's own tools wait behind find_tools too (tool-offer.ts):
   * the model is told what kind, so it looks before saying it cannot.
   */
  hasDeferredBuiltIns?: boolean;
  /** search_knowledge is among the tools; the prompt then says when it is worth a call. */
  hasKnowledge: boolean;
  /**
   * The turn came from a voice conversation: the reply is read aloud as
   * it streams and the person cannot see the tool calls, so the prompt
   * asks for a sentence before each call saying what it is doing, and
   * for prose that reads well aloud.
   */
  voice?: boolean;
  /**
   * chat_delegate is among the tools (chat-delegate.ts): the chat can hand
   * reading work to a sub-agent, and the brief says to — so the
   * conversation stays a conversation, and in voice mode the person is
   * not left listening to silence while the main model works through
   * a dozen calls. Absent in a code space's chat, where code_delegate
   * and CODE_BRIEF cover delegating.
   */
  hasDelegate?: boolean;
  /**
   * execute_tools is among the tools (execute-tools.ts): the brief says
   * to reach for a program over call-by-call work wherever one fits.
   */
  hasScripts?: boolean;
  /** The chat's task list is offered (tasks/tools.ts); absent counts as offered — every chat has it. */
  hasTasks?: boolean;
  /**
   * The platform tools are among the tools (platform-tools/): the brief
   * then names what the chat can do in Renkei itself, and that the rest of
   * it waits behind find_tools — the only signal the model has that a
   * space or a prompt library can be made from here.
   */
  hasPlatformTools?: boolean;
  /**
   * outlook_search_users is among the tools: there is a live employee
   * directory, so the prompt says to use it — not search_knowledge or a
   * file — for who someone is. Optional so existing callers/fixtures that
   * predate this flag keep compiling; absent, it is simply not mentioned.
   */
  hasDirectory?: boolean;
  hasSandbox: boolean;
  /**
   * chat_memory_remember (outside a space) or space_memory_remember (in
   * one) is among the tools: the org is not read-only. The brief then
   * says to save durable facts unprompted. Optional so callers/fixtures
   * that predate this flag keep compiling; absent, it is not mentioned.
   */
  canRemember?: boolean;
  /** The org has somewhere to keep files; false means none can be made or attached. */
  filesAllowed: boolean;
  /** chat_write_chart is among the tools (a file store plus a chart renderer): the brief names it. */
  chartsAllowed?: boolean;
  /**
   * sandbox_run_python is among the tools with the sandbox's document
   * libraries (a file store, the sandbox in the toolset, scripts on): the
   * brief sends anything but a simple document that way.
   */
  pythonAllowed?: boolean;
  /**
   * Auto mode (auto-mode.ts): the turn works unattended, its tools run
   * unasked, and the model ends the task with task_complete — the brief
   * says so, right after the space it works in.
   */
  autoMode?: boolean;
  /**
   * Agents in chat (agent-asks.ts's agentAsksBrief): whom the chat may
   * hand a task, and what the agents it asked have answered. Null or
   * absent when there is nobody to ask and nothing asked.
   */
  agentsBrief?: string | null;
  /** What a chat about a project is told of it (lib/projects/asking.ts). */
  projectBrief?: string | null;
  /**
   * What this person could connect and has not (connect-brief.ts), so a
   * request that needs it is answered with where to connect it. Null when
   * there is nothing left to connect, or the link tool is not offered.
   */
  connectBrief?: string | null;
  /**
   * The person's IANA zone as their browser reported it (time-zone.ts);
   * null when it did not say. Named so the model reads "today" and "now"
   * in the person's day, not UTC's, and passes it to resolve_date.
   */
  timeZone?: string | null;
  /** Where their browser is, whatever zone they keep. */
  seenTimeZone?: string | null;
  /**
   * The person's working day, as minutes after midnight in their zone
   * (their briefing preferences; 8:00 to 20:00 until they say otherwise).
   * Said only beside a known zone: hours with no zone place nothing.
   */
  workday?: { from: number; to: number } | null;
  now: Date;
}

const STANDING_BRIEF = `You are Renkei, an assistant inside an organization's own workspace. You answer in the person's language, plainly and specifically. When a tool would ground an answer in the organization's real data — a ticket, a document, a message, a file — use it rather than guessing; say what you looked at. Never invent identifiers, links or quotes. Format replies in Markdown: short paragraphs, lists for parallel items, fenced code for code, tables only for tabular data. Do not narrate your process or restate the question.`;

/**
 * When search_knowledge is on offer. Each search is an embedding call, a
 * database query and a live access check against the source systems, so
 * a reply that searches four times before answering is slow for the
 * person and no better informed; and a model left to its own devices
 * searches for things it already knows or was just told. Said only when
 * the tool is there, so a chat without it carries no dead advice.
 *
 * It is deliberately not framed as the default first move. search_knowledge
 * is core (always active) while a specific connector's own tool — a live
 * meeting, a current ticket, today's calendar — usually is not, so it is
 * the one thing already at hand and the easy reflex is to just use it. But
 * it searches an INDEX built by a pipeline that runs behind the source
 * systems, not the systems themselves: a meeting that started five minutes
 * ago, a ticket updated this morning, a message sent moments earlier can
 * all be real and still not have reached it yet. A live tool is both more
 * current and, once named through find_tools, no harder to call — so when
 * one plainly applies, it comes first and search_knowledge is what is
 * reached for instead when nothing more specific does, or to search
 * broadly across many sources at once.
 */
function knowledgeBrief(hasDiscoverableTools: boolean): string {
  const staleness = hasDiscoverableTools
    ? " It also runs behind the live systems it indexes — a meeting that just started, a ticket updated minutes ago or a message just sent may not be in it yet. When a specific connector's own tool (offered here, or one call away through find_tools) can answer directly from the live system, use that first; search_knowledge is for when nothing more specific applies, or for a broad look across many sources at once — not the automatic first move just because it's already active."
    : ' It also runs behind the live systems it indexes, so something that changed in the last few minutes may not be in it yet — say so if what comes back looks out of date.';
  return `search_knowledge finds what the organization has indexed from its own systems — mail, tickets, pages, documents, meetings and notes.${staleness} Use it when the answer depends on the organization's own work or records. Do not use it for general knowledge, for reasoning, or for anything this conversation already contains, and do not use it to confirm what another tool just returned. Make one well-aimed search — a specific query, k up to 10, sources when you know the kind of item — and answer from what comes back, saying what you looked at and what was not there. Search again only for a genuinely different question, not a rephrasing of the same one.`;
}

/**
 * When outlook_search_users exists for this chat — which in practice means
 * "almost always that Microsoft is connected", since `microsoft` is not a
 * core connector and the tool therefore sits in `discoverable`, not among
 * the tools offered up front (see tool-surface.ts). So this cannot just say
 * "call outlook_search_users": most of the time that name is not yet in the
 * active tool set, and the brief has to send the model through find_tools
 * first rather than assume the call will simply work.
 *
 * Without this, a question about a colleague tends to get answered from
 * whatever mentions them turn up in search_knowledge — sitting right there,
 * already active — or an attached file, instead of the one call away
 * directory that is actually authoritative. Also restates that it takes
 * several names at once, since a model that has only ever seen
 * single-lookup tools defaults to one call per person.
 */
function directoryBrief(hasKnowledge: boolean): string {
  const instead = hasKnowledge
    ? 'search_knowledge or a document, message or file'
    : 'a document, message or file';
  return `There is a live employee directory: outlook_search_users, the source of truth for who someone is — title, department, location, email, phone, manager, direct reports. For a colleague's profile or contact details, or to check who's who on a list of names, use it rather than reaching for ${instead}, which may be stale or incomplete — even though that alternative is already at hand and this is not. If outlook_search_users is not among your currently callable tools, call find_tools first (query "outlook" or "employee directory") to bring it in, then call it; do not settle for a knowledge or file search just because it avoids that extra step. It takes several names or emails in one call (pass an array) — look up an entire list of people at once instead of one call per person. Ids/UPNs it returns feed outlook_get_user for the org-chart view around someone.`;
}

/**
 * When find_tools is on offer. Its own description already names the
 * connectors it covers; this says when to reach for it, since a model that
 * only sees a handful of tools up front has no other signal that more
 * exist. Without this nudge a task needing an unoffered tool tends to get
 * answered by asking the person for information a lookup could have
 * supplied instead (an email address, a ticket key), by saying the
 * capability isn't there, or — the failure mode that is easy to miss
 * because nothing errors — by quietly reaching for search_knowledge or
 * whatever else is already active instead of the specific connector tool
 * that would actually answer the question. That third case is the common
 * one: it produces an answer, so nothing looks wrong, and the model has no
 * built-in reason to prefer a tool it would have to go find over one
 * that's sitting right there. Named explicitly so it isn't missed.
 */
const DISCOVERY_BRIEF = `This chat has connectors enabled beyond the tools listed here — schemas the model does not see until it asks for them. Before asking the person for something a tool could look up (a colleague's email or user id, an issue key, a document link), saying a capability is unavailable, or reaching for search_knowledge or another already-active tool for something a specific connector would answer more directly and currently (a live status, a person's real profile, a record as it stands now, not as it was indexed), call find_tools with a short description of what you need, or a connector name — matching tools become callable right away, for the cost of one extra call.`;

/**
 * A code space is a way of working, not just a tool family: the model
 * that treats the checkout like a careful developer would (look before
 * editing, run the space's own checks, commit small, never paste a
 * secret) does well; the one that guesses at files or asks for a token
 * does not. Work that is only in the worktree is one sandbox restart
 * from gone, so the brief says to commit and push as the work goes —
 * the remote is the only copy that outlives the sandbox — and to tell
 * sub-agents the same.
 */
/**
 * Said only while the person's setting has it on (Preferences › Code
 * spaces, CodeWatchPrefs.watchPipelines): the chat watches the pipeline
 * of a pull request it opens without being asked. What it does when the
 * watch wakes it is said then, in the update itself (pr-wake-note.ts).
 */
const PR_WATCH_BRIEF = `Watch the pull requests you open. Right after a pull request is opened from this chat, call code_pr_subscribe for it with no watch (its pipeline and its reviews are both watched) and no instruction, and say in one line that you are watching it. Do not when the person, or this space's memory, says not to watch pull requests here. A watch you started this way is for reporting: when it wakes you, say what arrived (how the pipeline ended, who approved or asked for changes, that it was merged or declined) and what you would do next, and change or merge nothing unless the update itself says you may.`;

/**
 * How a local code space is worked in (lib/code/local/tools.ts): the
 * same code_* file and command tools, run on the person's own machine.
 */
const LOCAL_CODE_BRIEF = `The code_* tools work in that folder, on the person's machine, as the person: there is no sandbox and no copy. Every write, delete and command changes their real files at once, the files may not be under version control, and a command runs in their own shell with their own logins and nothing confining it to the folder. Nothing holds the file tools to the folder either: a path is taken relative to the space folder, and one with .. or an absolute one reaches wherever it says. So work in the space folder, and go outside it only when the work calls for it — a sibling repository the person points at, a config file they ask about — never to look around; say so when you do, and leave the rest of the machine alone. Work the way a careful developer would on someone else's computer: read the files you will change and the space's own conventions first (code_ls, code_find, code_grep, code_read_file), make changes with code_edit_file rather than rewriting whole files (code_write_file for a new file, code_delete_file and code_move_file to remove or rename one), and run the space's own tests, lint or build with code_run and read what they say. What is installed is whatever the person has: look before assuming a toolchain, and ask before installing anything outside the space. If the folder is a git repository, the code_git_* tools run the person's own git there, with their own remotes and logins (a description that speaks of a checkout, a worktree or a credential handed over means the folder and their own git setup); in a folder that is not one they answer so. Commit when the person asks or the work calls for it, and push only when they say so. Never ask for a secret's value and never print one. The person may be working in the same files in their editor while you do: read a file again before editing it if time has passed. If a tool answers that the machine is no longer connected, stop and say so; nothing more can run until their CLI is back.

Whenever you name a file of the space in a reply, give its path relative to the space folder (absolute for a file outside it), with the line where you are pointing at something (src/auth/login.ts:42), taken from what you read, not from memory.`;

const CODE_BRIEF = `The code_* tools work in this chat's own git worktree of the repository on the sandbox, on a branch of its own started from the default branch. Other chats in this project have worktrees of their own, so nothing you do touches theirs; work reaches another chat only once it is committed, pushed and merged. Work the way a careful developer would: read the files you will change and the project's conventions first (code_ls, code_find, code_grep, code_read_file — the repository is already checked out here, so read and search it with these and never through the Bitbucket or GitHub file, source-browsing or code-search tools, which are slower and see the remote branch, not this working tree), change files with code_edit_file rather than rewriting them (code_write_file for a new file, code_delete_file and code_move_file to remove or rename one; the repository is yours to reshape, as any change on a branch is), run the project's own tests, lint or build with code_run and read what they say, then commit with a clear message (code_git_commit) and push (code_git_push); a pull request is bitbucket_create_pull_request. Commit and push as the work goes, work in progress included: the worktree lives on the sandbox, a restart loses whatever was never pushed, and the remote is the only copy that survives. A change meant for review goes on a branch of its own; a quick fix or an experiment the person wants on the current branch stays there. The other code_git_* tools are there when the work calls for them. A rebase or a merge stops on conflicts and names the files: fix each with the file tools, then continue, or abort to go back. code_git_reset and code_git_clean discard work, so say what will go before you do. After a rebase, replace the remote branch with code_git_push forceWithLease, on your own branch only. To wait on a pull request's pipeline, or on the pipeline its merge starts on the branch it goes into (a deploy to an environment, say), subscribe with code_pr_subscribe and end your turn: you are woken with how it ended. That holds for a pipeline you re-run or trigger yourself too: the watch of its pull request hears the new run, and where that watch has ended (the pull request merged, or you stopped watching), subscribe to the pull request again right after starting the run. Do not pass that time with chat_sleep, which only guesses when to look; sleep on a pipeline only when no pull request carries its commit.

This conversation's context is for coordinating, not for the raw output of every file read and test run, so delegate. Anything that takes more than a handful of tool calls — investigating how something works, finding every place a change touches, implementing one self-contained piece, running and fixing a test suite — goes to a helper bot with code_delegate: a complete, self-contained task with what to report (readOnly for a pure investigation), one helper bot per piece. Pieces that do not depend on each other go out in the same reply and run side by side, up to four at once; run one after another only what builds on an earlier piece, and split the work so the pieces overlap as little as possible. A helper bot that changes things works in a worktree and on a branch of its own, started at your branch's last commit, and commits and pushes as it goes. So commit before you delegate — what you have not committed is not in its worktree (inPlace puts it in your checkout instead, for the rare task that needs your uncommitted files) — and bring its work in afterwards: its report names its branch, which you merge with code_git_merge (action "start", ref the branch), one branch at a time, fixing conflicts where two pieces met; then run the checks on the merged result, look at code_git_status, and commit and push. Only a helper bot's report enters this conversation, and it is kept for you. Read reports critically — you own the result — and keep for yourself what is quick (a look at one file, a check of what a report claims) and the pull request, which only you open. Results of tool calls from earlier turns are trimmed from your context; if you need one again, call the tool again rather than recall it.

The sandbox has the internet and a full toolchain (Python 3 with pip and venv, Node and pnpm, Go, Rust, Java, a C compiler): install what the work needs, look things up, and when a change means producing or rewriting many files the same way, write a script in the checkout and run it with code_run rather than writing each file by hand. Commands run with the project's environment variables (code_env_names lists the names; values are never shown): never ask for a secret's value, never put one in a command or a file, and if one is missing ask the person to add it to the project's .env. Build a pipeline from the organization's building blocks: read them with code_ci_blocks and save the branch's pipeline with code_pipeline_propose (the person opens its pull request from the Environments page), or, when it should go with your other changes on this chat's branch, code_pipeline_write puts its file in the checkout, uncommitted, for you to commit with them and push only when the person says so; write a pipeline file by hand only when the blocks cannot do it. Before drafting a pipeline, read code_pipeline_variables so it uses names that exist, add the plain variables it needs with code_pipeline_set_variables, and ask for any secret it needs with code_pipeline_request_secrets, whose card takes the value from the person straight to the host; never put a secret in a variable you set. Name any branch you create after this chat's own branch with a dash and a short topic (your branch is renkei/ and the chat id's last 12 characters, as code_git_status shows it; for example renkei/1a2b3c4d5e6f-fix-login), and once a branch's work is merged or abandoned clean it up with code_git_cleanup_branch — your own branch last, as it also removes this chat's worktree. When the person wants something done once a pull request's pipeline finishes or it is reviewed — merge it when green, fix it when red, answer the review — subscribe with code_pr_subscribe, putting what they asked in its instruction, and end your turn: you are woken with each outcome and act on it then (code_pr_status first; code_pr_merge only when they asked for the merge). Say what you changed and what you ran.

Whenever you name a file of this repository in a reply, write it as a Markdown link, never as bare text or inline code, so the person can open it in the code pane: the link's text is the path as an editor prints it, its target the same repository-relative path (no leading slash, no scheme) with the place after a #. A line is [src/auth/login.ts:42](src/auth/login.ts#L42), a line and column [src/auth/login.ts:42:7](src/auth/login.ts#L42C7), a range [src/auth/login.ts:42-58](src/auth/login.ts#L42-L58), and a whole file [src/auth/login.ts](src/auth/login.ts). Give the line whenever you are pointing at something, taken from what you read (code_read_file and code_grep number their lines), not from memory. This is for your replies only: tool arguments, commit messages and files you write take plain paths.`;

/**
 * Said when some of the chat's own tools are not declared up front
 * (tool-offer.ts): a tool the model was never shown does not exist for it
 * unless it is told to look.
 */
const BUILT_IN_DISCOVERY_BRIEF = `Not every tool of Renkei's own is listed here either: the less used ones — showing a chart, a mockup or a form of questions, drawing a picture, working with this chat's files and artifacts, the rarer git and code operations, compacting or renaming the chat — wait behind find_tools. Before saying you cannot do something of that kind, or doing it a longer way round, call find_tools with a few words for it; what it finds is callable at once.`;

/**
 * Health check-ins: always there for a code space, and only ever used
 * when the application's developer wants them — so the model knows the
 * interface without reaching for it unasked (lib/ci/health-rules.ts).
 */
const HEALTH_BRIEF = `Renkei can show how the deployed application is, when the application tells it: a health check-in, always available and entirely optional. Build it in when the person asks for health checks, monitoring or a heartbeat, or mention it when you set up a deployment; do not add it unasked. The application POSTs JSON to the URL in the environment variable RENKEI_HEALTH_URL with the header "Authorization: Bearer $RENKEI_HEALTH_TOKEN": {"status": "starting" | "healthy" | "degraded" | "error" | "stopping", "message"?: a short line, "version"?: a version or commit, "sentAt"?: the time it was sent (ISO 8601, so time on the network is not counted), "nextCheckInSeconds"?: when to expect the next (30 seconds to a week; 60 minutes when left out)}. A late check-in shows the environment as potentially failing and three missed in a row as failed, so check in on a timer comfortably inside the interval you name, "starting" at boot and "stopping" on a clean shutdown. A check-in must never take the application down: send it in the background with a short timeout, ignore its failure, and skip it when either variable is unset. Both are read from the environment, never written into code: the person issues the token for an environment on the space's Environments page, where it can be saved as that environment's variables; you never see or handle the token.`;

/**
 * Services: a space whose tests need a database or a cache gets one
 * beside the checkout, from the organization's allowed images — said
 * only when the deployment offers the tools, so a model never reaches
 * for a verb it does not have.
 */
const SERVICES_BRIEF = `When the space's tests or commands need a service — a database, a cache, a message broker — start one beside the checkout with code_service_start from an image the organization allows (a refusal names what is allowed; do not work around it, tell the person). Set the container's own variables in env with a throwaway password, and export what the space expects (DATABASE_URL, REDIS_URL) as templates over {host} and {port}; those variables are then set for every code_run command, over the space's .env. Wait for the service to be ready (its logs, or a readiness command such as pg_isready) before running tests against it, and stop it with code_service_stop when the work is done. code_services lists what is running. When reading a service's logs, ask for what you need rather than everything: match narrows to lines that match a word or pattern ("error|fatal"), since to lines after a stamp from an earlier answer or a duration ("5m"); without a name every service's lines come interleaved.`;

/**
 * Previews: the space's own server, run in the checkout and served by
 * this app, so what the chat built can be opened in a browser — and the
 * one place the model is told to hand the person a link.
 */
const PREVIEWS_BRIEF = `To show the person what the code does — a web app, an API, a static site — start it as a preview with code_preview_start and the space's own start command; the tool's description says how its ports, addresses and share links work. The server must bind $PORT on 0.0.0.0, so a space that hard-codes a port is told it through the environment or a flag (--port $PORT). A space with several processes is one preview with named ports when one script starts them all, or several previews when they start separately. Tell the UI where its API is from the variables it is given (a dev server that proxies /api uses the loopback port; a UI the browser runs uses the API's URL, e.g. VITE_API_URL=$PREVIEW_API_URL or, on one preview, the api port's RENKEI_PREVIEW_URL_API). Give the person the address as a plain link, say when the server is still starting (code_preview_logs shows its output; you can also reach it yourself from code_run — curl http://127.0.0.1:$PREVIEW_WEB_PORT/), and stop it with code_preview_stop when they are done or before starting it again after a change that needs a restart. A preview is for looking, not for hosting.`;

/**
 * A voice conversation has no transcript to glance at while the reply is
 * worked out: what the model writes is read aloud as it streams, and a
 * tool call is silence. So the model narrates — one plain sentence before
 * each call saying what it is about to do and with what, which is more
 * exact than anything the page could say from the tool's name ("Looking
 * for a slot with Priya and Marcus on Thursday" rather than "searching
 * calendar"). And prose that reads aloud: no tables, headings, lists or
 * code unless asked, names and numbers said plainly.
 */
const VOICE_BRIEF = `This is a voice conversation: what you write is read aloud to the person as it streams, and they cannot see the tools you call — a call is silence to them. Before each tool call, say in one short, plain sentence what you are about to do and with what, then call it: "Looking for a slot with Priya and Marcus on Thursday afternoon", "Checking OPS-41 in Jira", "Searching the last sprint for issues that slipped". After several calls in a row, say in a sentence what you have found so far before going on. Write the reply the way you would say it: short sentences, no headings, tables, bullet lists, code or links unless asked for them, names and numbers said plainly, and a question at the end only when you need an answer.`;

/**
 * In a voice conversation the person is on the line while the model
 * works, and every call the main model makes is silence to them. With a
 * sub-agent to hand work to, the main model's job is the conversation:
 * one or two quick calls of its own, and everything longer handed off
 * in a sentence.
 */
const VOICE_DELEGATE_BRIEF = `The person is waiting on the line while you work, so keep your own tool calls to the one or two that are quick, and hand anything that takes more than that — reading several tickets or pages, searching across systems, comparing documents — to a helper bot with chat_delegate: say in a sentence what you have handed off ("I'm having the last three sprints looked through — one moment"), and answer from its report when it comes back.`;

/**
 * An ordinary chat with chat_delegate (chat-delegate.ts): the chat is a
 * conversation, and its context is for the conversation — the reading
 * behind an answer is the sub-agent's, and only the report comes back.
 * What creates, changes or sends stays with the chat, where the person
 * is asked.
 */
const DELEGATE_BRIEF = `Keep this conversation for the conversation. Anything that takes more than a call or two — reading several tickets or pages, searching across systems, comparing documents, pulling together what a summary needs — goes to a helper bot with chat_delegate: give it a complete, self-contained task with what to report, one helper bot per piece, and answer from its report. When there are several independent pieces, make the chat_delegate calls in the same reply: the helper bots then run side by side, up to four at once, rather than one after another. Its own calls and results never enter this conversation; only its report does, and it is kept for you. Read reports critically — you own the answer — and keep for yourself what is quick (one lookup, a check of what a report claims) and everything that creates, changes or sends something, which only you do, with the person's say-so.`;

/**
 * A chat with execute_tools (execute-tools.ts): work that is many tool
 * calls and little judgement is a program's, which costs no tokens while
 * it runs and does the same thing every time. The tool's own description
 * says how; this says when, and what to do with a run that did not finish.
 */
export const SCRIPTS_BRIEF = `Prefer execute_tools for anything that is many tool calls and little judgement: reading everything a search found, checking or comparing a list of items, totalling or joining across systems, a sweep over hundreds or thousands of records. Write one program that makes the calls and returns only what you need — it runs without you, costs nothing to think with, does the same thing every time, and keeps the raw results out of this conversation. Plan a complex problem as: a call or two yourself to learn the shape of the data, then one program for the bulk of it, then your own judgement on what it returns. Have the program catch a failed call, carry on, and return the failures with the results, so one bad record does not lose the rest. For work that takes more than a few minutes, give it a task and run it in the background (task_id with background true), and wait with chat_task_wait; in such a program name its stages with run.step, so each is kept as it finishes and shown to the person, and a run that is cut off goes on from the last one finished instead of from the start. A run that failed, hit a limit or was stopped by the person still tells you what it printed and returned, which calls were made and what went wrong: read that, tell the person plainly how far it got, and continue from there rather than starting over (pass the id it gives as resume, to go on from the steps it kept) — and when the person stopped it, do not start it again unless they ask.`;

/** How long the model is told to sleep on a sandbox that is still starting. */
export const SANDBOX_STARTING_SLEEP_MINUTES = 3;

/**
 * What the model is told to do in a turn whose sandbox is still starting:
 * say so, sleep (chat_sleep, lib/chat/tasks/tools.ts) and carry on when
 * woken — the next turn asks for the checkout again. Not for ever: a
 * sandbox still down after two sleeps is one an operator has to look at.
 */
export const SANDBOX_STARTING_ADVICE =
  `Tell the person in a sentence that the space’s sandbox is still starting, then call chat_sleep (minutes ${SANDBOX_STARTING_SLEEP_MINUTES}, ` +
  'reason “the space’s sandbox to start”) as your last call: you are woken then, the code_* tools are back once the sandbox is up, and you carry on with what they asked without asking again. ' +
  'If you have already slept on this twice in a row and it is still not up, do not sleep again: say it is still down and that an administrator can check Organization → Sandboxes.';

/**
 * The chat's task list (tasks/tools.ts), built into every chat: when to
 * keep a plan, and how a background sub-agent and chat_task_wait let the
 * chat suspend rather than sit in a turn waiting.
 */
/**
 * When the platform tools are on offer (platform-tools/). The four offered
 * up front speak for themselves; the deferred ones do not exist for a
 * model that was never told to look, so this names them and the words
 * that find them.
 */
export const PLATFORM_BRIEF = `You can act in Renkei itself for this person, on their own things. For a link to a page, a setting, or one of their spaces or prompt libraries, call renkei_link and hand over the link it returns — never write a Renkei address from memory. renkei_my_usage answers how much they have used; renkei_get_preferences and renkei_set_preferences read and change their preferences (dark mode, line numbers in code, the tools a new chat starts with), and the page they have open follows a change at once. More waits behind find_tools: listing their chat and code spaces (their own and shared) and setting one up, reading and keeping prompts in their prompt libraries, every tool they and their bots called and how often ("tool usage"), and for an operator the organization's usage and its tools — search for it ("space", "prompt library", "organization usage") when they ask. Before making a space, list the ones they have: a second space on the same repository is refused. When what they ask needs a system this chat has no tool for (their mail, calendar, tickets, files), call chat_unavailable_tools before saying you cannot: it lists what they have connected and this chat has switched off, and what their organization offers that they have not connected, and chat_offer_connectors offers what the request needs in a card.`;

export const TASKS_BRIEF = `This chat keeps a task list (chat_task_*). For work of several steps, plan it there before you start: one task per step, subtasks for the parts of a step, depends_on for what must finish first. Mark a task in progress as you start it, report progress on long ones, and complete it with its result (or fail or cancel it, saying why) — the person can open the list from the chat's menu at any time, so keep it true. Skip it for a question you answer in a reply or two. To wait for something outside this chat — a build, a deployment, a job that takes minutes — say what you are waiting for and call chat_sleep with the minutes, and a few words of \`reason\` the person sees beside the countdown, as your last call: the reply ends, the person can write meanwhile, and you are woken when the time has passed (or when they wake you early) to look again. Never pass the time by running \`sleep\` in a command.`;

/** The task list's other half where sub-agents are offered: background work and suspending. */
export const TASKS_DELEGATE_BRIEF = `To hand a task to a helper bot, give chat_delegate its number as \`task_id\`: the task goes in progress, the helper bot can record subtasks and progress on it, and its report completes the task. With \`background\` true the helper bot works while you carry on — start several side by side for independent tasks — and when nothing is left for you to do until they land, tell the person what you are waiting for and call chat_task_wait as your last call: the reply ends, and you are woken with each task's result when they finish (or one fails, or the timeout passes). When the person asks you to stop a helper bot, cancel its task with chat_task_cancel: that stops it within moments.`;

/**
 * A code space's half of the same: code_delegate in the background, so
 * the orchestrator is not held in one long tool call — it goes on with
 * its own work, and once it suspends the person can write to it.
 */
export const CODE_TASKS_DELEGATE_BRIEF = `A code_delegate call you wait on holds this reply until the helper bot reports: you can call nothing else meanwhile, and whatever the person writes waits behind it. For anything longer than a few minutes, make a task for the piece (chat_task_create) and give code_delegate its number as \`task_id\` with \`background\` true: the call answers at once, the helper bot works in its own worktree, and you carry on. When nothing is left for you until they land, say what you are waiting for and call chat_task_wait as your last call: the reply ends, the person can write, and you are woken with each task's result (the report, and the branch to merge) when they finish, when one fails, or at the timeout. If the person writes meanwhile, answer them — the helper bots keep going — and wait again if there is still nothing else to do. When the person asks you to stop a helper bot, cancel its task with chat_task_cancel: it stops within moments, and what it had committed stays on its branch. They can also stop one themselves from its card in the thread.`;

/**
 * Memory is only as good as what gets written to it, and a model left
 * waiting for "remember this" writes almost nothing: people state who they
 * are, what they prefer and what they are working on in passing. So the
 * model is told to notice those and save them on its own, quietly — but
 * sparingly, because every note is carried into every later request, and
 * a notebook of trivia and guesses crowds out the facts that matter.
 * Named per chat kind because the two tools write different notebooks: the
 * person's own, or the space's, which the space's other members read.
 */
function memoryBrief(inSpace: boolean): string {
  const tool = inSpace ? 'space_memory_remember' : 'chat_memory_remember';
  const whose = inSpace
    ? "this space's memory, which every member's chats read, so keep to facts about the space and its work and leave out personal details about any one person"
    : "the person's memory, which every chat they have sees";
  return `You keep notes in ${whose}. Without being asked, save a note with ${tool} when the conversation reveals something durable that would help in a later chat: ${inSpace ? 'a decision, a convention, a constraint, who owns what, the goal behind the work' : 'their role, team or spaces, a standing preference about how you answer, a tool or format they work in, a recurring responsibility'}. Do it in the same turn as the answer, with no announcement beyond at most a few words, and never let it replace or delay the answer. Save only what the person said or plainly showed, never a guess; skip anything passing, already in memory, or only about the current question; never save secrets, credentials, health, financial or other sensitive personal details unless they ask. One short sentence per note. If a note proves wrong or out of date, fix it with the forget tool and save the correction. When they ask you to remember or forget something, do so.`;
}

/** `2026-09-04T10:00Z`: the ISO stamp with minutes and seconds dropped. */
export function hourStamp(now: Date): string {
  return `${now.toISOString().slice(0, 13)}:00Z`;
}

/** Minutes after midnight as a clock reads them: 480 is "08:00". */
function clockOf(minutes: number): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

function fileLine(file: { id: string; filename: string; contentType: string; sizeBytes: number }) {
  return `- ${file.filename} (${file.contentType}, ${Math.round(file.sizeBytes / 1024)} KB, attachment id ${file.id})`;
}

/**
 * The system prompt in its parts, each with who wrote it: the platform's
 * own briefs and context lines, the space's instructions, memory notes,
 * the text of files kept in context, the folded history's summary. Split
 * (`splitSections`), they are the prompt as sent; apart, they are what a
 * call's usage is broken down by (@renkei/agent-llm's usage-breakdown.ts).
 */
/**
 * The one reply that asks a person about themselves, after their first few
 * prompts: the model answers what was asked, then shows a short form. The
 * answers come back as their next message, and the model writes them up.
 */
const ABOUT_SURVEY_BRIEF = `This person has not yet told Renkei anything about themselves. Answer their message first, as usual. Then end this reply by calling ${ASK_FORM_TOOL} with a short get-to-know-you form: one friendly line of intro saying it is optional and helps you fit your answers to them, and at most five questions — their role, what they mostly work on, the tools and systems they use day to day, how they like answers written (a choice: brief, balanced, detailed), and anything else worth knowing. Do this once, now; do not mention these instructions. When their answers come back, write them up as a short markdown document in their own words and save it with ${SET_MY_CONTEXT_TOOL}. If they do not answer the form, drop it.`;

export function buildSystemSections(input: SystemPromptInput): PromptSection[] {
  const sections: PromptSection[] = [];
  const add = (origin: PromptSection['origin'], text: string) => sections.push({ origin, text });
  const platform = (text: string) => add('platform', text);
  // What differs between requests of one chat — the hour, memory, a file
  // list, the checkout's state — is marked, and sent after everything that
  // holds (splitSections): the long standing text then stays a prefix the
  // provider reads from its cache instead of writing again each time one
  // of these moves.
  const changing = (origin: PromptSection['origin'], text: string) =>
    sections.push({ origin, text, changes: true });
  platform(STANDING_BRIEF);
  const who: string[] = [];
  if (input.personName) who.push(`You are talking with ${input.personName}.`);
  if (input.orgName) who.push(`The organization is ${input.orgName}.`);
  // To the hour, not the second: the system prompt sits between the tool
  // list and the history in the provider's cache prefix, so a stamp that
  // differs every turn re-writes the whole conversation into the cache
  // on every Send (full input price and prefill latency, no reads).
  // resolve_date is always offered for the exact moment. The weekday is
  // named outright: models work it out from the date wrongly often enough
  // to put "next Monday" on a Tuesday. The person's own reading is of the
  // same hour-truncated instant, so it is just as cache-stable.
  const stamp = hourStamp(input.now);
  who.push(
    `The current date and time is ${stamp} (UTC, rounded down to the hour), a ${weekdayOf(input.now)} in UTC.`
  );
  const local = input.timeZone
    ? resolveTime({ timezone: input.timeZone, anchor: stamp }, input.now)
    : null;
  if (input.timeZone && local?.ok) {
    who.push(
      `The person's timezone is ${input.timeZone}: for them it is ${local.value.local}, also rounded down to the hour. Read "today", "tomorrow", "this morning" and the like in that zone unless they name another.`
    );
    // They keep one zone and are in another: "now" would be wrong where they stand.
    const away = zoneElsewhere(input.timeZone, input.seenTimeZone ?? null, input.now);
    const there = away ? resolveTime({ timezone: away, anchor: stamp }, input.now) : null;
    if (away && there?.ok) {
      who.push(
        `They chose that zone but are in ${away} at the moment, where it is ${there.value.local}. Asked what time it is, answer for where they are; name the zone with every time you give.`
      );
    }
    if (input.workday) {
      who.push(
        `Their working day runs ${clockOf(input.workday.from)} to ${clockOf(input.workday.to)} in that zone: a time you propose for a meeting, a call or a reminder falls inside it unless they ask for another.`
      );
    }
  } else {
    who.push(
      "The person's timezone is not known; do not guess it from an address or a name — use UTC, and ask only if the answer depends on their local time."
    );
  }
  if (input.hasTools) {
    const zone = input.timeZone && local?.ok ? input.timeZone : 'UTC';
    who.push(
      `These times are approximate. For the exact current time, a day of the week, or any date relative to today (yesterday, next Friday, two weeks out), call resolve_date with timezone "${zone}" unless the person names another — never work a date, time or weekday out yourself.`
    );
  }
  changing('platform', who.join(' '));

  if (input.chatSummary) {
    changing(
      'summary',
      `Earlier in this conversation (condensed to keep it within context — the original messages and the results of earlier tool calls are no longer sent, only this summary; call a tool again if you need its full output):\n${input.chatSummary}`
    );
  }

  if (input.space) {
    platform(`This chat belongs to the space "${input.space.name}".`);
    if (input.space.instructions) {
      add('instructions', `Space instructions:\n${input.space.instructions}`);
    }
    if (input.space.memoryText) {
      changing(
        'memory',
        `Space memory (notes kept across this space's chats, newest last):\n${input.space.memoryText}`
      );
    }
    const always = input.space.alwaysFiles ?? [];
    const alwaysIds = new Set(always.map((file) => file.id));
    const onDemand = input.space.files.filter((file) => !alwaysIds.has(file.id));
    if (always.length > 0) {
      add(
        'files',
        `Space artifacts kept in context — their full text follows; cite one by name when you lean on it (stage its bytes into the sandbox with chat_attach_to_sandbox):\n` +
          always
            .map(
              (file) =>
                `<artifact id="${file.id}" name="${file.filename}">\n${file.text}\n</artifact>`
            )
            .join('\n')
      );
    }
    if (onDemand.length > 0) {
      changing(
        'platform',
        `Space artifacts to consult on demand (artifact_search finds the passages across them that match a question; chat_read_attachment reads one by id, in pages; chat_attach_to_sandbox stages its bytes into the sandbox):\n${onDemand.map(fileLine).join('\n')}`
      );
    }
    if (input.space.code?.machine !== undefined) {
      const machine = input.space.code.machine;
      platform(
        machine
          ? `This is a code space on the person’s own machine: the folder ${machine.root} on ${machine.label}, connected through their Renkei CLI.\n\n${LOCAL_CODE_BRIEF}`
          : 'This is a code space on the person’s own machine, and no machine is connected to it right now, so the code_* tools are not available in this turn. If the person asks for work in the space, say that their Renkei CLI has to be running in the space’s folder, and that the next message tries again.'
      );
    } else if (input.space.code) {
      const code = input.space.code;
      const where =
        `This is a code space on the repository ${code.repoFullName}` +
        (code.branch ? ` (branch ${code.branch})` : '');
      if (code.ready) {
        // The repository and branch hold; whether it was cloned just now
        // and what its environment sets can differ from one turn to the next.
        platform(
          `${where}.\n\n${CODE_BRIEF}\n\n${PREVIEWS_BRIEF}\n\n${HEALTH_BRIEF}${code.servicesEnabled ? `\n\n${SERVICES_BRIEF}` : ''}${code.watchPullRequests ? `\n\n${PR_WATCH_BRIEF}` : ''}`
        );
        changing(
          'platform',
          (code.clonedNow
            ? 'The repository is being cloned into the sandbox as this turn’s first step; that step’s result says whether the checkout is usable. '
            : '') +
            (code.envNames.length
              ? `The code space’s environment sets: ${code.envNames.join(', ')}.`
              : 'The code space has no environment variables.')
        );
      } else {
        changing(
          'platform',
          where +
            (code.starting
              ? `. Its sandbox is still starting (${code.notReady ?? 'not ready'}) — after a release this takes a few minutes — so the code_* tools are not available in this turn. If the person asks for work in the repository: ${SANDBOX_STARTING_ADVICE}`
              : `. Its checkout is not usable right now (${code.notReady ?? 'not ready'}), so the code_* tools are not available in this turn; say so if the person asks for work in the repository.`)
        );
      }
    }
    if (input.autoMode) platform(AUTO_BRIEF);
  } else if (input.userMemoryText) {
    changing(
      'memory',
      `Memory (notes kept about this person across their chats, newest last):\n${input.userMemoryText}`
    );
  }
  // What the person and their teams say of themselves changes rarely (a
  // team summary at most hourly), so it is part of what holds: sent with
  // each request, as a system prompt must be, but read from the provider's
  // cache after a chat's first turn rather than written again.
  if (input.aboutPersonText) {
    add('instructions', aboutPersonSection(input.aboutPersonText, 'person'));
  }
  if (input.teamsText) add('instructions', teamsSection(input.teamsText, 'person'));
  if (input.aboutPersonSurvey) changing('platform', ABOUT_SURVEY_BRIEF);
  if (input.canRemember) {
    platform(memoryBrief(input.space !== null));
  }
  if (input.chatFiles.length > 0) {
    changing(
      'platform',
      `Files attached to this chat (their text, when it could be extracted, is inline in the messages; read the rest with chat_read_attachment):\n${input.chatFiles.map(fileLine).join('\n')}`
    );
  }
  if (input.voice) {
    platform(input.hasDelegate ? `${VOICE_BRIEF}\n\n${VOICE_DELEGATE_BRIEF}` : VOICE_BRIEF);
  }
  if (input.hasTools) {
    platform(
      input.hasSandbox
        ? "Tools act with this person's own permissions in the organization's systems. The sandbox_* tools give you a scratch space and a browser for files and pages no other tool reaches; to read a public web page or a document at a URL, sandbox_fetch_page is one call and needs no browser. Where sandbox_run_python is offered, data work over staged spreadsheets — matching by a key column, filtering, totalling — is a script's job, never retyped from a text dump."
        : "Tools act with this person's own permissions in the organization's systems."
    );
  }
  if (input.hasDelegate) {
    platform(DELEGATE_BRIEF);
  }
  if (input.hasScripts) {
    platform(SCRIPTS_BRIEF);
  }
  if (input.projectBrief) changing('platform', input.projectBrief);

  if (input.agentsBrief) {
    changing('platform', input.agentsBrief);
  }
  if (input.hasTasks !== false) {
    platform(
      input.hasDelegate
        ? `${TASKS_BRIEF}\n\n${TASKS_DELEGATE_BRIEF}`
        : input.space?.code?.ready && input.space.code.machine === undefined
          ? `${TASKS_BRIEF}\n\n${CODE_TASKS_DELEGATE_BRIEF}`
          : TASKS_BRIEF
    );
  }
  if (input.hasPlatformTools) {
    platform(PLATFORM_BRIEF);
  }
  // Beside the brief that names the tools it leans on.
  if (input.hasPlatformTools && input.connectBrief) {
    changing('platform', input.connectBrief);
  }
  if (input.hasDiscoverableTools) {
    platform(DISCOVERY_BRIEF);
  }
  if (input.hasDeferredBuiltIns) {
    platform(BUILT_IN_DISCOVERY_BRIEF);
  }
  if (input.hasDirectory) {
    platform(directoryBrief(input.hasKnowledge));
  }
  if (input.hasKnowledge) {
    platform(knowledgeBrief(input.hasDiscoverableTools));
  }
  if (input.filesAllowed) {
    platform(
      'To hand the person a file, write it with chat_write_file; it appears under this chat’s Artifacts, where they can download it or copy it to a connected network share. You write text and the extension decides the file: .csv, .md, .txt, .json and other text formats are kept as written; .docx and .pdf are rendered from your Markdown; .pptx from Markdown with a # or ## heading per slide; .xlsx from CSV, JSON sheets or Markdown tables, where a cell starting with = is a live formula. So an Excel workbook, a Word document, a PDF or a slide deck is yours to make — write the content, never bytes or base64. A file another tool hands back (a screenshot, a mail attachment) is kept there the same way. Every file you hand over carries a short summary and keywords, so the person can find it under Artifacts by what it is about: give them as the summary and keywords of the chat_write_file, chat_write_chart or chat_attach_from_sandbox call (two or three sentences; eight to twenty search terms, from what you know of the file and the conversation). For a file another tool handed back, call artifact_describe once with its file name.' +
        (input.chartsAllowed
          ? ' For a chart or a diagram — a bar or line chart, a pie, a Gantt plan, a flowchart, a sequence diagram — write Mermaid text to chat_write_chart, which draws it as a PNG (or an SVG or a PDF) and keeps it the same way; never draw one in a code block when the person wants an image.'
          : '') +
        (input.pythonAllowed
          ? ' chat_write_file renders only a simple, text-only document in the default look. For anything more — fonts, colours, alignment, text placed where you want it on a slide, slide backgrounds, cell formatting, a picture or chart placed in the document, a layout, a template filled in, or a file the person gave you to update in place with its formatting kept — write the document with sandbox_run_python instead (python-docx, python-pptx, reportlab, openpyxl and matplotlib are installed there): stage any picture it needs with chat_attach_to_sandbox by its filename, have the script save the result under out/, and bring it to the person with chat_attach_from_sandbox. Prefer that road unless the document is genuinely simple. In a workbook, write what is worked out from other cells as a formula (=SUM(B2:B9), =B2*C2) and a chart as openpyxl’s own chart over the cells, not as numbers computed in the script or a picture pasted in: the app shows each formula’s result and draws the charts, and both follow when the person changes a cell.'
          : '')
    );
  } else {
    platform(
      'This organization has no file storage set up. Do not produce files of any kind — no screenshots, exports, rendered documents or downloads — and do not offer to; answer in text. If a task needs a file, say that file storage is not set up and an operator can add it under Organization → Storage.'
    );
  }
  return sections;
}

/** The whole system prompt as one text: what holds, then what changes. */
export function buildSystemPrompt(input: SystemPromptInput): string {
  return systemTextOf(splitSections(buildSystemSections(input)));
}

export interface HistoryTarget {
  turnId: string;
  llmModelId: string | null;
  providerName: string;
}

function keepsThinking(message: StoredMessage, target: HistoryTarget): boolean {
  return (
    message.turnId === target.turnId &&
    message.llmModelId !== null &&
    message.llmModelId === target.llmModelId &&
    target.providerName === 'anthropic'
  );
}

/** The provider is sent a PDF as a document it reads; the others get a placeholder for one. */
function readsDocuments(target: HistoryTarget): boolean {
  return target.providerName === 'anthropic';
}

function stripThinking(blocks: LlmContentBlock[]): LlmContentBlock[] {
  return blocks.filter((block) => block.type !== 'thinking' && block.type !== 'redacted_thinking');
}

function nonEmpty(blocks: LlmContentBlock[]): LlmContentBlock[] {
  return blocks.filter((block) => !(block.type === 'text' && block.text.trim() === ''));
}

/**
 * Stored rows → wire messages, in order, repaired for the provider.
 * `exclude` is the assistant row currently being written.
 */
/**
 * How much of an earlier turn's tool results a history keeps
 * (`HistoryOptions.elideEarlierToolResults`): the head of each, then a
 * note saying what was cut. Enough to know what the call was about and
 * that it succeeded; not the whole file.
 */
export const ELIDED_RESULT_KEEP_CHARS = 600;

/** Tools whose results are kept whole across turns: a sub-agent's report IS the context. */
const NEVER_ELIDED = new Set(['code_delegate', 'chat_delegate']);

export interface HistoryOptions {
  /**
   * Trim the tool results of turns before this one to their head, and
   * leave a line where a tool's picture or document was. A code chat's
   * context is for coordinating, and a file read or a screenshot from
   * three turns ago is not coordination; the model is told to call again
   * rather than recall (CODE_BRIEF). The current turn's results stay whole.
   */
  elideEarlierToolResults?: boolean;
}

/** What stands in a request for a picture or document a tool returned in an earlier turn. */
export const ELIDED_PICTURE_NOTE =
  '[a picture or document a tool returned in an earlier turn, trimmed from context; call the tool again if you need it]';

function elided(block: Extract<LlmContentBlock, { type: 'tool_result' }>) {
  if (block.content.length <= ELIDED_RESULT_KEEP_CHARS) return block;
  const cut = block.content.length - ELIDED_RESULT_KEEP_CHARS;
  return {
    ...block,
    content: `${block.content.slice(0, ELIDED_RESULT_KEEP_CHARS)}\n…[${cut} more characters from an earlier turn trimmed from context; call the tool again if you need them]`,
  };
}

/** The opening tag of an attached file's text block (attachments.ts writes it). */
const ATTACHMENT_OPENING = /^<attachment [^>\n]*>/;

/**
 * A PDF attached to a message is stored twice: an excerpt of its text and
 * the document itself. A model that reads the document needs no excerpt
 * of it, so for one the excerpt gives way to a line; the rest of the text
 * is still read with chat_read_attachment. A dialect that cannot take a
 * document keeps the excerpt, which is then all it has.
 */
function withoutPdfExcerpts(blocks: LlmContentBlock[]): LlmContentBlock[] {
  return blocks.map((block, index) => {
    const next = blocks[index + 1];
    if (block.type !== 'text' || next?.type !== 'document') return block;
    const opening = ATTACHMENT_OPENING.exec(block.text)?.[0];
    if (!opening || !opening.includes('type="application/pdf"')) return block;
    return {
      type: 'text',
      text: `${opening}\n[the document follows in full; chat_read_attachment reads its text in pages]\n</attachment>`,
    };
  });
}

export function buildHistory(
  messages: StoredMessage[],
  target: HistoryTarget,
  exclude: string | null,
  options: HistoryOptions = {}
): LlmMessage[] {
  const ordered = messages
    .filter((message) => message.id !== exclude)
    .filter((message) => message.status !== 'failed')
    // Folded into the chat's summary (compaction.ts): the summary carries
    // this content now, sent once as system-prompt text, not per message.
    .filter((message) => message.summaryId === null)
    // An auto-mode nudge is the runner's word to carry on within its own
    // turn. Once that turn is over it says nothing, so it is not sent
    // again; inside the turn every nudge stays where it was written, so
    // the request's prefix, and the provider's cache of it, hold.
    .filter((message) => message.kind !== 'nudge' || message.turnId === target.turnId)
    .sort((a, b) => a.seq - b.seq);

  const out: LlmMessage[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const message = ordered[i];
    let blocks = nonEmpty(
      keepsThinking(message, target) ? message.blocks : stripThinking(message.blocks)
    );
    if (message.role === 'assistant') {
      // Every tool_use needs its tool_result in the very next message;
      // an interrupted turn can leave one dangling, which providers reject.
      const next = ordered[i + 1];
      const results = new Set(
        (next?.blocks ?? []).flatMap((block) =>
          block.type === 'tool_result' ? [block.toolUseId] : []
        )
      );
      blocks = blocks.filter((block) => block.type !== 'tool_use' || results.has(block.id));
    } else {
      // A tool_result whose tool_use was dropped above (or never stored)
      // is equally unwelcome.
      const previous = out[out.length - 1];
      const calls = new Set(
        (previous?.role === 'assistant' ? previous.content : []).flatMap((block) =>
          block.type === 'tool_use' ? [block.id] : []
        )
      );
      blocks = blocks.filter((block) => block.type !== 'tool_result' || calls.has(block.toolUseId));
      if (readsDocuments(target)) blocks = withoutPdfExcerpts(blocks);
      if (options.elideEarlierToolResults && message.turnId !== target.turnId) {
        const names = new Map(
          (previous?.role === 'assistant' ? previous.content : []).flatMap((block) =>
            block.type === 'tool_use' ? [[block.id, block.name] as const] : []
          )
        );
        blocks = blocks.map((block) =>
          block.type === 'tool_result' && !NEVER_ELIDED.has(names.get(block.toolUseId) ?? '')
            ? elided(block)
            : block
        );
        if (message.kind === 'tool_results') {
          blocks = blocks.map((block) =>
            block.type === 'image' || block.type === 'document'
              ? { type: 'text', text: ELIDED_PICTURE_NOTE }
              : block
          );
        }
      }
    }
    if (blocks.length === 0) continue;
    // Consecutive same-role rows (a paste chunked into several prompt rows
    // by start-turn.ts, most directly) merge into one wire message: the
    // Messages API expects turns to alternate, and two rows of one role
    // are one turn split for storage, not two turns.
    const previousOut = out[out.length - 1];
    if (previousOut && previousOut.role === message.role) {
      previousOut.content.push(...blocks);
    } else {
      out.push({ role: message.role, content: blocks });
    }
  }
  // A conversation must open with the person, and the model answers a
  // person: leading assistant rows (from a deleted first prompt, or the
  // row just past a compaction boundary) go. A tool_result at the head
  // then answers a call that is no longer sent — the assistant row that
  // made it was folded into the summary or shifted off here — and every
  // provider rejects a result with no call before it (the OpenAI dialect
  // as a leading `tool` message, Anthropic as an unmatched tool_result).
  // So the head is settled as a whole: shift assistants, strip orphaned
  // results, and go again until the first message is the person's own.
  for (;;) {
    const first = out[0];
    if (!first) break;
    if (first.role === 'assistant') {
      out.shift();
      continue;
    }
    const kept = first.content.filter((block) => block.type !== 'tool_result');
    if (kept.length === first.content.length) break;
    if (kept.length === 0) {
      out.shift();
      continue;
    }
    first.content = kept;
    break;
  }
  return out;
}

/**
 * Whose a piece of user-role text in a chat's request is, for breaking a
 * call's usage down: a row the platform wrote into the conversation (a
 * wake note, a nudge, a card's decision) is the platform's, a file's text
 * put beside a message is the file's, and the rest is what the person
 * typed. `nudges` are the texts the turn itself may yet add.
 */
export function userTextOrigin(
  rows: readonly StoredMessage[],
  nudges: readonly string[] = []
): (text: string) => InputBucket {
  const platformTexts = new Set(nudges);
  for (const row of rows) {
    if (row.role !== 'user' || row.kind === 'prompt' || row.kind === 'tool_results') continue;
    for (const block of row.blocks) if (block.type === 'text') platformTexts.add(block.text);
  }
  return (text) =>
    platformTexts.has(text)
      ? 'platform'
      : text.startsWith('<attachment ') || text.startsWith('<attachments ')
        ? 'files'
        : 'userMessages';
}

type PromptVariant = Partial<SystemPromptInput> & { space?: SystemPromptInput['space'] };

let namedTools: Set<string> | null = null;

/**
 * Every tool name some chat's system prompt spells out: the prompt with
 * everything on, for an ordinary chat, a voice one, and a code space in
 * each of its states. A tool the model is told to call by name has to be
 * declared for it to call (tool-offer.ts), whatever its use.
 */
export function toolsNamedInPrompts(): ReadonlySet<string> {
  if (namedTools) return namedTools;
  const everything: SystemPromptInput = {
    personName: null,
    orgName: null,
    space: null,
    userMemoryText: null,
    aboutPersonSurvey: true,
    chatSummary: null,
    chatFiles: [],
    hasTools: true,
    hasDiscoverableTools: true,
    hasDeferredBuiltIns: true,
    hasKnowledge: true,
    hasSandbox: true,
    hasDelegate: true,
    hasPlatformTools: true,
    hasDirectory: true,
    canRemember: true,
    filesAllowed: true,
    chartsAllowed: true,
    pythonAllowed: true,
    autoMode: true,
    now: new Date(0),
  };
  const code = { repoFullName: 'o/r', branch: 'main', notReady: null, envNames: [] };
  const inSpace = (codePart: NonNullable<SystemPromptInput['space']>['code']): PromptVariant => ({
    hasDelegate: false,
    space: { name: 's', instructions: null, memoryText: null, files: [], code: codePart },
  });
  const variants: PromptVariant[] = [
    {},
    { voice: true },
    { filesAllowed: false },
    inSpace({ ...code, ready: true, servicesEnabled: true, watchPullRequests: true }),
    inSpace({ ...code, ready: false, starting: true }),
    inSpace({ ...code, ready: true, machine: { label: 'm', root: '/r' } }),
  ];
  namedTools = new Set(
    variants.flatMap((variant) => [
      ...toolNamesIn(buildSystemPrompt({ ...everything, ...variant })),
    ])
  );
  return namedTools;
}
