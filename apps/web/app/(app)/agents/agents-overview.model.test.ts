import type { LiveRunCount } from '@/lib/agents/runs-view';
import {
  STUCK_AFTER_MS,
  ageWords,
  overviewHeadline,
  overviewOf,
  waitingLines,
  type OverviewAgent,
} from './agents-overview.model';

const NOW = Date.parse('2026-11-08T20:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

function agent(id: string, name: string, extra: Partial<OverviewAgent> = {}): OverviewAgent {
  return { id, name, enabled: true, shared: false, ...extra };
}

function live(
  agentId: string,
  status: LiveRunCount['status'],
  count: number,
  ageMs: number,
  oldestTitle: string | null = null
): LiveRunCount {
  return {
    agentId,
    status,
    count,
    oldestCreatedAt: ago(ageMs),
    oldestTitle,
    oldestTriggerKind: 'manual',
  };
}

describe('the bots overview', () => {
  it('a bot with nothing up next, under way or waiting is idle, and reads as free', () => {
    const { rows } = overviewOf([agent('a', 'Triage')], [], NOW);
    expect(rows[0]).toMatchObject({
      state: 'idle',
      doing: 'Free',
      oldestAge: null,
      href: '/agents/a/runs',
    });
  });

  it('a task left up next past the stuck horizon makes the bot stuck, and links to its stuck tasks', () => {
    const { rows } = overviewOf(
      [agent('a', 'Weekday')],
      [live('a', 'queued', 5, 2 * 24 * HOUR)],
      NOW
    );
    expect(rows[0]).toMatchObject({
      state: 'stuck',
      queued: 5,
      doing: '5 up next',
      oldestAge: '2 d',
      href: '/agents/a/runs?status=stuck',
    });
  });

  it('a task worked on past the horizon is stuck too, and links to the stuck tasks', () => {
    const { rows } = overviewOf(
      [agent('m', 'Mailbox')],
      [live('m', 'queued', 7, 3 * HOUR), live('m', 'running', 3, 7 * 24 * HOUR)],
      NOW
    );
    expect(rows[0]).toMatchObject({
      state: 'stuck',
      doing: 'Working on 3 tasks · 7 up next',
      oldestAge: '7 d',
      href: '/agents/m/runs?status=stuck',
    });
  });

  it('a fresh task is busy, not stuck — right up to the horizon', () => {
    const { rows } = overviewOf(
      [agent('a', 'Triage')],
      [live('a', 'running', 1, STUCK_AFTER_MS)],
      NOW
    );
    expect(rows[0]?.state).toBe('busy');
  });

  it('a task waiting on the owner reads as waiting for them, however old', () => {
    const { rows } = overviewOf(
      [agent('s', 'Sunday')],
      [live('s', 'waiting', 1, 3 * 24 * HOUR)],
      NOW
    );
    expect(rows[0]).toMatchObject({
      state: 'needs-you',
      doing: '1 waiting for you',
      href: '/agents/s/runs?status=waiting',
    });
  });

  it('puts what needs attention first: stuck, then waiting on you, then busy, then idle, by name', () => {
    const { rows } = overviewOf(
      [
        agent('1', 'Zed idle'),
        agent('2', 'Busy one'),
        agent('3', 'Waiting one'),
        agent('4', 'B stuck'),
        agent('5', 'A stuck'),
      ],
      [
        live('2', 'queued', 1, 5 * MIN),
        live('3', 'waiting', 1, 5 * MIN),
        live('4', 'queued', 1, 3 * HOUR),
        live('5', 'running', 1, 3 * HOUR),
      ],
      NOW
    );
    expect(rows.map((row) => row.name)).toEqual([
      'A stuck',
      'B stuck',
      'Waiting one',
      'Busy one',
      'Zed idle',
    ]);
  });

  it('counts only a bot’s own tasks, and keeps a bot shared with you marked as shared', () => {
    const { rows } = overviewOf(
      [agent('mine', 'Mine'), agent('theirs', 'Theirs', { shared: true, enabled: false })],
      [live('theirs', 'queued', 2, 5 * MIN), live('elsewhere', 'queued', 9, 5 * MIN)],
      NOW
    );
    expect(rows.map((row) => [row.name, row.queued, row.shared, row.enabled])).toEqual([
      ['Theirs', 2, true, false],
      ['Mine', 0, false, true],
    ]);
  });
});

describe('Working now', () => {
  it('says what a bot is on first, then what is behind it', () => {
    const { rows } = overviewOf(
      [agent('a', 'Triage')],
      [live('a', 'running', 1, 12 * MIN), live('a', 'queued', 2, 5 * MIN)],
      NOW
    );
    expect(rows[0]).toMatchObject({ doing: 'Working on 1 task · 2 up next', oldestAge: '12 min' });
  });

  it('says the one task a bot is working on by name, when it has one', () => {
    const { rows } = overviewOf(
      [agent('a', 'Triage')],
      [
        live('a', 'running', 1, 12 * MIN, 'Reply to Acme about the invoice'),
        live('a', 'queued', 2, 5 * MIN, 'Not said: these are only counted'),
      ],
      NOW
    );
    expect(rows[0]?.doing).toBe('Working on “Reply to Acme about the invoice” · 2 up next');
  });

  it('counts the tasks a bot is working on when there are several, named or not', () => {
    const { rows } = overviewOf(
      [agent('a', 'Triage')],
      [live('a', 'running', 2, 12 * MIN, 'The older of the two')],
      NOW
    );
    expect(rows[0]?.doing).toBe('Working on 2 tasks');
  });

  it('lists only the bots with something live, the ones needing attention first', () => {
    const overview = overviewOf(
      [agent('1', 'Idle one'), agent('2', 'Busy one'), agent('3', 'Stuck one')],
      [live('2', 'running', 1, 5 * MIN), live('3', 'queued', 1, 3 * HOUR)],
      NOW
    );
    expect(overview.working.map((row) => row.name)).toEqual(['Stuck one', 'Busy one']);
    expect(overview.rows).toHaveLength(3);
  });

  it('lists nobody, and says so, when nothing is live', () => {
    const overview = overviewOf([agent('a', 'A')], [], NOW);
    expect(overview.working).toEqual([]);
    expect(overviewHeadline(overview)).toBe('Nobody is working on anything right now.');
  });

  it('totals the live tasks and names what needs attention', () => {
    const overview = overviewOf(
      [agent('a', 'A'), agent('b', 'B'), agent('c', 'C')],
      [
        live('a', 'queued', 50, 3 * HOUR),
        live('b', 'waiting', 1, 5 * MIN),
        live('c', 'running', 1, 5 * MIN),
      ],
      NOW
    );
    expect(overviewHeadline(overview)).toBe('52 tasks under way — 1 bot stuck, 1 waiting for you.');
  });

  it('a single healthy task reads plainly', () => {
    const overview = overviewOf([agent('a', 'A')], [live('a', 'running', 1, MIN)], NOW);
    expect(overviewHeadline(overview)).toBe('1 task under way.');
  });
});

describe('the "Waiting for you" strip', () => {
  it('has one line per bot with a task waiting, opening that bot’s waiting tasks', () => {
    const overview = overviewOf(
      [agent('a', 'Follow-ups'), agent('b', 'Morning mail'), agent('c', 'Busy')],
      [
        live('a', 'waiting', 1, 5 * MIN),
        live('b', 'waiting', 3, 5 * MIN),
        live('c', 'running', 1, 5 * MIN),
      ],
      NOW
    );
    expect(waitingLines(overview)).toEqual([
      {
        agentId: 'a',
        name: 'Follow-ups',
        needs: 'needs your go-ahead on 1 task',
        href: '/agents/a/runs?status=waiting',
      },
      {
        agentId: 'b',
        name: 'Morning mail',
        needs: 'needs your go-ahead on 3 tasks',
        href: '/agents/b/runs?status=waiting',
      },
    ]);
  });

  it('names the one task a bot waits on, and counts them when there are several', () => {
    const overview = overviewOf(
      [agent('a', 'Follow-ups'), agent('b', 'Morning mail')],
      [
        live('a', 'waiting', 1, 5 * MIN, 'Chase the invoice'),
        live('b', 'waiting', 3, 5 * MIN, 'The oldest of three'),
      ],
      NOW
    );
    expect(waitingLines(overview).map((line) => line.needs)).toEqual([
      'needs your go-ahead on “Chase the invoice”',
      'needs your go-ahead on 3 tasks',
    ]);
  });

  it('keeps a stuck bot’s waiting task on it: being stuck does not answer the question', () => {
    const overview = overviewOf(
      [agent('a', 'Both')],
      [live('a', 'queued', 1, 3 * HOUR), live('a', 'waiting', 2, 5 * MIN)],
      NOW
    );
    expect(overview.rows[0]?.state).toBe('stuck');
    expect(waitingLines(overview).map((line) => line.needs)).toEqual([
      'needs your go-ahead on 2 tasks',
    ]);
  });

  it('is empty when nothing waits, so no strip is drawn', () => {
    const overview = overviewOf([agent('a', 'A')], [live('a', 'running', 1, MIN)], NOW);
    expect(waitingLines(overview)).toEqual([]);
  });
});

describe('ages', () => {
  it('uses the largest whole unit, days from two days on', () => {
    expect([30_000, 5 * MIN, 3 * HOUR, 47 * HOUR, 49 * HOUR, 8 * 24 * HOUR].map(ageWords)).toEqual([
      '30 s',
      '5 min',
      '3 h',
      '47 h',
      '2 d',
      '8 d',
    ]);
  });
});
