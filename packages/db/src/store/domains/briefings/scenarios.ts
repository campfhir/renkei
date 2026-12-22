import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { at } from '../chats/fixtures';

const person = (subject: string) => ({
  subject,
  email: `${subject}@example.test`,
  display_name: null,
  idp_groups: [],
});

function briefing(
  subject: string,
  state: { next?: number | null; written?: number; running?: number; error?: string } = {}
) {
  return {
    subject,
    content: state.written === undefined ? null : `uenc1:briefing-${subject}`,
    generated_at: state.written === undefined ? null : at(state.written),
    next_run_at: state.next === null ? null : at(state.next ?? 60),
    running_since: state.running === undefined ? null : at(state.running),
    last_error: state.error ?? null,
    created_at: at(1),
  };
}

const digest = (subject: string, connector: string, minute: number) => ({
  subject,
  connector,
  content: `uenc1:${subject}-${connector}`,
  generated_at: at(minute),
});

const DONE_1 = '00000000-0000-4000-8000-000000000001';
const DONE_2 = '00000000-0000-4000-8000-000000000002';
const DONE_3 = '00000000-0000-4000-8000-000000000003';

const done = (subject: string, id: string, minute: number) => ({
  id,
  subject,
  content: `uenc1:done-${id.slice(-1)}`,
  done_at: at(minute),
});

// ann is due first, bob after her, cat has hers turned off, dan has none yet.
const fixture = () => ({
  identities: [person('ann'), person('bob'), person('cat'), person('dan'), person('eve')],
  briefings: [
    briefing('bob', { next: 40, written: 10 }),
    briefing('ann', { next: 30, written: 5, error: 'the model was unavailable' }),
    briefing('cat', { next: null }),
  ],
  briefing_digests: [
    digest('ann', 'microsoft', 5),
    digest('ann', 'jira', 4),
    digest('ann', 'github', 3),
    digest('bob', 'jira', 10),
  ],
  briefing_done: [done('ann', DONE_1, 6), done('ann', DONE_2, 8), done('bob', DONE_3, 11)],
});

/** A row made during the run: everything but when it was made. */
async function made(store: DataStore, subject: string) {
  const row = await store.briefings.get(subject);
  if (!row) return null;
  const { createdAt: _createdAt, ...rest } = row;
  return rest;
}

