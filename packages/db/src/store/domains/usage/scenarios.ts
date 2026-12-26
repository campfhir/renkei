/**
 * Every window is read at NOW, a Wednesday afternoon in mid-March (New
 * York is ten days into daylight time, so its 30-day window starts before
 * the change). Rows sit at UTC noon of a day `k` days back, well clear of
 * any midnight in the zones used here, plus a few exactly on a UTC
 * midnight to pin the bounds (start inclusive, end exclusive) in UTC; the
 * edge scenarios put rows a millisecond either side of the local
 * midnights that start and end the New York and Kolkata windows.
 */

import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import type { UsageWindow } from './types';

const DAY = 86_400_000;
const NOW = new Date('2026-03-18T15:30:00.000Z');
const midnight = Math.floor(NOW.getTime() / DAY) * DAY;
/** `k` days before NOW's UTC date, at `hour` UTC. */
const ago = (k: number, hour = 12, ms = 0) => new Date(midnight - k * DAY + hour * 3_600_000 + ms);

const id = (prefix: string, n: number) =>
  `00000000-0000-4000-8000-${prefix}${String(n).padStart(12 - prefix.length, '0')}`;
const agent = (n: number) => id('a9', n);
const chat = (n: number) => id('c9', n);

const windowOf = (days: number, endOffsetDays: number, timeZone: string): UsageWindow => ({
  span: { days, endOffsetDays },
  timeZone,
  now: NOW,
});
const week = windowOf(7, 0, 'UTC');
const yesterday = windowOf(1, 1, 'UTC');
const today = windowOf(1, 0, 'UTC');
/** From local midnight of 17 February (05:00Z, standard time), open-ended. */
const york = windowOf(30, 0, 'America/New_York');
/** Local 14–16 March: from 13 March 18:30Z up to 16 March 18:30Z. */
const kolkata = windowOf(3, 2, 'Asia/Kolkata');
const WINDOWS = [week, yesterday, today, york, kolkata];

/** The same span read at the real clock, for what a store method just recorded (dated now). */
const live = ({ span, timeZone }: UsageWindow): UsageWindow => ({
  span,
  timeZone,
  now: new Date(),
});

let seq = 0;
const next = (prefix: string) => id(prefix, (seq += 1));

function run(
  agentN: number,
  owner: string,
  at: Date,
  status: string,
  extra: {
    step?: string | null;
    kind?: string | null;
    error?: string | null;
    tools?: number;
    /** What started it; a task somebody asked for is 'manual'. */
    trigger?: string;
    /** The person who asked. */
    asked?: string;
    /** The bot that handed it on. */
    by?: number;
  } = {}
) {
  return {
    run_id: next('f1'),
    agent_id: agent(agentN),
    owner_subject: owner,
    trigger_kind: extra.trigger ?? 'manual',
    asked_by_subject: extra.asked ?? null,
    asked_by_agent_id: extra.by ? agent(extra.by) : null,
    status,
    created_at: at,
    input_tokens: 100 * agentN,
    output_tokens: 10 * agentN,
    tool_calls: extra.tools ?? 2,
    step_name: extra.step ?? null,
    error_kind: extra.kind ?? null,
    outcome_code: null,
    error: extra.error ?? null,
  };
}

function llm(
  subject: string,
  at: Date,
  input: number,
  output: number,
  extra: {
    agent?: number;
    purpose?: string;
    provider?: string | null;
    model?: string | null;
    cached?: number | null;
    written?: number;
    chat?: number;
  } = {}
) {
  return {
    id: next('11'),
    subject,
    purpose: extra.purpose ?? (extra.agent ? 'agent' : 'chat'),
    agent_id: extra.agent ? agent(extra.agent) : null,
    provider: extra.provider === undefined ? 'anthropic' : extra.provider,
    model: extra.model === undefined ? 'sonnet' : extra.model,
    input_tokens: input,
    output_tokens: output,
    cache_read_input_tokens: extra.cached ?? null,
    cache_write_input_tokens: extra.written ?? null,
    chat_id: extra.chat ? chat(extra.chat) : null,
    created_at: at,
  };
}

function tool(subject: string | null, at: Date, name: string, status = 'ok', agentN?: number) {
  return {
    id: next('70'),
    subject,
    tool: name,
    connector: name.startsWith('jira') ? 'jira' : null,
    status,
    agent_id: agentN ? agent(agentN) : null,
    started_at: at,
    ended_at: at,
    duration_ms: 5,
  };
}

