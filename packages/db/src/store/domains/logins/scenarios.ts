import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const id = (n: number) => `00000000-0000-4000-8000-10${String(n).padStart(10, '0')}`;
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));

const GOOGLE = 'https://accounts.google.com';

const fixture = {
  logins: [
    {
      id: id(1),
      subject: 'ann',
      provider: 'organization',
      issuer: 'https://idp.example.test',
      external_id: 'ann',
      email: 'ann@example.test',
      created_at: at(0),
      last_used_at: at(5),
    },
    {
      id: id(2),
      subject: 'ann',
      provider: 'google',
      issuer: GOOGLE,
      external_id: '1001',
      email: 'ann@gmail.test',
      created_at: at(1),
    },
    {
      id: id(3),
      subject: 'bob',
      provider: 'github',
      issuer: 'https://github.com',
      external_id: '1001',
      created_at: at(2),
    },
  ],
};

export const loginScenarios: Scenario<DataStore>[] = [
  {
    method: 'logins.find',
    name: 'an account is its provider, issuer and id together',
    fixture,
    run: async (store) => [
      await store.logins.find({ provider: 'google', issuer: GOOGLE, externalId: '1001' }),
      await store.logins.find({ provider: 'github', issuer: GOOGLE, externalId: '1001' }),
      await store.logins.find({ provider: 'google', issuer: GOOGLE, externalId: '1002' }),
    ],
  },
  {
    method: 'logins.createIfAbsent',
    name: 'a new account is given; a taken one stays whose it was',
    fixture,
    run: async (store) => {
      const given = await store.logins.createIfAbsent({
        id: id(4),
        subject: 'bob',
        provider: 'google',
        issuer: GOOGLE,
        externalId: '2002',
        email: 'bob@gmail.test',
      });
      const taken = await store.logins.createIfAbsent({
        id: id(5),
        subject: 'bob',
        provider: 'google',
        issuer: GOOGLE,
        externalId: '1001',
        email: null,
      });
      return {
        given: { ...given, createdAt: 'now' },
        taken,
      };
    },
  },
  {
    method: 'logins.listForSubject',
    name: "a person's own, oldest first",
    fixture,
    run: async (store) => [
      (await store.logins.listForSubject('ann')).map((login) => login.id),
      (await store.logins.listForSubject('nobody')).length,
    ],
  },
  {
    method: 'logins.touch',
    name: 'records the sign-in and the email of now',
    fixture,
    run: async (store) => {
      await store.logins.touch(id(2), at(30), 'ann.new@gmail.test');
      return store.logins.listForSubject('ann');
    },
  },
  {
    method: 'logins.remove',
    name: "only the person's own login goes",
    fixture,
    run: async (store) => [
      await store.logins.remove('bob', id(2)),
      await store.logins.remove('ann', id(2)),
      await store.logins.remove('ann', id(2)),
      (await store.logins.listForSubject('ann')).map((login) => login.id),
    ],
  },
];
