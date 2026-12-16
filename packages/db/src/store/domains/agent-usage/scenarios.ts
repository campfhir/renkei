import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const id = (n: number) => `00000000-0000-4000-8000-d${String(n).padStart(11, '0')}`;
const DAY_MS = 86_400_000;
/**
 * why: every read here is made at a Wednesday in the middle of May, so this
 * week, month, quarter and year each start on a different day. Rows sit whole
 * days (and a millisecond more) before it.
 */
const NOW = new Date('2026-05-20T15:30:00.000Z');
const daysAgo = (days: number, ms = 0) => new Date(NOW.getTime() - days * DAY_MS - ms);

const agents = [
  { id: id(1), owner_subject: 'ann', name: 'beta' },
  { id: id(2), owner_subject: 'ann', name: 'alpha' },
  { id: id(3), owner_subject: 'bob', name: 'gamma' },
];

function call(
  n: number,
  agent: number | null,
  daysBack: number,
  tokens: { input: number; output: number; read?: number | null; write?: number | null },
  extra: Record<string, unknown> = {}
) {
  return {
    id: id(n),
    subject: 'ann',
    purpose: agent === null ? 'chat' : 'agent_run',
    agent_id: agent === null ? null : id(agent),
    provider: 'anthropic',
    model: 'big',
    input_tokens: tokens.input,
    output_tokens: tokens.output,
    cache_read_input_tokens: tokens.read ?? null,
    cache_write_input_tokens: tokens.write ?? null,
    created_at: daysAgo(daysBack),
    ...extra,
  };
}

const ledger = {
  agents,
  agent_runs: [
    { id: id(41), agent_id: id(1), owner_subject: 'ann', trigger_kind: 'manual' },
    { id: id(42), agent_id: id(1), owner_subject: 'ann', trigger_kind: 'manual' },
  ],
  llm_calls: [
    call(11, 1, 0, { input: 10, output: 1, read: 5 }, { run_id: id(41) }),
    call(12, 1, 1, { input: 20, output: 2, write: 7 }, { run_id: id(41), model: 'small' }),
    call(13, 1, 8, { input: 40, output: 4 }, { run_id: id(42), provider: null, model: null }),
    call(14, 1, 45, { input: 80, output: 8 }),
    call(15, 2, 120, { input: 160, output: 16 }, { model: 'small' }),
    call(16, 2, 400, { input: 320, output: 32 }),
    call(17, null, 0, { input: 1000, output: 100 }),
    call(18, 3, 2, { input: 5, output: 5 }, { provider: 'openai', model: 'gpt' }),
  ],
};

function tool(n: number, agent: number, name: string, ms: number, daysBack: number, status = 'ok') {
  return {
    id: id(n),
    agent_id: id(agent),
    subject: 'ann',
    tool: name,
    status,
    duration_ms: ms,
    started_at: daysAgo(daysBack),
    ended_at: daysAgo(daysBack),
  };
}

const tools = {
  agents,
  tool_calls: [
    tool(21, 1, 'jira_search', 100, 0),
    tool(22, 1, 'jira_search', 300, 1, 'error'),
    tool(23, 1, 'jira_search', 200, 2),
    tool(24, 1, 'jira_search', 400, 3),
    tool(25, 2, 'mail_send', 50, 1),
    tool(26, 2, 'calendar_list', 70, 1),
    tool(27, 1, 'calendar_list', 90, 2, 'denied'),
    tool(28, 1, 'old_tool', 10, 60),
    tool(29, 3, 'jira_search', 1, 0),
    // invariant: the 30-day window's first instant is in it; a millisecond
    // before is not.
    tool(30, 1, 'edge_tool', 5, 30),
    { ...tool(31, 1, 'edge_tool', 5, 30), started_at: daysAgo(30, 1), ended_at: daysAgo(30, 1) },
  ],
  llm_calls: [
    ...ledger.llm_calls,
    call(19, 2, 30, { input: 1_000_000, output: 0 }),
    { ...call(20, 2, 30, { input: 2_000_000, output: 0 }), created_at: daysAgo(30, 1) },
  ],
};

