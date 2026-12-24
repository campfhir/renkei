/**
 * The briefing job: writes one person's Home briefing.
 *
 * A briefing is read for the person, as the person. For each connector
 * that offers a summary (@renkei/briefing's CONNECTOR_SUMMARIES) and that
 * they have connected and not left out, a DIGEST run reads that connector
 * alone: its MCP token names that connector's read tools and nothing
 * else, so no digest can reach another system or change anything. Each
 * reports in plain text; a MERGE run puts the reports together into the
 * document Home draws (write_briefing), sorted by what matters and with
 * no word about where anything came from.
 *
 * What it keeps to:
 *
 *  - THEIR KEY: tools open the person's own grants, which needs their key
 *    delegated to automation, as an agent run does (engine.ts). Without it
 *    nothing is read; the row says 'needs-sign-in' and the old briefing
 *    stands until they next sign in.
 *  - THE ORGANIZATION'S MODEL: the one it chose for briefings, else its
 *    default; never the one the person picked for their chats. A connector
 *    that needs a BAA-covered model sits out on one that is not.
 *  - NOT THEIR LIMITS: every call is on the ledger under the purpose
 *    'briefing', which the token limits leave out. The limit is not
 *    checked here either: a person over theirs is still briefed.
 *  - SEALED: a digest and the briefing are stored under the person's
 *    automation key (delegate-client's sealForSubject).
 *
 * One connector failing does not cost the person their briefing: its last
 * digest stands in, marked with when it was read. Nothing new anywhere is
 * a briefing too: an empty one, written without asking the model.
 *
 * A REDRAFT is the merge run alone, after the person marked something
 * done: the digests as they were last read, the briefing as it stands and
 * what is done, in one model call. It reads no connector, so what is new
 * since is still new to the next full briefing, and the briefing keeps the
 * time it was written.
 */

import { actorAttrs, getDataStore } from '@renkei/db';
import {
  contextWindowOfLlm,
  fitMessages,
  phiCoveredModelRefusal,
  resolveAgentLlm,
  transcriptBudgetChars,
  type LlmContentBlock,
  type LlmMessage,
  type LlmToolDef,
  type LlmUsage,
  type ResolvedLlm,
} from '@renkei/agent-llm';
import { untrustedBlock } from '@renkei/agents/run-prompts';
import { recordLlmCall } from '@renkei/agents/runs';
import {
  summaryFor,
  DIGEST_CHARS,
  DIGEST_TOOL_CALLS,
  DIGEST_TASK,
  EMPTY_BRIEFING,
  NOTHING_NEW,
  WRITE_BRIEFING_DEF,
  WRITE_SPOKEN_BRIEFING_DEF,
  WRITE_BRIEFING_TOOL,
  digestSystemPrompt,
  doneSince,
  heldToDone,
  knowsWhatIsDone,
  mergeSystemPrompt,
  mergeTask,
  needsScript,
  parseBriefingDocument,
  parseDoneItem,
  plainScript,
  type BriefingDocument,
  type ConnectorSummary,
  type DigestNote,
  type DoneEntry,
} from '@renkei/briefing';
import { briefingSince, nextBriefingAt } from '@renkei/briefing/schedule';
import { delegateClient } from '@renkei/delegate-client';
import { isRecord } from '@renkei/guards';
import { getOrgSettings, type BriefingConnectorRule } from '@renkei/settings';
import { connectorKeyForTool } from '@renkei/tool-outcomes';
import { getBriefingPrefs, getZonedBriefingPrefs } from '@renkei/user-prefs';
import { AgentMcpClient, type McpClient, type McpToolInfo, type McpToolResult } from './mcp-client';
import { mintRunToken, revokeRunToken } from './token';
import { logger } from './logger';

/** Model turns a digest gets beyond its tool calls: one to start on, one to report in. */
const DIGEST_SPARE_TURNS = 2;
/** Digests read at once. */
const DIGESTS_AT_ONCE = 3;
/** What one tool result may add to a digest's conversation. */
const TOOL_RESULT_CHARS = 12_000;
/** A digest's system prompt and tool list, generously: its budget's fixed part. */
const DIGEST_FIXED_CHARS = 40_000;
/** Every token of one briefing outlives the slowest it could be. */
const TOKEN_TTL_SECONDS = 20 * 60;

