import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const chat = (n: number) => `00000000-0000-4000-8000-c0${String(n).padStart(10, '0')}`;
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 9, minute));

function issue(n: number, subject: string, minute: number) {
  return {
    id: id(n),
    subject,
    kind: 'issue',
    comment: `problem ${n}`,
    page: '/chat/new',
    details: JSON.stringify({ browser: 'Firefox' }),
    created_at: at(minute),
    updated_at: at(minute),
  };
}

function rating(
  n: number,
  subject: string,
  turn: string,
  thumb: 'up' | 'down',
  minute: number,
  announced: number | null = null
) {
  return {
    id: id(n),
    subject,
    kind: 'rating',
    rating: thumb,
    comment: thumb === 'down' ? 'wrong total' : null,
    chat_id: chat(1),
    turn_key: turn,
    model: 'stub-1',
    announced_at: announced === null ? null : at(announced),
    created_at: at(minute),
    updated_at: at(minute),
  };
}

const fixture = {
  reports: [
    issue(1, 'ann', 1),
    rating(2, 'ann', 't-2', 'down', 2),
    rating(3, 'ann', 't-1', 'up', 3),
    rating(4, 'bob', 't-1', 'down', 3),
    issue(5, 'bob', 3),
  ],
};

const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
const told = async (store: DataStore) =>
  (await store.reports.list({ kind: 'rating', limit: 10 })).map((row) => [
    row.id,
    row.announcedAt,
  ]);

export const reportScenarios: Scenario<DataStore>[] = [
  {
    method: 'reports.fileIssue',
    name: 'an issue as sent, with what was attached',
    fixture: {},
    run: async (store) => {
      const filed = await store.reports.fileIssue({
        subject: 'ann',
        comment: 'Save does nothing',
        page: '/preferences',
        chatId: null,
        details: { logs: [{ level: 'error', message: 'refused' }] },
      });
      const { id: _id, createdAt: _created, updatedAt: _updated, ...rest } = filed;
      return [rest, (await store.reports.get(filed.id))?.comment];
    },
  },
  {
    method: 'reports.rate',
    name: 'one row per person per reply: rating again changes it and keeps when it was first made',
    fixture,
    run: async (store) => {
      const changed = await store.reports.rate({
        subject: 'ann',
        chatId: chat(1),
        turnKey: 't-2',
        rating: 'up',
        comment: null,
        model: 'stub-2',
        details: { reply: 'Forty-two.' },
        now: at(30),
      });
      const fresh = await store.reports.rate({
        subject: 'cy',
        chatId: chat(1),
        turnKey: 't-2',
        rating: 'down',
        comment: 'too long',
        model: null,
        details: {},
        now: at(31),
      });
      const { id: _id, ...made } = fresh;
      return [changed, made, (await store.reports.list({ kind: 'rating', limit: 10 })).length];
    },
  },
  {
    method: 'reports.unrate',
    name: "the person's own rating of that reply only",
    fixture,
    run: async (store) => [
      await store.reports.unrate('ann', chat(1), 't-1'),
      await store.reports.unrate('ann', chat(1), 't-1'),
      await store.reports.unrate('ann', chat(2), 't-2'),
      ids(await store.reports.list({ limit: 10 })),
    ],
  },
  {
    method: 'reports.ratingsOf',
    name: "a person's own, in one chat, by turn",
    fixture,
    run: async (store) => [
      await store.reports.ratingsOf('ann', chat(1)),
      await store.reports.ratingsOf('bob', chat(1)),
      await store.reports.ratingsOf('ann', chat(2)),
    ],
  },
  {
    method: 'reports.get',
    name: 'the row, or null',
    fixture,
    run: async (store) => [await store.reports.get(id(2)), await store.reports.get(id(99))],
  },
  {
    method: 'reports.list',
    name: 'newest first, ties by id, of one kind or both, up to the limit',
    fixture,
    run: async (store) => [
      ids(await store.reports.list({ limit: 10 })),
      ids(await store.reports.list({ kind: 'issue', limit: 10 })),
      ids(await store.reports.list({ kind: 'rating', limit: 2 })),
    ],
  },
  {
    method: 'reports.delete',
    name: 'the rows named, and how many went',
    fixture,
    run: async (store) => [
      await store.reports.delete([id(1), id(4), id(99)]),
      await store.reports.delete([]),
      ids(await store.reports.list({ limit: 10 })),
    ],
  },
  {
    method: 'reports.claimRatingsDigest',
    name: 'counts and marks every rating not yet told of; a second caller gets nothing',
    fixture,
    run: async (store) => [
      await store.reports.claimRatingsDigest(at(60), at(0)),
      await store.reports.claimRatingsDigest(at(61), at(1)),
      await told(store),
    ],
  },
  {
    method: 'reports.claimRatingsDigest',
    name: 'takes nothing while a digest went out within the quiet span, then takes what gathered',
    fixture: {
      reports: [
        rating(1, 'ann', 't-1', 'down', 1, 20),
        rating(2, 'bob', 't-1', 'down', 30),
        rating(3, 'cy', 't-1', 'up', 40),
      ],
    },
    run: async (store) => [
      await store.reports.claimRatingsDigest(at(50), at(-10)),
      await told(store),
      await store.reports.claimRatingsDigest(at(90), at(30)),
    ],
  },
];