function log(n: number, agent: number, daysBack: number, status: string) {
  return {
    run_id: id(n),
    agent_id: id(agent),
    owner_subject: 'ann',
    trigger_kind: 'manual',
    status,
    created_at: daysAgo(daysBack),
  };
}

/** why: a millisecond either side of where each UTC calendar bucket starts, at NOW. */
const calendarEdges = [
  '2025-12-31T23:59:59.999Z', // invariant: last year: all time only
  '2026-01-01T00:00:00.000Z', // the year's first instant
  '2026-03-31T23:59:59.999Z', // the year, last quarter
  '2026-04-01T00:00:00.000Z', // the quarter's first instant
  '2026-04-30T23:59:59.999Z', // the quarter, last month
  '2026-05-01T00:00:00.000Z', // the month's first instant
  '2026-05-17T23:59:59.999Z', // the month, last week (a Sunday)
  '2026-05-18T00:00:00.000Z', // the week's first instant (Monday)
  '2026-05-18T23:59:59.999Z', // the week, the day before yesterday
  '2026-05-19T00:00:00.000Z', // yesterday's first instant
  '2026-05-19T23:59:59.999Z', // yesterday's last
  '2026-05-20T00:00:00.000Z', // today's first instant
  '2026-05-20T16:30:00.000Z', // today, an hour after NOW
].map((at) => new Date(at));

/** why: the k-th row spends 2^k input tokens, so a bucket's sum names the rows in it. */
const edgeLedger = {
  agents,
  llm_calls: calendarEdges.map((at, k) => ({
    ...call(100 + k, 1, 0, { input: 2 ** k, output: 0 }),
    created_at: at,
  })),
};

/**
 * why: a millisecond either side of local midnight in New York (UTC-4 in May)
 * and Kolkata (UTC+5:30), on the two days a two-day trend covers; the k-th row
 * spends 2^k input tokens.
 */
const zoneEdges = {
  agents,
  llm_calls: [
    '2026-05-18T18:29:59.999Z', // invariant: Kolkata 18 May 23:59; New York 18 May
    '2026-05-18T18:30:00.000Z', // Kolkata 19 May 00:00; New York 18 May
    '2026-05-19T03:59:59.999Z', // New York 18 May 23:59; Kolkata 19 May
    '2026-05-19T04:00:00.000Z', // New York 19 May 00:00; Kolkata 19 May
    '2026-05-19T18:29:59.999Z', // Kolkata 19 May 23:59; New York 19 May
    '2026-05-19T18:30:00.000Z', // Kolkata 20 May 00:00; New York 19 May
    '2026-05-20T03:59:59.999Z', // New York 19 May 23:59; Kolkata 20 May
    '2026-05-20T04:00:00.000Z', // New York 20 May 00:00; Kolkata 20 May
  ].map((at, k) => ({
    ...call(200 + k, 1, 0, { input: 2 ** k, output: 0 }),
    created_at: new Date(at),
  })),
};

const runLog = {
  agents,
  agent_run_log: [
    log(31, 1, 0, 'succeeded'),
    log(32, 1, 0, 'failed'),
    log(33, 1, 1, 'failed'),
    log(34, 1, 10, 'succeeded'),
    log(35, 1, 100, 'failed'),
    log(36, 2, 0, 'succeeded'),
    log(37, 2, 500, 'succeeded'),
  ],
};