const fixture = {
  identities: [
    { subject: 'ann', email: 'ann@example.test', display_name: 'Ann' },
    { subject: 'bob', email: 'bob@example.test' },
    { subject: 'cat', email: 'cat@example.test' },
  ],
  agents: [
    { id: agent(1), name: 'triage', owner_subject: 'ann', enabled: true, tools: [] },
    { id: agent(2), name: 'digest', owner_subject: 'ann', enabled: false, tools: [] },
    { id: agent(3), name: 'bob bot', owner_subject: 'bob', enabled: true, tools: [] },
    { id: agent(4), name: 'alpha', owner_subject: 'ann', enabled: true, tools: [] },
  ],
  spaces: [
    { id: id('b9', 1), name: 'code', owner_subject: 'ann', kind: 'code' },
    { id: id('b9', 2), name: 'notes', owner_subject: 'ann' },
  ],
  chats: [
    { id: chat(1), owner_subject: 'ann' },
    { id: chat(2), owner_subject: 'ann', space_id: id('b9', 1) },
    { id: chat(3), owner_subject: 'ann', space_id: id('b9', 2) },
    { id: chat(4), owner_subject: 'bob' },
  ],
  chat_turns: [
    {
      id: next('d1'),
      chat_id: chat(1),
      status: 'completed',
      started_at: ago(0),
      input_tokens: 10,
      output_tokens: 1,
    },
    {
      id: next('d1'),
      chat_id: chat(1),
      status: 'completed',
      started_at: ago(1),
      input_tokens: 20,
      output_tokens: 2,
    },
    {
      id: next('d1'),
      chat_id: chat(2),
      status: 'completed',
      started_at: ago(2),
      input_tokens: 30,
      output_tokens: 3,
    },
    {
      id: next('d1'),
      chat_id: chat(3),
      status: 'completed',
      started_at: ago(3),
      input_tokens: 40,
      output_tokens: 4,
    },
    {
      id: next('d1'),
      chat_id: chat(4),
      status: 'completed',
      started_at: ago(1, 0),
      input_tokens: 50,
      output_tokens: 5,
    },
    {
      id: next('d1'),
      chat_id: chat(4),
      status: 'completed',
      started_at: ago(0, 0),
      input_tokens: 60,
      output_tokens: 6,
    },
    {
      id: next('d1'),
      chat_id: chat(4),
      status: 'completed',
      started_at: ago(6, 0),
      input_tokens: 70,
      output_tokens: 7,
    },
    {
      id: next('d1'),
      chat_id: chat(4),
      status: 'completed',
      started_at: ago(6, 0, -1),
      input_tokens: 80,
      output_tokens: 8,
    },
    {
      id: next('d1'),
      chat_id: chat(1),
      status: 'completed',
      started_at: ago(40),
      input_tokens: 90,
      output_tokens: 9,
    },
  ],
  llm_calls: [
    llm('ann', ago(0), 100, 10, { agent: 1, cached: 40, written: 15 }),
    llm('ann', ago(1), 200, 20, { agent: 1, model: 'opus' }),
    llm('ann', ago(1), 50, 5, { agent: 2, provider: null, model: null }),
    llm('ann', ago(2), 70, 7, { chat: 1, cached: 30, written: 20 }),
    llm('bob', ago(1, 0), 300, 30, { agent: 3, provider: 'openai', model: 'gpt' }),
    llm('bob', ago(3), 1, 1, { purpose: 'optimize', provider: null, model: null, cached: 0 }),
    llm('cat', ago(5), 220, 0, { model: 'opus' }),
    llm('cat', ago(50), 999, 999),
  ],
  agent_run_log: [
    run(1, 'ann', ago(0), 'succeeded', { asked: 'ann' }),
    run(1, 'ann', ago(1), 'succeeded', { tools: 5, asked: 'bob' }),
    run(1, 'ann', ago(1, 6), 'failed', { step: 'Find', kind: 'tool', error: 'older' }),
    run(1, 'ann', ago(1, 18), 'failed', {
      step: 'Find',
      kind: 'tool',
      error: 'newer',
      asked: 'bob',
    }),
    run(1, 'ann', ago(2), 'failed', { step: null, kind: 'timeout', error: 'slow', by: 4 }),
    run(1, 'ann', ago(2), 'succeeded', { trigger: 'event' }),
    run(2, 'ann', ago(1), 'failed', { step: 'Send', kind: 'tool', error: 'off agent' }),
    run(3, 'bob', ago(1), 'succeeded', { tools: 0 }),
    run(3, 'bob', ago(2), 'succeeded', { tools: 0 }),
    run(3, 'bob', ago(3), 'succeeded', { tools: 0 }),
    run(4, 'ann', ago(20), 'failed', { step: 'Old', kind: 'x', error: 'long ago' }),
  ],
  tool_calls: [
    tool('ann', ago(0), 'jira_search'),
    tool('ann', ago(1), 'jira_search', 'error'),
    tool('ann', ago(1), 'web_search', 'ok', 1),
    tool('bob', ago(2), 'web_search'),
    tool('bob', ago(2), 'jira_get', 'denied'),
    tool(null, ago(3), 'jira_get'),
    tool('ann', ago(9), 'jira_search'),
  ],
  image_usage: [
    {
      subject: 'ann',
      surface: 'chat',
      images: 2,
      image_bytes: '5000000000',
      input_tokens: 5,
      output_tokens: 50,
      created_at: ago(0),
    },
    { subject: 'bob', surface: 'chat', images: 1, image_bytes: '300', created_at: ago(1) },
    { subject: 'ann', surface: 'chat', images: 1, image_bytes: '10', created_at: ago(30) },
  ],
  voice_usage: [
    { subject: 'ann', kind: 'speech', characters: 120, audio_ms: 4000, created_at: ago(0) },
    { subject: 'ann', kind: 'speech', characters: 80, audio_ms: 2000, created_at: ago(1) },
    { subject: 'ann', kind: 'transcription', audio_ms: 9000, created_at: ago(1) },
    { subject: 'bob', kind: 'transcription', audio_ms: 1000, created_at: ago(2) },
  ],
  document_usage: [
    { subject: 'ann', kind: 'ocr', pages: 12, created_at: ago(0) },
    { subject: 'ann', kind: 'summary', input_tokens: 400, output_tokens: 40, created_at: ago(1) },
    { subject: 'bob', kind: 'describe', input_tokens: 90, output_tokens: 9, created_at: ago(2) },
    { subject: 'bob', kind: 'ocr', pages: 3, created_at: ago(45) },
  ],
};