export const briefingScenarios: Scenario<DataStore>[] = [
  {
    method: 'briefings.get',
    name: "a person's briefing, or nothing",
    fixture: fixture(),
    run: async (store) => [await store.briefings.get('ann'), await store.briefings.get('dan')],
  },
  {
    method: 'briefings.listUnenrolled',
    name: 'the people with no row yet, by subject, up to the limit',
    fixture: fixture(),
    run: async (store) => [
      await store.briefings.listUnenrolled(10),
      await store.briefings.listUnenrolled(1),
    ],
  },
  {
    method: 'briefings.enroll',
    name: 'a newcomer gets a row; someone who has one keeps theirs',
    fixture: fixture(),
    run: async (store) => ({
      dan: await store.briefings.enroll('dan', at(90)),
      ann: await store.briefings.enroll('ann', at(90)),
      rows: [await made(store, 'dan'), await store.briefings.get('ann')],
    }),
  },
  {
    method: 'briefings.listDue',
    name: 'what is due, longest overdue first; turned off is never due',
    fixture: fixture(),
    run: async (store) => [
      await store.briefings.listDue(at(20), 10),
      await store.briefings.listDue(at(35), 10),
      await store.briefings.listDue(at(50), 10),
      await store.briefings.listDue(at(50), 1),
    ],
  },
  {
    method: 'briefings.advance',
    name: 'only the sweep that saw it still due moves it on',
    fixture: fixture(),
    run: async (store) => ({
      first: await store.briefings.advance('ann', at(30), at(400)),
      second: await store.briefings.advance('ann', at(30), at(500)),
      off: await store.briefings.advance('bob', at(40), null),
      rows: [await store.briefings.get('ann'), await store.briefings.get('bob')],
    }),
  },
  {
    method: 'briefings.schedule',
    name: 'sets the next time, off included, and makes the row when there is none',
    fixture: fixture(),
    run: async (store) => {
      await store.briefings.schedule('ann', null);
      await store.briefings.schedule('cat', at(70));
      await store.briefings.schedule('dan', at(80));
      return [
        await store.briefings.get('ann'),
        await store.briefings.get('cat'),
        await made(store, 'dan'),
      ];
    },
  },
  {
    method: 'briefings.start',
    name: 'marks one in hand and leaves the last briefing as it was',
    fixture: fixture(),
    run: async (store) => {
      await store.briefings.start('ann', at(31));
      return [await store.briefings.get('ann'), await store.briefings.get('bob')];
    },
  },
  {
    method: 'briefings.save',
    name: 'the new briefing replaces the old and clears what was in hand or wrong',
    fixture: fixture(),
    run: async (store) => {
      await store.briefings.start('ann', at(31));
      await store.briefings.save('ann', { content: 'uenc1:new', generatedAt: at(33) });
      return store.briefings.get('ann');
    },
  },
  {
    method: 'briefings.fail',
    name: 'the old briefing stands, with the reason',
    fixture: fixture(),
    run: async (store) => {
      await store.briefings.start('bob', at(41));
      await store.briefings.fail('bob', 'no model is configured');
      return store.briefings.get('bob');
    },
  },
  {
    method: 'briefings.listDigests',
    name: "one person's digests, by connector",
    fixture: fixture(),
    run: async (store) => [
      await store.briefings.listDigests('ann'),
      await store.briefings.listDigests('dan'),
    ],
  },
  {
    method: 'briefings.saveDigest',
    name: 'a new connector is added and a known one replaced',
    fixture: fixture(),
    run: async (store) => {
      await store.briefings.saveDigest({
        subject: 'bob',
        connector: 'jira',
        content: 'uenc1:newer',
        generatedAt: at(45),
      });
      await store.briefings.saveDigest({
        subject: 'bob',
        connector: 'teams',
        content: 'uenc1:teams',
        generatedAt: at(46),
      });
      return [await store.briefings.listDigests('bob'), await store.briefings.listDigests('ann')];
    },
  },
  {
    method: 'briefings.deleteDigestsExcept',
    name: 'only the named connectors stay, for that person alone',
    fixture: fixture(),
    run: async (store) => ({
      some: await store.briefings.deleteDigestsExcept('ann', ['jira', 'teams']),
      ann: await store.briefings.listDigests('ann'),
      all: await store.briefings.deleteDigestsExcept('bob', []),
      bob: await store.briefings.listDigests('bob'),
    }),
  },
  {
    method: 'briefings.redraft',
    name: 'other words for the same briefing keep when it was written; a newer one is left alone',
    fixture: fixture(),
    run: async (store) => ({
      ann: await store.briefings.redraft('ann', at(5), 'uenc1:reworded'),
      bob: await store.briefings.redraft('bob', at(5), 'uenc1:reworded'),
      rows: [await store.briefings.get('ann'), await store.briefings.get('bob')],
    }),
  },
  {
    method: 'briefings.listDone',
    name: "one person's, the latest first, from a time on",
    fixture: fixture(),
    run: async (store) => [
      await store.briefings.listDone('ann', at(0)),
      await store.briefings.listDone('ann', at(7)),
      await store.briefings.listDone('dan', at(0)),
    ],
  },
  {
    method: 'briefings.addDone',
    name: 'one more marked done',
    fixture: fixture(),
    run: async (store) => {
      await store.briefings.addDone({
        id: '00000000-0000-4000-8000-000000000004',
        subject: 'bob',
        content: 'uenc1:done-4',
        doneAt: at(12),
      });
      return store.briefings.listDone('bob', at(0));
    },
  },
  {
    method: 'briefings.deleteDone',
    name: "takes back one's own, never somebody else's",
    fixture: fixture(),
    run: async (store) => ({
      own: await store.briefings.deleteDone('ann', DONE_1),
      again: await store.briefings.deleteDone('ann', DONE_1),
      others: await store.briefings.deleteDone('ann', DONE_3),
      ann: await store.briefings.listDone('ann', at(0)),
      bob: await store.briefings.listDone('bob', at(0)),
    }),
  },
  {
    method: 'briefings.deleteDoneBefore',
    name: 'the old ones go, for that person alone',
    fixture: fixture(),
    run: async (store) => ({
      gone: await store.briefings.deleteDoneBefore('ann', at(8)),
      ann: await store.briefings.listDone('ann', at(0)),
      bob: await store.briefings.listDone('bob', at(0)),
    }),
  },
];
