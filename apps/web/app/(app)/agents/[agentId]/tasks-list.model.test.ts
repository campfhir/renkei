import type { PendingAsk } from '@/lib/bots/pending-ask';
import {
  NO_MATCH,
  NO_TASKS,
  ROWS_AT_A_TIME,
  filterChips,
  initialTasksList,
  showsNarrowing,
  taskRows,
  tasksListReducer,
  visibleTasks,
  type TaskSource,
  type TasksListAction,
} from './tasks-list.model';

const task = (id: string, status: string, patch: Partial<TaskSource> = {}): TaskSource => ({
  id,
  status,
  title: `Task ${id}`,
  triggerKind: 'chat',
  errorKind: null,
  error: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  ...patch,
});

const approval: PendingAsk = {
  kind: 'approval',
  cardId: 'card-1',
  decider: 'you',
  headline: 'Send the follow-up to Grace',
  lines: [{ label: 'Send mail', about: 'to grace@example.com' }],
  details: [],
};

const fold = (actions: TasksListAction[]) => actions.reduce(tasksListReducer, initialTasksList);

describe('a task’s row', () => {
  it('says its name, how it reached the bot, and what came of it in a line', () => {
    const [row] = taskRows(
      [task('a', 'succeeded', { title: 'Budget review follow-up' })],
      new Map([['a', { finish: 'done', result: '**Sent** the follow-up to 5 people.' }]]),
      new Map()
    );
    expect(row).toMatchObject({
      name: 'Budget review follow-up',
      source: 'Asked in a chat',
      group: 'done',
      outcomeLabel: 'Outcome',
      outcome: 'Sent the follow-up to 5 people.',
      tone: 'done',
      pending: null,
    });
  });

  it('a task nothing has named is called by how it reached the bot', () => {
    const [row] = taskRows([task('a', 'succeeded', { title: null })], new Map(), new Map());
    expect(row).toMatchObject({ name: 'Asked in a chat', source: null });
  });

  it('a task that did not finish says what happened', () => {
    const [row] = taskRows(
      [task('a', 'failed', { errorKind: 'config', error: 'Zoom is not connected.' })],
      new Map(),
      new Map()
    );
    expect(row).toMatchObject({
      group: 'unfinished',
      outcomeLabel: 'What happened',
      outcome: 'Zoom is not connected.',
      tone: 'failed',
    });
  });

  it('a waiting task carries what it asks, and says nothing else', () => {
    const [row] = taskRows([task('a', 'waiting')], new Map(), new Map([['a', approval]]));
    expect(row).toMatchObject({ group: 'waiting', outcome: null, pending: approval });
  });
});

describe('the Tasks tab', () => {
  const rows = taskRows(
    [
      task('w', 'waiting'),
      task('r', 'running'),
      task('d1', 'succeeded', { title: 'Weekly sync follow-up' }),
      task('d2', 'succeeded'),
      task('f', 'failed', { error: 'Zoom is not connected.' }),
      task('c', 'canceled'),
    ],
    new Map([['d2', { finish: 'done', result: 'Sent to the vendor.' }]]),
    new Map([['w', approval]])
  );

  it('offers a filter for each place a task stands that has tasks in it, with how many', () => {
    expect(filterChips(rows, 'all').map((chip) => [chip.label, chip.count, chip.picked])).toEqual([
      ['All', 6, true],
      ['Waiting for you', 1, false],
      ['Working', 1, false],
      ['Done', 2, false],
      ['Didn’t finish', 2, false],
    ]);
  });

  it('leaves out a filter nothing is in, but keeps the one that is picked', () => {
    const done = rows.filter((row) => row.group === 'done');
    expect(filterChips(done, 'all').map((chip) => chip.label)).toEqual(['All', 'Done']);
    expect(filterChips(done, 'waiting').map((chip) => chip.label)).toEqual([
      'All',
      'Waiting for you',
      'Done',
    ]);
  });

  it('a filter shows only the tasks that stand there', () => {
    const state = fold([{ type: 'filterPicked', filter: 'unfinished' }]);
    expect(visibleTasks(rows, state).rows.map((row) => row.id)).toEqual(['f', 'c']);
  });

  it('the search finds words in a name, an outcome or what a task asks, whatever their case', () => {
    const found = (query: string) =>
      visibleTasks(rows, fold([{ type: 'searched', query }])).rows.map((row) => row.id);
    expect(found('weekly')).toEqual(['d1']);
    expect(found('VENDOR')).toEqual(['d2']);
    expect(found('zoom')).toEqual(['f']);
    expect(found('grace')).toEqual(['w']);
  });

  it('a search and a filter narrow together, and say so when nothing is left', () => {
    const state = fold([
      { type: 'filterPicked', filter: 'done' },
      { type: 'searched', query: 'zoom' },
    ]);
    expect(visibleTasks(rows, state)).toEqual({ rows: [], hasMore: false, empty: NO_MATCH });
  });

  it('a bot that has done no task says how to give it one', () => {
    expect(visibleTasks([], initialTasksList).empty).toBe(NO_TASKS);
  });

  it(`shows ${ROWS_AT_A_TIME} at a time and gives more when asked`, () => {
    const many = taskRows(
      Array.from({ length: ROWS_AT_A_TIME * 2 + 3 }, (_, index) => task(`t${index}`, 'succeeded')),
      new Map(),
      new Map()
    );
    const first = visibleTasks(many, initialTasksList);
    expect(first.rows).toHaveLength(ROWS_AT_A_TIME);
    expect(first.hasMore).toBe(true);
    const all = visibleTasks(many, fold([{ type: 'moreAsked' }, { type: 'moreAsked' }]));
    expect(all.rows).toHaveLength(ROWS_AT_A_TIME * 2 + 3);
    expect(all.hasMore).toBe(false);
  });

  it('a new filter or a new search starts again from the top', () => {
    const state = fold([{ type: 'moreAsked' }, { type: 'filterPicked', filter: 'done' }]);
    expect(state.shown).toBe(ROWS_AT_A_TIME);
    expect(fold([{ type: 'moreAsked' }, { type: 'searched', query: 'x' }]).shown).toBe(
      ROWS_AT_A_TIME
    );
  });

  it('the filters and the search show only once there is a list worth narrowing', () => {
    expect(showsNarrowing(rows)).toBe(true);
    expect(showsNarrowing(rows.slice(0, 3))).toBe(false);
  });
});