/**
 * A millisecond either side of each local midnight the edge windows turn
 * on, one chat turn each, the k-th spending 2^k input tokens so a sum
 * names the turns in it.
 */
const edges = {
  identities: fixture.identities,
  chats: [{ id: chat(1), owner_subject: 'ann' }],
  chat_turns: [
    '2026-02-17T04:59:59.999Z', // New York 16 Feb 23:59: before the 30-day window
    '2026-02-17T05:00:00.000Z', // New York 17 Feb 00:00: its first instant
    '2026-03-13T18:29:59.999Z', // Kolkata 13 Mar 23:59: before its window
    '2026-03-13T18:30:00.000Z', // Kolkata 14 Mar 00:00: its first instant
    '2026-03-16T18:29:59.999Z', // Kolkata 16 Mar 23:59: its last
    '2026-03-16T18:30:00.000Z', // Kolkata 17 Mar 00:00: past its end
    '2026-03-17T23:59:59.999Z', // UTC yesterday's last
    '2026-03-18T00:00:00.000Z', // UTC today's first; New York 17 Mar 20:00
    '2026-03-18T03:59:59.999Z', // New York 17 Mar 23:59
    '2026-03-18T04:00:00.000Z', // New York 18 Mar 00:00
    '2026-03-18T16:30:00.000Z', // an hour after NOW: an open end counts it
  ].map((at, k) => ({
    id: id('e1', k + 1),
    chat_id: chat(1),
    status: 'completed',
    started_at: new Date(at),
    input_tokens: 2 ** k,
    output_tokens: 0,
  })),
};
const EDGE_WINDOWS = [
  york,
  windowOf(1, 1, 'America/New_York'),
  windowOf(1, 0, 'America/New_York'),
  kolkata,
  yesterday,
  today,
];

const OWNERS = [null, 'ann', 'bob', 'nobody'];

/** Every window × every owner, for a method of (window, owner). */
async function grid<T>(call: (window: UsageWindow, owner: string | null) => Promise<T>) {
  const out: T[] = [];
  for (const window of WINDOWS) for (const owner of OWNERS) out.push(await call(window, owner));
  return out;
}

async function perWindow<T>(call: (window: UsageWindow) => Promise<T>) {
  const out: T[] = [];
  for (const window of WINDOWS) out.push(await call(window));
  return out;
}

