import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const AT = new Date('2029-12-01T00:00:00.000Z');
const LATER = new Date('2029-12-02T00:00:00.000Z');
const fixture = {
  person_access: [
    {
      subject: 'ann',
      roles: ['renkei-operator'],
      idp_roles: ['renkei-user'],
      areas: null,
      updated_by: 'root',
      updated_at: AT,
    },
    { subject: 'bob', roles: ['renkei-user'], areas: ['projects'], updated_at: AT },
  ],
};

export const personAccessScenarios: Scenario<DataStore>[] = [
  {
    method: 'personAccess.get',
    name: 'a person with access, and one nobody has recorded',
    fixture,
    run: async (store) => [await store.personAccess.get('bob'), await store.personAccess.get('cy')],
  },
  {
    method: 'personAccess.list',
    name: 'everyone, by subject',
    fixture,
    run: (store) => store.personAccess.list(),
  },
  {
    method: 'personAccess.give',
    name: 'replaces what was given and keeps what the identity provider said; makes a row for someone new',
    fixture,
    run: async (store) => {
      await store.personAccess.give({
        subject: 'ann',
        roles: ['renkei-user'],
        areas: ['projects', 'chat'],
        by: 'dee',
        at: LATER,
      });
      await store.personAccess.give({
        subject: 'cy',
        roles: [],
        areas: null,
        by: 'dee',
        at: LATER,
      });
      return store.personAccess.list();
    },
  },
  {
    method: 'personAccess.recordIdpRoles',
    name: 'replaces what the identity provider said and keeps what was given; makes a row for someone new',
    fixture,
    run: async (store) => {
      await store.personAccess.recordIdpRoles('ann', ['renkei-operator'], LATER);
      await store.personAccess.recordIdpRoles('cy', ['renkei-user'], LATER);
      return store.personAccess.list();
    },
  },
];
