import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const id = (n: number) => `00000000-0000-4000-8000-0000000a000${n}`;
const PROJECT = '00000000-0000-4000-8000-00000000a0b1';
const SPACE = '00000000-0000-4000-8000-00000000a0b2';
const AT = new Date('2030-03-01T00:00:00.000Z');
const LATER = new Date('2030-03-02T00:00:00.000Z');

const row = (n: number, values: Record<string, unknown>) => ({
  id: id(n),
  subject: 'guest',
  requested_by: 'pm',
  kind: 'project',
  resource_id: PROJECT,
  resource_name: 'Launch',
  permissions: ['project.risks'],
  note: null,
  created_at: AT,
  ...values,
});

const fixture = {
  access_requests: [
    row(1, { created_at: LATER, permissions: ['project.files', 'project.risks'] }),
    row(2, { subject: 'other', note: 'Needs to file risks this week' }),
    row(3, { kind: 'space', resource_id: SPACE, resource_name: 'Research' }),
    row(4, { decided_by: 'admin', decided_at: LATER, decision: 'declined' }),
  ],
};

export const accessRequestScenarios: Scenario<DataStore>[] = [
  {
    method: 'accessRequests.create',
    name: 'an open ask, as it was asked',
    run: (store) =>
      store.accessRequests.create({
        id: id(9),
        subject: 'guest',
        requestedBy: 'pm',
        kind: 'space',
        resourceId: SPACE,
        resourceName: 'Research',
        permissions: ['space.files'],
        note: 'For the review',
        at: AT,
      }),
  },
  {
    method: 'accessRequests.get',
    name: 'an ask, decided or not, and an id nothing has',
    fixture,
    run: async (store) => [
      await store.accessRequests.get(id(4)),
      await store.accessRequests.get(id(8)),
    ],
  },
  {
    method: 'accessRequests.listOpen',
    name: 'the open asks, oldest first, ties by id; a decided one is left out',
    fixture,
    run: async (store) => (await store.accessRequests.listOpen()).map((ask) => ask.id),
  },
  {
    method: 'accessRequests.listOpenFor',
    name: 'the open asks of one project or space',
    fixture,
    run: async (store) => ({
      project: (await store.accessRequests.listOpenFor('project', PROJECT)).map((ask) => ask.id),
      space: (await store.accessRequests.listOpenFor('space', SPACE)).map((ask) => ask.id),
      wrongKind: await store.accessRequests.listOpenFor('space', PROJECT),
    }),
  },
  {
    method: 'accessRequests.decide',
    name: 'answers an open ask once; a decided or unknown one is false',
    fixture,
    run: async (store) => ({
      granted: await store.accessRequests.decide(id(1), 'admin', 'granted', LATER),
      again: await store.accessRequests.decide(id(1), 'admin', 'declined', LATER),
      decided: await store.accessRequests.decide(id(4), 'admin', 'granted', LATER),
      unknown: await store.accessRequests.decide(id(8), 'admin', 'granted', LATER),
      ask: await store.accessRequests.get(id(1)),
    }),
  },
];
