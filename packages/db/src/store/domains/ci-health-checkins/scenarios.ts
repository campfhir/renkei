import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { ANN, SPACE, at, spaceRow } from '../chats/fixtures';

const fixture = {
  spaces: [
    spaceRow({ id: SPACE.annCode, owner_subject: ANN, name: 'sync-worker', kind: 'code' }),
    spaceRow({ id: SPACE.annChat, owner_subject: ANN, name: 'notes', kind: 'code' }),
  ],
  ci_health_checkins: [
    {
      space_id: SPACE.annCode,
      environment: 'production',
      token_hash: 'a'.repeat(64),
      token_hint: 'x9k2',
      issued_by: 'ann',
      issued_at: at(10),
      status: 'healthy',
      message: null,
      version: '1.4.2',
      sent_at: at(20),
      received_at: at(21),
      interval_seconds: 300,
      checkins: 7,
      announced_state: 'healthy',
    },
    {
      space_id: SPACE.annCode,
      environment: 'dev',
      token_hash: 'b'.repeat(64),
      token_hint: 'q1w2',
      issued_by: 'ann',
      issued_at: at(11),
      status: null,
      message: null,
      version: null,
      sent_at: null,
      received_at: null,
      interval_seconds: null,
      checkins: 0,
      announced_state: null,
    },
  ],
};

export const ciHealthScenarios: Scenario<DataStore>[] = [
  {
    method: 'ciHealth.listCheckedIn',
    name: 'every environment that has checked in, and not one still waiting for its first',
    fixture,
    run: async (store) => store.ciHealth.listCheckedIn(),
  },
  {
    method: 'ciHealth.announce',
    name: 'moves the announced state once: the caller that finds it as expected, and no other',
    fixture,
    run: async (store) => [
      await store.ciHealth.announce(SPACE.annCode, 'production', 'healthy', 'late'),
      // why: a second caller that also read "healthy" must not move it again.
      await store.ciHealth.announce(SPACE.annCode, 'production', 'healthy', 'late'),
      await store.ciHealth.announce(SPACE.annCode, 'dev', null, 'starting'),
      await store.ciHealth.announce(SPACE.annCode, 'dev', null, 'healthy'),
      await store.ciHealth.announce(SPACE.annCode, 'staging', null, 'healthy'),
      (await store.ciHealth.listForSpace(SPACE.annCode)).map((r) => [
        r.environment,
        r.announcedState,
      ]),
    ],
  },
  {
    method: 'ciHealth.listForSpace',
    name: 'a space’s environments with a token, by environment, and none for another',
    fixture,
    run: async (store) => [
      await store.ciHealth.listForSpace(SPACE.annCode),
      await store.ciHealth.listForSpace(SPACE.annChat),
    ],
  },
  {
    method: 'ciHealth.issueToken',
    name: 'a first token, and one in place of another that keeps the last check-in',
    fixture,
    run: async (store) => {
      await store.ciHealth.issueToken(SPACE.annChat, 'production', {
        hash: 'c'.repeat(64),
        hint: 'new1',
        issuedBy: 'bob',
        at: at(40),
      });
      await store.ciHealth.issueToken(SPACE.annCode, 'production', {
        hash: 'd'.repeat(64),
        hint: 'new2',
        issuedBy: 'bob',
        at: at(41),
      });
      const checkin = {
        status: 'healthy',
        message: null,
        version: null,
        sentAt: at(50),
        receivedAt: at(50),
        intervalSeconds: null,
      };
      return [
        await store.ciHealth.listForSpace(SPACE.annChat),
        await store.ciHealth.listForSpace(SPACE.annCode),
        // invariant: the token it replaced no longer checks in.
        await store.ciHealth.checkIn('a'.repeat(64), checkin),
      ];
    },
  },
  {
    method: 'ciHealth.revoke',
    name: 'takes the token and its check-in away, and says when there was none',
    fixture,
    run: async (store) => [
      await store.ciHealth.revoke(SPACE.annCode, 'production'),
      await store.ciHealth.revoke(SPACE.annCode, 'staging'),
      await store.ciHealth.listForSpace(SPACE.annCode),
    ],
  },
  {
    method: 'ciHealth.checkIn',
    name: 'records what the token’s application said, counts it, and knows no other token',
    fixture,
    run: async (store) => [
      await store.ciHealth.checkIn('b'.repeat(64), {
        status: 'starting',
        message: 'warming caches',
        version: '2.0.0',
        sentAt: at(60),
        receivedAt: at(61),
        intervalSeconds: 120,
      }),
      await store.ciHealth.checkIn('a'.repeat(64), {
        status: 'error',
        message: 'database unreachable',
        version: null,
        sentAt: at(62),
        receivedAt: at(62),
        intervalSeconds: null,
      }),
      await store.ciHealth.checkIn('e'.repeat(64), {
        status: 'healthy',
        message: null,
        version: null,
        sentAt: at(63),
        receivedAt: at(63),
        intervalSeconds: null,
      }),
      await store.ciHealth.listForSpace(SPACE.annCode),
    ],
  },
];