export const agentUsageScenarios: Scenario<DataStore>[] = [
  {
    method: 'agentUsage.tokenBuckets',
    name: 'one agent, several summed, everyone, and none',
    fixture: ledger,
    run: async (store) => [
      await store.agentUsage.tokenBuckets([id(1)], NOW),
      await store.agentUsage.tokenBuckets([id(1), id(2)], NOW),
      await store.agentUsage.tokenBuckets(null, NOW),
      await store.agentUsage.tokenBuckets([], NOW),
      await store.agentUsage.tokenBuckets([id(9)], NOW),
    ],
  },
  {
    method: 'agentUsage.tokenBuckets',
    name: 'each UTC bucket starts on its first instant: today, yesterday, Monday, the 1st',
    fixture: edgeLedger,
    run: async (store) => (await store.agentUsage.tokenBuckets([id(1)], NOW)).input,
  },
  {
    method: 'agentUsage.tokenBucketsByAgent',
    name: 'every agent with ledger rows, by id; chat spend left out',
    fixture: ledger,
    run: async (store) => store.agentUsage.tokenBucketsByAgent(NOW),
  },
  {
    method: 'agentUsage.tokenBucketsByModel',
    name: 'largest spend first, the unrecorded model as one row',
    fixture: ledger,
    run: async (store) => [
      await store.agentUsage.tokenBucketsByModel([id(1)], NOW),
      await store.agentUsage.tokenBucketsByModel(null, NOW),
      await store.agentUsage.tokenBucketsByModel([], NOW),
    ],
  },
  {
    method: 'agentUsage.tokenBucketsByModel',
    name: 'equal spend ties by provider then model, nulls last',
    fixture: {
      agents,
      llm_calls: [
        call(11, 1, 0, { input: 5, output: 5 }, { provider: 'b', model: 'x' }),
        call(12, 1, 0, { input: 5, output: 5 }, { provider: 'a', model: 'y' }),
        call(13, 1, 0, { input: 5, output: 5 }, { provider: 'a', model: null }),
        call(14, 1, 0, { input: 5, output: 5 }, { provider: null, model: null }),
        call(15, 1, 0, { input: 5, output: 5 }, { provider: 'a', model: 'x' }),
      ],
    },
    run: async (store) =>
      (await store.agentUsage.tokenBucketsByModel([id(1)], NOW)).map((row) => [
        row.provider,
        row.model,
      ]),
  },
  {
    method: 'agentUsage.toolUsage',
    name: 'per tool in the window, most calls first, percentiles',
    fixture: tools,
    run: async (store) => [
      await store.agentUsage.toolUsage([id(1)], 30, NOW),
      await store.agentUsage.toolUsage([id(1), id(2)], 30, NOW),
      await store.agentUsage.toolUsage([id(1)], 90, NOW),
      await store.agentUsage.toolUsage([], 30, NOW),
    ],
  },
  {
    method: 'agentUsage.usageSummaries',
    name: 'per agent by name, zero when idle; one owner or everyone',
    fixture: tools,
    run: async (store) => [
      await store.agentUsage.usageSummaries('ann', 30, NOW),
      await store.agentUsage.usageSummaries(null, 7, NOW),
      await store.agentUsage.usageSummaries('nobody', 30, NOW),
    ],
  },
  {
    method: 'agentUsage.tokenTrend',
    name: 'per day in the zone, from the window start',
    fixture: ledger,
    run: async (store) => [
      await store.agentUsage.tokenTrend([id(1)], 30, 'UTC', NOW),
      await store.agentUsage.tokenTrend([id(1), id(2)], 3, 'UTC', NOW),
      await store.agentUsage.tokenTrend([id(1)], 1, 'America/Los_Angeles', NOW),
      await store.agentUsage.tokenTrend([], 30, 'UTC', NOW),
    ],
  },
  {
    method: 'agentUsage.tokenTrend',
    name: "each zone's days start at its own midnight, the window at the first one",
    fixture: zoneEdges,
    run: async (store) => [
      await store.agentUsage.tokenTrend([id(1)], 2, 'America/New_York', NOW),
      await store.agentUsage.tokenTrend([id(1)], 2, 'Asia/Kolkata', NOW),
      await store.agentUsage.tokenTrend([id(1)], 2, 'UTC', NOW),
    ],
  },
  {
    method: 'agentUsage.tokensByRun',
    name: 'totals per run with rows, by run id',
    fixture: ledger,
    run: async (store) => [
      await store.agentUsage.tokensByRun([id(41), id(42), id(99)]),
      await store.agentUsage.tokensByRun([]),
    ],
  },
  {
    method: 'agentUsage.runTokensByModel',
    name: "one run's spend per model, largest first",
    fixture: ledger,
    run: async (store) => [
      await store.agentUsage.runTokensByModel(id(41)),
      await store.agentUsage.runTokensByModel(id(99)),
    ],
  },
  {
    method: 'agentUsage.invocationCounts',
    name: "one agent's run buckets and the org's runs today",
    fixture: runLog,
    run: async (store) => [
      await store.agentUsage.invocationCounts(id(1), NOW),
      await store.agentUsage.invocationCounts(id(3), NOW),
    ],
  },
  {
    method: 'agentUsage.runLogBuckets',
    name: 'totals and per agent, failures apart',
    fixture: runLog,
    run: async (store) => store.agentUsage.runLogBuckets(NOW),
  },
  {
    method: 'agentUsage.runLogBuckets',
    name: 'an empty log is all zeros',
    run: async (store) => store.agentUsage.runLogBuckets(NOW),
  },
  {
    method: 'agentUsage.invocationCounts',
    name: "the org's runs today start at UTC midnight",
    fixture: {
      agents,
      agent_run_log: calendarEdges.map((at, k) => ({
        ...log(100 + k, 1, 0, k % 2 === 0 ? 'succeeded' : 'failed'),
        created_at: at,
      })),
    },
    run: async (store) => store.agentUsage.invocationCounts(id(1), NOW),
  },
  {
    method: 'agentUsage.pruneLedgersBefore',
    name: 'each ledger bounded on its own, oldest first, ties by key; newer rows kept',
    fixture: {
      agents,
      agent_run_log: [
        {
          run_id: id(301),
          agent_id: id(1),
          owner_subject: 'ann',
          trigger_kind: 'manual',
          created_at: new Date('2025-01-03T00:00:00.000Z'),
        },
        {
          run_id: id(302),
          agent_id: id(1),
          owner_subject: 'ann',
          trigger_kind: 'manual',
          created_at: new Date('2025-01-01T00:00:00.000Z'),
        },
        {
          run_id: id(303),
          agent_id: id(3),
          owner_subject: 'bob',
          trigger_kind: 'manual',
          created_at: new Date('2025-01-01T00:00:00.000Z'),
        },
        {
          run_id: id(304),
          agent_id: id(1),
          owner_subject: 'ann',
          trigger_kind: 'manual',
          created_at: new Date('2025-06-01T00:00:00.000Z'),
        },
      ],
      llm_calls: [
        {
          id: id(311),
          subject: 'ann',
          purpose: 'chat',
          created_at: new Date('2025-01-02T00:00:00.000Z'),
        },
        {
          id: id(312),
          subject: 'bob',
          purpose: 'chat',
          created_at: new Date('2025-07-02T00:00:00.000Z'),
        },
      ],
      voice_usage: [
        {
          id: id(321),
          subject: 'ann',
          kind: 'transcribe',
          created_at: new Date('2025-01-02T00:00:00.000Z'),
        },
        {
          id: id(322),
          subject: 'ann',
          kind: 'transcribe',
          created_at: new Date('2025-01-01T00:00:00.000Z'),
        },
        {
          id: id(323),
          subject: 'ann',
          kind: 'transcribe',
          created_at: new Date('2025-01-05T00:00:00.000Z'),
        },
      ],
      image_usage: [
        {
          id: id(331),
          subject: 'ann',
          surface: 'chat',
          created_at: new Date('2025-01-02T00:00:00.000Z'),
        },
      ],
      document_usage: [],
    },
    run: async (store) => {
      const cutoff = new Date('2025-03-01T00:00:00.000Z');
      const first = await store.agentUsage.pruneLedgersBefore(cutoff, 1);
      const runsLeft = (await store.agentUsage.runLogBuckets(NOW)).byAgent.map((a) => a.agentId);
      const second = await store.agentUsage.pruneLedgersBefore(cutoff, 2);
      const third = await store.agentUsage.pruneLedgersBefore(cutoff, 2);
      return [first, runsLeft, second, third];
    },
  },
];