/**
 * Why no briefing was written, as the row keeps it for Home: 'needs-sign-in'
 * asks the person to sign in, the rest read as "could not be updated".
 */
export type BriefingFailure = 'needs-sign-in' | 'no-model' | 'model-failed' | 'unreadable';

export interface BriefingDeps {
  /** Base URL the worker reaches the web app on (RENKEI_WEB_INTERNAL_URL). */
  webBaseUrl: string;
  createMcpClient?: (token: string, webBaseUrl: string) => McpClient;
  mintToken?: typeof mintRunToken;
  revokeToken?: typeof revokeRunToken;
  resolveLlm?: typeof resolveAgentLlm;
  /** The clock, for tests. */
  now?: () => number;
}

/** Thrown for what a later attempt may not meet: the queue retries the job. */
class TransientFailure extends Error {}

type ToolUseBlock = Extract<LlmContentBlock, { type: 'tool_use' }>;
type ToolResultBlock = Extract<LlmContentBlock, { type: 'tool_result' }>;

/** One connector to read: its key, what its summary says, and the tools it is read with. */
interface Source {
  connector: string;
  summary: ConnectorSummary;
  tools: McpToolInfo[];
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [truncated]` : text;
}

/** Minutes after midnight as a clock says them: 480 is "08:00". */
function clockOf(minutes: number): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

function textOf(result: McpToolResult): string {
  return result.content
    .flatMap((block) => (typeof block.text === 'string' ? [block.text] : []))
    .join('\n');
}

function repliedText(content: LlmContentBlock[]): string {
  return content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim();
}

function parsed(text: string | null): unknown {
  try {
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/** Run `work` over `items`, a few at a time, answers in the items' order. */
async function inTurns<Item, Answer>(
  items: readonly Item[],
  atOnce: number,
  work: (item: Item) => Promise<Answer>
): Promise<Answer[]> {
  const answers: Answer[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      answers[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, worker));
  return answers;
}

/**
 * The connectors to read for a person: those with a summary the
 * organization allows in briefings (`rules`; looking for what the person
 * wrote, `own`, or else the organization), whose read tools their token lists (so: enabled for them and
 * connected), less the ones they left out. By connector key, so the order
 * is the same each time.
 */
export function sourcesOf(
  listed: readonly McpToolInfo[],
  excluded: readonly string[],
  rules: Readonly<Record<string, BriefingConnectorRule>> = {},
  own: Readonly<Record<string, string>> = {}
): Source[] {
  const found = new Map<string, { summary: ConnectorSummary; tools: McpToolInfo[] }>();
  for (const tool of listed) {
    if (tool.kind !== 'read') continue;
    const connector = connectorKeyForTool(tool.name);
    if (!connector || excluded.includes(connector)) continue;
    const summary = summaryFor(connector, rules, own);
    if (!summary) continue;
    const source = found.get(connector) ?? { summary, tools: [] };
    source.tools.push(tool);
    found.set(connector, source);
  }
  return [...found.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([connector, source]) => ({ connector, ...source }));
}

/** What a full briefing and a redraft share: the model, the merge, and the person's sealed rows. */
function briefingParts(deps: Pick<BriefingDeps, 'resolveLlm' | 'now'>) {
  const store = () => getDataStore();
  const resolveLlm = deps.resolveLlm ?? resolveAgentLlm;
  const now = deps.now ?? (() => Date.now());

  /** Whether the person's key is there to read and write for them. */
  async function keyDelegated(subject: string): Promise<boolean> {
    const key = await delegateClient().keyStatus(subject);
    if (!key.ok) throw new TransientFailure('key service unavailable');
    return (
      key.val.enrolled &&
      (key.val.automationInstances.length > 0 || key.val.sessionInstances.length > 0)
    );
  }

  /** The model the organization has its briefings written with; null when it has none at all. */
  async function briefingLlm(modelId: string): Promise<ResolvedLlm | null> {
    const llm = await resolveLlm(modelId || null);
    if (llm.ok) return llm.val;
    if (llm.err.type === 'DB_ERROR') throw new TransientFailure('model config unavailable');
    return null;
  }

  /** What the person marked done and is still to be left out, the latest first. */
  async function whatIsDone(subject: string): Promise<DoneEntry[]> {
    const rows = await store().briefings.listDone(subject, doneSince(new Date(now())));
    const opened = await delegateClient().openForSubject(
      subject,
      rows.map((row) => row.content)
    );
    if (!opened.ok) throw new TransientFailure('key service could not open what is done');
    return rows.map((row, index) => ({
      id: row.id,
      doneAt: row.doneAt,
      // One that would not open names nothing, but still counts as known.
      ...(parseDoneItem(parsed(opened.val[index])) ?? { title: '(unreadable)', detail: null }),
    }));
  }

  /** One model call's spend, on the ledger apart from the person's limits. Best effort. */
  async function recordUsage(
    subject: string,
    usage: LlmUsage,
    llm: ResolvedLlm,
    durationMs: number
  ): Promise<void> {
    if (usage.inputTokens === 0 && usage.outputTokens === 0) return;
    const ledger = await recordLlmCall({
      subject,
      agentId: null,
      purpose: 'briefing',
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      durationMs,
      ...(typeof usage.cacheReadInputTokens === 'number'
        ? { cacheReadInputTokens: usage.cacheReadInputTokens }
        : {}),
      ...(typeof usage.cacheWriteInputTokens === 'number'
        ? { cacheWriteInputTokens: usage.cacheWriteInputTokens }
        : {}),
      model: { provider: llm.providerName, model: llm.model, llmModelId: llm.modelConfigId },
    });
    if (!ledger.ok) {
      logger.warn(
        "{actor}'s briefing: a model call's token usage was not written to the ledger; the briefing goes on and the usage report undercounts",
        {
          component: 'worker-agents/briefing',
          ...(await actorAttrs(subject)),
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        }
      );
    }
  }

  /** The notes put together into the document; null when the model did not hand one over. */
  async function merge(input: {
    subject: string;
    person: string;
    notes: DigestNote[];
    llm: ResolvedLlm;
    timeZone: string;
    seenTimeZone: string | null;
    done: DoneEntry[];
    /** They have it read to them: the script is written too. */
    spoken: boolean;
    /** The briefing as it stands, for a redraft: what is not done keeps its words. */
    standing?: BriefingDocument;
  }): Promise<BriefingDocument | null> {
    const { llm } = input;
    const startedAt = now();
    const task = mergeTask(input.notes, input.timeZone, {
      done: input.done,
      standing: input.standing,
    });
    const completion = await llm.provider.complete({
      system: mergeSystemPrompt({
        person: input.person,
        now: new Date(now()).toISOString(),
        timeZone: input.timeZone,
        seenTimeZone: input.seenTimeZone,
        spoken: input.spoken,
      }),
      messages: [{ role: 'user', content: [{ type: 'text', text: task }] }],
      tools: [input.spoken ? WRITE_SPOKEN_BRIEFING_DEF : WRITE_BRIEFING_DEF],
      toolChoice: { name: WRITE_BRIEFING_TOOL },
      maxTokens: llm.maxOutputTokens,
      ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
    });
    if (!completion.ok) {
      const kind = completion.err.type;
      if (kind === 'rate_limit' || kind === 'overloaded' || kind === 'network') {
        throw new TransientFailure(`briefing model ${kind}`);
      }
      logger.warn(
        "{actor}'s briefing: the model call putting it together failed ({kind}: {error}); no new one was written",
        {
          component: 'worker-agents/briefing',
          ...(await actorAttrs(input.subject)),
          model: llm.model,
          kind,
          error: clip(completion.err.message ?? 'no detail', 300),
        }
      );
      return null;
    }
    await recordUsage(input.subject, completion.val.usage, llm, now() - startedAt);
    const use = completion.val.content.find(
      (block): block is ToolUseBlock =>
        block.type === 'tool_use' && block.name === WRITE_BRIEFING_TOOL
    );
    const document = use ? parseBriefingDocument(use.input) : null;
    if (!document) {
      logger.warn(
        "{actor}'s briefing: the model answered without handing one over (it stopped at {stopReason}); no new one was written",
        {
          component: 'worker-agents/briefing',
          ...(await actorAttrs(input.subject)),
          model: llm.model,
          stopReason: completion.val.stopReason,
          outputTokens: completion.val.usage.outputTokens,
          maxOutputTokens: llm.maxOutputTokens,
        }
      );
    }
    return document;
  }

  /** One value under the person's automation key. */
  async function seal(subject: string, value: string): Promise<string> {
    const sealed = await delegateClient().sealForSubject(subject, [value], 'automation');
    if (!sealed.ok) throw new TransientFailure('key service could not seal the briefing');
    return sealed.val[0];
  }

  return { store, now, keyDelegated, briefingLlm, whatIsDone, recordUsage, merge, seal };
}

/**
 * A briefing as it is stored: with the zone its times are in, what it was
 * written knowing, and its script when they have it read to them.
 */
function storedDocument(
  handedOver: BriefingDocument,
  written: { timeZone: string; done: DoneEntry[]; spoken: boolean }
): string {
  const document = heldToDone(handedOver, written.done);
  return JSON.stringify({
    ...document,
    timeZone: written.timeZone,
    doneIds: written.done.map((entry) => entry.id),
    // A model that left the script out does not leave them with nothing to hear.
    spoken: needsScript(document, written.spoken)
      ? plainScript(document)
      : written.spoken
        ? document.spoken
        : null,
  });
}

export function createBriefingHandler(deps: BriefingDeps) {
  const createClient =
    deps.createMcpClient ??
    ((token: string, base: string) =>
      new AgentMcpClient(`${base.replace(/\/+$/, '')}/api/mcp/mcp`, token));
  const mint = deps.mintToken ?? mintRunToken;
  const revoke = deps.revokeToken ?? revokeRunToken;
  const { store, now, keyDelegated, briefingLlm, whatIsDone, recordUsage, merge, seal } =
    briefingParts(deps);

  /**
   * Read one connector and report. Null when its model call failed for
   * good: the caller falls back on the connector's last digest.
   */
  async function digest(input: {
    subject: string;
    person: string;
    source: Source;
    mcp: McpClient;
    llm: ResolvedLlm;
    since: Date;
    timeZone: string;
    /** The person's working day, as minutes after midnight in their zone. */
    workday: { from: number; to: number };
  }): Promise<string | null> {
    const { source, llm, mcp } = input;
    const defs: LlmToolDef[] = source.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }));
    const allowed = new Set(source.tools.map((tool) => tool.name));
    const toolCalls = source.summary.toolCalls ?? DIGEST_TOOL_CALLS;
    // A model that makes one call a turn still gets to spend them all.
    const turns = toolCalls + DIGEST_SPARE_TURNS;
    const system = digestSystemPrompt({
      person: input.person,
      label: source.summary.label,
      lookFor: source.summary.lookFor,
      since: input.since.toISOString(),
      now: new Date(now()).toISOString(),
      timeZone: input.timeZone,
      workdayFrom: clockOf(input.workday.from),
      workdayTo: clockOf(input.workday.to),
      toolCalls,
    });
    const messages: LlmMessage[] = [
      { role: 'user', content: [{ type: 'text', text: DIGEST_TASK }] },
    ];
    let calls = 0;
    let wrapUp = false;

    for (let turn = 1; turn <= turns; turn += 1) {
      const startedAt = now();
      const completion = await llm.provider.complete({
        system,
        messages: fitMessages(
          messages,
          transcriptBudgetChars({
            contextWindowTokens: contextWindowOfLlm(llm),
            maxOutputTokens: llm.maxOutputTokens,
            fixedChars: DIGEST_FIXED_CHARS,
          })
        ).messages,
        // Once told to wrap up, it can only answer. The tools stay declared:
        // the model's thinking is signed against them, and a call without
        // them is refused.
        tools: defs,
        toolChoice: wrapUp ? 'none' : 'auto',
        promptCache: true,
        maxTokens: llm.maxOutputTokens,
        ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
      });
      if (!completion.ok) {
        const kind = completion.err.type;
        // Moment-bound: the whole job goes back to the queue for a later try.
        if (kind === 'rate_limit' || kind === 'overloaded' || kind === 'network') {
          throw new TransientFailure(`briefing model ${kind}`);
        }
        logger.warn(
          "{actor}'s briefing: the model call reading their {source} failed ({kind}); that part keeps what it last said",
          {
            component: 'worker-agents/briefing',
            ...(await actorAttrs(input.subject)),
            connector: source.connector,
            source: source.summary.label,
            kind,
            error: clip(completion.err.message ?? '', 300),
          }
        );
        return null;
      }
      await recordUsage(input.subject, completion.val.usage, llm, now() - startedAt);

      const content = completion.val.content;
      const uses = content.filter((block): block is ToolUseBlock => block.type === 'tool_use');
      if (uses.length === 0 || wrapUp) return clip(repliedText(content), DIGEST_CHARS);

      messages.push({ role: 'assistant', content });
      const results: ToolResultBlock[] = [];
      let spent = false;
      for (const use of uses) {
        if (!allowed.has(use.name)) {
          results.push({
            type: 'tool_result',
            toolUseId: use.id,
            content: `The tool "${use.name}" is not available to you.`,
            isError: true,
          });
          continue;
        }
        if (calls >= toolCalls) {
          spent = true;
          results.push({
            type: 'tool_result',
            toolUseId: use.id,
            content: `Not made: your ${toolCalls} tool calls are spent.`,
            isError: true,
          });
          continue;
        }
        calls += 1;
        results.push(await callTool(mcp, use));
      }
      const blocks: LlmContentBlock[] = [...results];
      if (spent || turn === turns - 1) {
        wrapUp = true;
        blocks.push({
          type: 'text',
          text: 'Stop here: no further tool call will be made. Write your report now from what you have.',
        });
      }
      messages.push({ role: 'user', content: blocks });
    }
    return null;
  }

  async function callTool(mcp: McpClient, use: ToolUseBlock): Promise<ToolResultBlock> {
    let result: McpToolResult;
    try {
      result = await mcp.callTool(use.name, isRecord(use.input) ? use.input : {});
    } catch (error) {
      return {
        type: 'tool_result',
        toolUseId: use.id,
        content: `The tool could not be reached: ${error instanceof Error ? error.message : String(error)}`,
        isError: true,
      };
    }
    return {
      type: 'tool_result',
      toolUseId: use.id,
      // Fenced as data (untrusted.ts): a result can carry a stranger's words.
      content: untrustedBlock(`tool:${use.name}`, clip(textOf(result), TOOL_RESULT_CHARS)),
      ...(result.isError ? { isError: true } : {}),
    };
  }

  /** What the connectors that failed this time last said, by connector. */
  async function lastDigests(
    subject: string,
    connectors: readonly string[]
  ): Promise<Map<string, { report: string; generatedAt: Date }>> {
    const kept = new Map<string, { report: string; generatedAt: Date }>();
    if (connectors.length === 0) return kept;
    const rows = (await store().briefings.listDigests(subject)).filter((row) =>
      connectors.includes(row.connector)
    );
    const opened = await delegateClient().openForSubject(
      subject,
      rows.map((row) => row.content)
    );
    if (!opened.ok) return kept;
    rows.forEach((row, index) => {
      const report = opened.val[index];
      if (report) kept.set(row.connector, { report, generatedAt: row.generatedAt });
    });
    return kept;
  }

  async function write(subject: string): Promise<BriefingFailure | 'written'> {
    const briefings = store().briefings;
    const who = await actorAttrs(subject);
    const prefs = await getZonedBriefingPrefs(subject, { fresh: true });

    const settings = await getOrgSettings();
    if (!settings.ok) throw new TransientFailure('organization settings unavailable');
    const timeZone = prefs.timeZone ?? settings.val.tokenLimitTimeZone;
    // Asked for before the sweep got to them (a refresh on their first
    // visit): they get their row here, due at the first of their times.
    await briefings.enroll(subject, nextBriefingAt(prefs, new Date(now()), timeZone));

    if (!(await keyDelegated(subject))) return 'needs-sign-in';

    const llm = await briefingLlm(settings.val.briefingModelId);
    if (!llm) return 'no-model';

    const startedAt = new Date(now());
    const last = await briefings.get(subject);
    await briefings.start(subject, startedAt);
    const since = briefingSince(last?.generatedAt ?? null, startedAt);
    const person = who.user;

    const minted: string[] = [];
    const mintFor = async (tools?: string[]) => {
      const token = await mint({
        subject,
        // As the PERSON: their own grants, with no agent between.
        agentId: null,
        ttlSeconds: TOKEN_TTL_SECONDS,
        ...(tools ? { tools } : {}),
      });
      minted.push(token);
      return token;
    };

    try {
      // The probe names no tools, so it lists everything the person can
      // reach: how the job learns which connectors they have and which of
      // each one's tools only read. No model ever holds it.
      const probe = createClient(await mintFor(), deps.webBaseUrl);
      await probe.initialize();
      const sources = sourcesOf(
        await probe.listTools(),
        prefs.excludedConnectors,
        settings.val.briefingConnectors,
        prefs.lookFor
      ).filter(
        (source) =>
          // A connector that wants a covered model sits out on one that is not.
          !phiCoveredModelRefusal(
            settings.val.phiConnectorsRequireCoveredModel,
            source.tools.map((tool) => tool.name),
            llm
          )
      );

      const reports = await inTurns(sources, DIGESTS_AT_ONCE, async (source) => {
        // This digest's token: this connector's read tools and no other.
        const mcp = createClient(
          await mintFor(source.tools.map((tool) => tool.name)),
          deps.webBaseUrl
        );
        await mcp.initialize();
        return digest({
          subject,
          person,
          source,
          mcp,
          llm,
          since,
          timeZone,
          workday: { from: prefs.activeFrom, to: prefs.activeTo },
        });
      });

      const failed = sources.flatMap((source, index) =>
        reports[index] === null ? [source.connector] : []
      );
      const kept = await lastDigests(subject, failed);
      const notes: DigestNote[] = [];
      for (const [index, source] of sources.entries()) {
        const report = reports[index];
        if (report !== null) {
          await briefings.saveDigest({
            subject,
            connector: source.connector,
            content: await seal(subject, report),
            generatedAt: startedAt,
          });
        }
        const note =
          report !== null ? { report, generatedAt: startedAt } : kept.get(source.connector);
        if (note && note.report && note.report !== NOTHING_NEW) {
          notes.push({
            label: source.summary.label,
            report: note.report,
            generatedAt: note.generatedAt.toISOString(),
          });
        }
      }
      // A connector they disconnected or left out must not keep speaking.
      await briefings.deleteDigestsExcept(
        subject,
        sources.map((source) => source.connector)
      );

      // Every connector failed and none had anything kept: the old briefing stands.
      if (sources.length > 0 && failed.length === sources.length && notes.length === 0) {
        return 'model-failed';
      }
      await briefings.deleteDoneBefore(subject, doneSince(startedAt));
      const done = await whatIsDone(subject);
      const document =
        notes.length === 0
          ? EMPTY_BRIEFING
          : await merge({
              subject,
              person,
              notes,
              llm,
              timeZone,
              seenTimeZone: prefs.seenTimeZone,
              done,
              spoken: prefs.readAloud,
            });
      if (!document) return 'unreadable';

      await briefings.save(subject, {
        // Its times are words in this zone, whatever zone it is later read in.
        content: await seal(
          subject,
          storedDocument(document, { timeZone, done, spoken: prefs.readAloud })
        ),
        generatedAt: startedAt,
      });
      logger.info('{actor} has a new briefing, read from {sources} of their connectors', {
        component: 'worker-agents/briefing',
        ...who,
        sources: sources.length,
        connectors: sources.map((source) => source.connector),
        stale: failed,
        quiet: notes.length === 0,
        durationMs: now() - startedAt.getTime(),
      });
      return 'written';
    } finally {
      await Promise.all(minted.map((token) => revoke(token)));
    }
  }

  return async function handleBriefing(event: {
    payload: unknown;
  }): Promise<'skipped' | undefined> {
    const subject =
      isRecord(event.payload) && typeof event.payload.subject === 'string'
        ? event.payload.subject
        : '';
    if (!subject) {
      // A malformed pointer can never become valid; log and complete.
      logger.error('a briefing job arrived naming no person; it was dropped', {
        component: 'worker-agents/briefing',
      });
      return 'skipped';
    }
    // Turned off between the sweep and now, by them or for everyone: nothing is read.
    if (!(await getBriefingPrefs(subject, { fresh: true })).enabled) return 'skipped';
    const org = await getOrgSettings();
    if (org.ok && !org.val.briefingEnabled) return 'skipped';

    let outcome: BriefingFailure | 'written';
    try {
      outcome = await write(subject);
    } catch (error) {
      // The row stops saying one is being written; the queue tries again.
      await getDataStore().briefings.fail(subject, 'model-failed');
      throw error;
    }
    if (outcome === 'written') return undefined;

    await getDataStore().briefings.fail(subject, outcome);
    logger.info(
      outcome === 'needs-sign-in'
        ? "{actor}'s briefing was not written: their encryption key is not delegated to automation; the last one stands until they next sign in"
        : "{actor}'s briefing was not written ({reason}); the last one stands",
      { component: 'worker-agents/briefing', ...(await actorAttrs(subject)), reason: outcome }
    );
    return 'skipped';
  };
}

/** The digests as they were last read, for the connectors a briefing may still speak of. */
async function standingNotes(
  subject: string,
  excluded: readonly string[],
  rules: Readonly<Record<string, BriefingConnectorRule>>
): Promise<DigestNote[]> {
  const rows = (await getDataStore().briefings.listDigests(subject)).filter(
    (row) => !excluded.includes(row.connector)
  );
  const opened = await delegateClient().openForSubject(
    subject,
    rows.map((row) => row.content)
  );
  if (!opened.ok) throw new TransientFailure('key service could not open the last digests');
  return rows.flatMap((row, index) => {
    const summary = summaryFor(row.connector, rules);
    const report = opened.val[index];
    if (!summary || !report || report === NOTHING_NEW) return [];
    return [{ label: summary.label, report, generatedAt: row.generatedAt.toISOString() }];
  });
}

/**
 * The redraft job: the person's briefing without what they marked done,
 * with what they put back, or with a script once they have it read aloud. Nothing to do is the usual end of a second
 * press: the first job already knew of it.
 */
export function createBriefingRedraftHandler(deps: Pick<BriefingDeps, 'resolveLlm' | 'now'> = {}) {
  const { store, now, keyDelegated, briefingLlm, whatIsDone, merge, seal } = briefingParts(deps);

  async function redraft(subject: string): Promise<BriefingFailure | 'nothing-to-do' | 'written'> {
    const prefs = await getZonedBriefingPrefs(subject, { fresh: true });
    const settings = await getOrgSettings();
    if (!settings.ok) throw new TransientFailure('organization settings unavailable');
    if (!prefs.enabled || !settings.val.briefingEnabled) return 'nothing-to-do';

    const row = await store().briefings.get(subject);
    if (!row?.content || !row.generatedAt) return 'nothing-to-do';
    if (!(await keyDelegated(subject))) return 'needs-sign-in';

    const opened = await delegateClient().openForSubject(subject, [row.content]);
    if (!opened.ok) throw new TransientFailure('key service could not open the briefing');
    const standing = parseBriefingDocument(parsed(opened.val[0]));
    if (!standing) return 'unreadable';
    const done = await whatIsDone(subject);
    if (knowsWhatIsDone(standing, done) && !needsScript(standing, prefs.readAloud)) {
      return 'nothing-to-do';
    }

    const notes = await standingNotes(
      subject,
      prefs.excludedConnectors,
      settings.val.briefingConnectors
    );
    if (notes.length === 0) return 'nothing-to-do';
    const llm = await briefingLlm(settings.val.briefingModelId);
    if (!llm) return 'no-model';

    const who = await actorAttrs(subject);
    const startedAt = now();
    const timeZone = prefs.timeZone ?? settings.val.tokenLimitTimeZone;
    const document = await merge({
      subject,
      person: who.user,
      notes,
      llm,
      timeZone,
      seenTimeZone: prefs.seenTimeZone,
      done,
      spoken: prefs.readAloud,
      standing,
    });
    if (!document) return 'unreadable';
    await store().briefings.redraft(
      subject,
      row.generatedAt,
      await seal(subject, storedDocument(document, { timeZone, done, spoken: prefs.readAloud }))
    );
    logger.info("{actor}'s briefing was put together again with {done} things marked done", {
      component: 'worker-agents/briefing',
      ...who,
      done: done.length,
      durationMs: now() - startedAt,
    });
    return 'written';
  }

  return async function handleRedraft(event: { payload: unknown }): Promise<'skipped' | undefined> {
    const subject =
      isRecord(event.payload) && typeof event.payload.subject === 'string'
        ? event.payload.subject
        : '';
    if (!subject) {
      logger.error('a briefing redraft arrived naming no person; it was dropped', {
        component: 'worker-agents/briefing',
      });
      return 'skipped';
    }
    const outcome = await redraft(subject);
    if (outcome === 'written') return undefined;
    if (outcome !== 'nothing-to-do') {
      logger.warn(
        "{actor}'s briefing was not put together again ({reason}); it stands, with what they marked done crossed off",
        { component: 'worker-agents/briefing', ...(await actorAttrs(subject)), reason: outcome }
      );
    }
    return 'skipped';
  };
}