export const usageScenarios: Scenario<DataStore>[] = [
  {
    method: 'usage.surfaceTokens',
    name: 'chat / space / code split, agents, images, documents, by window and owner',
    fixture,
    run: (store) => grid((w, o) => store.usage.surfaceTokens(w, o)),
  },
  {
    method: 'usage.surfaceTokens',
    name: "a window starts and ends on its zone's midnights; today's runs on past now",
    fixture: edges,
    run: async (store) => {
      const out: number[] = [];
      for (const w of EDGE_WINDOWS) out.push((await store.usage.surfaceTokens(w, null)).chat.input);
      return out;
    },
  },
  {
    method: 'usage.surfaceTokens',
    name: 'empty ledgers',
    run: (store) => store.usage.surfaceTokens(week, null),
  },
  {
    method: 'usage.activityTotals',
    name: 'runs, failures, calls, errors, reach',
    fixture,
    run: (store) => grid((w, o) => store.usage.activityTotals(w, o)),
  },
  {
    method: 'usage.activityTotals',
    name: 'what the organization spends as itself is no active user',
    fixture: {
      llm_calls: [
        llm('ann', ago(1), 10, 1),
        llm('org:background', ago(1), 10, 1, { purpose: 'agent_memory' }),
        llm('org:bots', ago(1), 10, 1, { purpose: 'run' }),
      ],
    },
    run: (store) => store.usage.activityTotals(week, null),
  },
  {
    method: 'usage.dailySeries',
    name: 'buckets by local day and hour, ascending',
    fixture,
    run: async (store) => [
      await grid((w, o) => store.usage.dailySeries(w, o, 'day')),
      await store.usage.dailySeries(week, null, 'hour'),
      await store.usage.dailySeries(york, 'ann', 'hour'),
    ],
  },
  {
    method: 'usage.dailySeries',
    name: "rows either side of a zone's midnight land on its two days",
    fixture: edges,
    run: async (store) => {
      const out: [string, number][][] = [];
      for (const w of EDGE_WINDOWS) {
        const days = await store.usage.dailySeries(w, null, 'day');
        out.push(days.map((day) => [day.day, day.chatInputTokens]));
      }
      const hours = await store.usage.dailySeries(windowOf(1, 0, 'America/New_York'), null, 'hour');
      out.push(hours.map((hour) => [hour.day, hour.chatInputTokens]));
      return out;
    },
  },
  {
    method: 'usage.spendBySubject',
    name: 'chat and agent spend per person, by subject',
    fixture,
    run: (store) => perWindow((w) => store.usage.spendBySubject(w)),
  },
  {
    method: 'usage.topAgentsByTokens',
    name: 'largest first, ties by id, bounded, with runs',
    fixture,
    run: async (store) => [
      await grid((w, o) => store.usage.topAgentsByTokens(w, o, 10)),
      await store.usage.topAgentsByTokens(week, null, 1),
    ],
  },
  {
    method: 'usage.succeededAgentRuns',
    name: 'succeeded runs per agent, at or over the minimum',
    fixture,
    run: async (store) => [
      await grid((w, o) => store.usage.succeededAgentRuns(w, o, 1)),
      await store.usage.succeededAgentRuns(week, null, 3),
      await store.usage.succeededAgentRuns(week, null, 4),
    ],
  },
  {
    method: 'usage.topTools',
    name: 'most called first, ties by tool then connector, bounded',
    fixture,
    run: async (store) => [
      await grid((w, o) => store.usage.topTools(w, o, 10)),
      await store.usage.topTools(week, null, 2),
    ],
  },
  {
    method: 'usage.toolsByCaller',
    name: 'the bots’ share of each tool, and people’s or bots’ calls alone, ranked by those',
    fixture,
    run: async (store) => ({
      together: await store.usage.toolsByCaller(week, null, 10, 'all'),
      people: await store.usage.toolsByCaller(week, null, 10, 'people'),
      bots: await store.usage.toolsByCaller(week, null, 10, 'bots'),
      annsFirst: await store.usage.toolsByCaller(week, 'ann', 1, 'all'),
    }),
  },
  {
    method: 'usage.tokensByModel',
    name: 'largest first, null model grouped, cached tokens summed',
    fixture,
    run: async (store) => [
      await grid((w, o) => store.usage.tokensByModel(w, o, 10)),
      await store.usage.tokensByModel(york, null, 2),
    ],
  },
  {
    method: 'usage.tokenBreakdown',
    name: 'buckets summed over the broken-down calls, the rest by purpose, cache beside',
    fixture: {
      llm_calls: [
        {
          ...llm('ann', ago(1), 1_000, 100, { cached: 600 }),
          cache_write_input_tokens: 50,
          platform_input_tokens: 300,
          tool_definition_input_tokens: 250,
          instruction_input_tokens: 40,
          memory_input_tokens: 10,
          file_input_tokens: 100,
          summary_input_tokens: 0,
          user_input_tokens: 60,
          tool_result_input_tokens: 200,
          reply_input_tokens: 40,
          response_output_tokens: 60,
          thinking_output_tokens: 30,
          tool_call_output_tokens: 10,
        },
        // A fold of a long chat: counted whole, in no bucket.
        llm('ann', ago(2), 500, 40, { purpose: 'compaction' }),
        // Not broken down: counted in the totals and under its purpose.
        llm('ann', ago(3), 70, 7),
        llm('bob', ago(1), 300, 30),
        // The organization's own: in its totals, in nobody's.
        llm('org:background', ago(1), 80, 8, { purpose: 'agent_memory' }),
        // Outside the week.
        llm('ann', ago(20), 999, 99),
      ],
    },
    run: async (store) => [
      await store.usage.tokenBreakdown(week, null),
      await store.usage.tokenBreakdown(week, 'ann'),
      await store.usage.tokenBreakdown(today, 'ann'),
    ],
  },
  {
    method: 'usage.voiceByKind',
    name: 'speech and transcription',
    fixture,
    run: (store) => grid((w, o) => store.usage.voiceByKind(w, o)),
  },
  {
    method: 'usage.voiceBySubject',
    name: 'per person and kind',
    fixture,
    run: (store) => perWindow((w) => store.usage.voiceBySubject(w)),
  },
  {
    method: 'usage.imageTotals',
    name: 'pictures, int8 bytes and tokens',
    fixture,
    run: (store) => grid((w, o) => store.usage.imageTotals(w, o)),
  },
  {
    method: 'usage.imageBySubject',
    name: 'per person',
    fixture,
    run: (store) => perWindow((w) => store.usage.imageBySubject(w)),
  },
  {
    method: 'usage.documentByKind',
    name: 'ocr, summary and describe',
    fixture,
    run: (store) => grid((w, o) => store.usage.documentByKind(w, o)),
  },
  {
    method: 'usage.recordDocument',
    name: 'a recorded row counts, today',
    run: async (store) => {
      await store.usage.recordDocument({
        subject: 'ann',
        artifactId: null,
        kind: 'summary',
        pages: 0,
        inputTokens: 7,
        outputTokens: 3,
      });
      return store.usage.documentByKind(live(today), 'ann');
    },
  },
  {
    method: 'usage.recordImage',
    name: 'recorded pictures count, today, per person',
    run: async (store) => {
      const picture = {
        subject: 'ann',
        surface: 'images',
        provider: 'openai',
        model: 'gpt-image-1',
        imageBytes: 2048,
        width: 1024,
        height: null,
        inputTokens: 5,
        outputTokens: 9,
      };
      await store.usage.recordImage(picture);
      await store.usage.recordImage({ ...picture, imageBytes: 10, width: null });
      await store.usage.recordImage({ ...picture, subject: 'bob', inputTokens: 0 });
      return [
        await store.usage.imageBySubject(live(today)),
        await store.usage.imageTotals(live(today), 'ann'),
        await store.usage.imageTotals(live(yesterday), 'ann'),
      ];
    },
  },
  {
    method: 'usage.recordVoice',
    name: 'recorded calls count, today, by kind and person',
    run: async (store) => {
      await store.usage.recordVoice({
        subject: 'ann',
        kind: 'speech',
        characters: 120,
        audioMs: 4000,
        provider: 'azure',
        voice: 'en-US-Ava',
        locale: 'en-US',
      });
      await store.usage.recordVoice({
        subject: 'ann',
        kind: 'transcription',
        characters: 0,
        audioMs: 1500,
        provider: 'azure',
        voice: null,
        locale: null,
      });
      await store.usage.recordVoice({
        subject: 'bob',
        kind: 'speech',
        characters: 3,
        audioMs: 10,
        provider: 'azure',
        voice: null,
        locale: 'de-DE',
      });
      return [
        await store.usage.voiceByKind(live(today), 'ann'),
        await store.usage.voiceBySubject(live(today)),
        await store.usage.voiceByKind(live(yesterday), null),
      ];
    },
  },
  {
    method: 'usage.personTotals',
    name: 'one person across ledgers, chat share',
    fixture,
    run: (store) => grid((w, o) => store.usage.personTotals(o ?? 'cat', w)),
  },
  {
    method: 'usage.botTotals',
    name: "one bot across ledgers, whoever asked; another's rows left out",
    fixture,
    run: async (store) => [
      await grid((w) => store.usage.botTotals(agent(1), w)),
      await store.usage.botTotals(agent(3), week),
    ],
  },
  {
    method: 'usage.botSeries',
    name: 'one bot by day and hour',
    fixture,
    run: async (store) => [
      await grid((w) => store.usage.botSeries(agent(1), w, 'day')),
      await store.usage.botSeries(agent(1), week, 'hour'),
    ],
  },
  {
    method: 'usage.botTopTools',
    name: "one bot's tools, most called first, bounded",
    fixture,
    run: async (store) => [
      await store.usage.botTopTools(agent(1), week, 5),
      await store.usage.botTopTools(agent(1), york, 1),
      await store.usage.botTopTools(agent(2), week, 5),
    ],
  },
  {
    method: 'usage.botTokensByModel',
    name: "one bot's models, largest first, bounded",
    fixture,
    run: async (store) => [
      await store.usage.botTokensByModel(agent(1), week, 5),
      await store.usage.botTokensByModel(agent(1), york, 1),
      await store.usage.botTokensByModel(agent(4), week, 5),
    ],
  },
  {
    method: 'usage.botAskers',
    name: 'a row per person who asked, per bot that handed on, per kind of start nobody asked for',
    fixture,
    run: async (store) => [
      await grid((w) => store.usage.botAskers(agent(1), w)),
      await store.usage.botAskers(agent(4), week),
    ],
  },
  {
    method: 'usage.personSeries',
    name: 'one person by day and hour',
    fixture,
    run: async (store) => [
      await grid((w, o) => store.usage.personSeries(o ?? 'cat', w, 'day')),
      await store.usage.personSeries('ann', week, 'hour'),
    ],
  },
  {
    method: 'usage.personAgents',
    name: 'own agents by name, newest failure each',
    fixture,
    run: (store) => grid((w, o) => store.usage.personAgents(o ?? 'cat', w)),
  },
  {
    method: 'usage.failureSignatures',
    name: 'grouped, most frequent then newest, enabled agents only, bounded',
    fixture,
    run: async (store) => [
      await grid((w, o) => store.usage.failureSignatures(o ?? 'cat', w, 5)),
      await store.usage.failureSignatures('ann', week, 1),
    ],
  },
  {
    method: 'usage.recordLlmCall',
    name: 'a recorded call counts toward its run, by model, and keeps its breakdown',
    fixture: {
      agents: [{ id: '00000000-0000-4000-8000-140000000001', owner_subject: 'ann', name: 'A' }],
      agent_runs: [
        {
          id: '00000000-0000-4000-8000-140000000002',
          agent_id: '00000000-0000-4000-8000-140000000001',
          owner_subject: 'ann',
          trigger_kind: 'manual',
        },
      ],
    },
    run: async (store) => {
      const runId = '00000000-0000-4000-8000-140000000002';
      const call = {
        subject: 'ann',
        agentId: '00000000-0000-4000-8000-140000000001',
        runId,
        stepId: null,
        purpose: 'run',
        inputTokens: 120,
        outputTokens: 30,
        cacheReadInputTokens: 100,
        cacheWriteInputTokens: null,
        llmModelId: null,
        provider: 'anthropic',
        model: 'claude-x',
        durationMs: 900,
      };
      await store.usage.recordLlmCall({
        ...call,
        breakdown: {
          input: {
            platform: 40,
            toolDefinitions: 30,
            instructions: 10,
            memory: 0,
            files: 0,
            summary: 0,
            userMessages: 5,
            toolResults: 25,
            replies: 10,
          },
          output: { response: 20, thinking: 4, toolCalls: 6 },
        },
      });
      await store.usage.recordLlmCall({ ...call, inputTokens: 5, outputTokens: 1, model: 'other' });
      return [
        await store.agentUsage.runTokensByModel(runId),
        await store.usage.tokenBreakdown(live(week), 'ann'),
      ];
    },
  },
];
