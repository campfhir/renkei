import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const id = (n: number) => `00000000-0000-4000-8000-f${String(n).padStart(11, '0')}`;
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));

function agent(n: number, name: string) {
  return {
    id: id(n),
    owner_subject: 'ann',
    name,
    instructions: `do ${n}`,
    tools: [],
    created_at: at(0),
    updated_at: at(0),
  };
}

const fixture = {
  agents: [agent(1, 'pictured'), agent(2, 'plain'), agent(3, 'also pictured')],
  agent_photos: [
    { agent_id: id(3), content_type: 'image/webp', data: 'dGhyZWU=', updated_at: at(3) },
    { agent_id: id(1), content_type: 'image/png', data: 'b25l', updated_at: at(1) },
  ],
  person_photos: [
    { subject: 'bob', content_type: 'image/jpeg', data: 'Ym9i', updated_at: at(5) },
    { subject: 'ann', content_type: 'image/png', data: 'YW5u', updated_at: at(4) },
  ],
};

/** why: `updatedAt` is left out, being the time a write in the scenario gave the photo. */
async function shown(store: DataStore, owner: Parameters<DataStore['photos']['get']>[0]) {
  const photo = await store.photos.get(owner);
  return photo ? { contentType: photo.contentType, data: photo.data } : null;
}

export const photoScenarios: Scenario<DataStore>[] = [
  {
    method: 'photos.get',
    name: 'a bot’s, a person’s, and none for one without',
    fixture,
    run: async (store) => [
      await store.photos.get({ kind: 'agent', id: id(1) }),
      await store.photos.get({ kind: 'person', id: 'bob' }),
      await store.photos.get({ kind: 'agent', id: id(2) }),
      await store.photos.get({ kind: 'person', id: 'nobody' }),
    ],
  },
  {
    method: 'photos.set',
    name: 'a first photo, one in place of another, and no bot to give one to',
    fixture,
    run: async (store) => [
      await store.photos.set(
        { kind: 'agent', id: id(2) },
        { contentType: 'image/png', data: 'dHdv' }
      ),
      await shown(store, { kind: 'agent', id: id(2) }),
      await store.photos.set(
        { kind: 'agent', id: id(1) },
        { contentType: 'image/jpeg', data: 'bmV3' }
      ),
      await shown(store, { kind: 'agent', id: id(1) }),
      await store.photos.set(
        { kind: 'agent', id: id(9) },
        { contentType: 'image/png', data: 'bm8=' }
      ),
      await store.photos.set(
        { kind: 'person', id: 'cat' },
        { contentType: 'image/webp', data: 'Y2F0' }
      ),
      await shown(store, { kind: 'person', id: 'cat' }),
      await store.photos.set(
        { kind: 'person', id: 'ann' },
        { contentType: 'image/jpeg', data: 'YW5uMg==' }
      ),
      await shown(store, { kind: 'person', id: 'ann' }),
    ],
  },
  {
    method: 'photos.remove',
    name: 'takes it away once; nothing to take the second time',
    fixture,
    run: async (store) => [
      await store.photos.remove({ kind: 'agent', id: id(1) }),
      await store.photos.remove({ kind: 'agent', id: id(1) }),
      await store.photos.get({ kind: 'agent', id: id(1) }),
      await store.photos.remove({ kind: 'person', id: 'bob' }),
      await store.photos.remove({ kind: 'person', id: 'nobody' }),
      await store.photos.listVersions(),
    ],
  },
  {
    method: 'photos.listVersions',
    name: 'bots first, each kind by id',
    fixture,
    run: (store) => store.photos.listVersions(),
  },
];
