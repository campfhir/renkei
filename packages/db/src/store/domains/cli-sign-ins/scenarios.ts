import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { at, uid } from '../chats/fixtures';

const ASK = { waiting: uid(801), accepted: uid(802), denied: uid(803), expired: uid(804) };

function ask(id: string, state: { accepted?: boolean; denied?: boolean; expires?: number } = {}) {
  return {
    id,
    machine_token_hash: `hash-${id.slice(-3)}`,
    public_key: `key-${id.slice(-3)}`,
    label: `laptop-${id.slice(-3)}`,
    // why: the denied one asked with no port: its grant would have been typed.
    callback_port: state.denied ? null : 40000 + Number(id.slice(-3)),
    subject: state.accepted ? 'ann' : null,
    session_id: state.accepted ? 'session-ann' : null,
    sealed_key: state.accepted ? 'sbox1:sealed' : null,
    grant_hash: state.accepted ? 'grant-ann' : null,
    claim_attempts: 0,
    denied_at: state.denied ? at(3) : null,
    consumed_at: null,
    created_at: at(1),
    expires_at: at(state.expires ?? 11),
  };
}

const fixture = () => ({
  cli_sign_ins: [
    ask(ASK.waiting),
    ask(ASK.accepted, { accepted: true }),
    ask(ASK.denied, { denied: true }),
    ask(ASK.expired, { expires: 4 }),
  ],
});

const all = (store: DataStore) =>
  Promise.all(Object.values(ASK).map((id) => store.cliSignIns.get(id)));

export const cliSignInScenarios: Scenario<DataStore>[] = [
  {
    method: 'cliSignIns.create',
    name: 'a new sign-in waits, with nobody on it',
    fixture: fixture(),
    run: async (store) => {
      const made = await store.cliSignIns.create({
        machineTokenHash: 'hash-new',
        publicKey: 'key-new',
        label: 'desk',
        callbackPort: 41234,
        expiresAt: at(30),
      });
      const { id, createdAt: _createdAt, ...rest } = made;
      const { createdAt: _readAt, id: _readId, ...read } = (await store.cliSignIns.get(id)) ?? {};
      return { rest, read };
    },
  },
  {
    method: 'cliSignIns.get',
    name: 'one sign-in by its id, or nothing',
    fixture: fixture(),
    run: async (store) => [
      await store.cliSignIns.get(ASK.accepted),
      await store.cliSignIns.get(uid(899)),
    ],
  },
  {
    method: 'cliSignIns.countOpen',
    name: 'only the ones still waiting count',
    fixture: fixture(),
    run: async (store) => [
      await store.cliSignIns.countOpen(at(2)),
      await store.cliSignIns.countOpen(at(5)),
      await store.cliSignIns.countOpen(at(20)),
    ],
  },
  {
    method: 'cliSignIns.purgeBefore',
    name: 'the expired go, the rest stay',
    fixture: fixture(),
    run: async (store) => ({
      none: await store.cliSignIns.purgeBefore(at(4)),
      one: await store.cliSignIns.purgeBefore(at(5)),
      left: await all(store),
    }),
  },
  {
    method: 'cliSignIns.accept',
    name: 'a waiting sign-in is accepted once, and only in time',
    fixture: fixture(),
    run: async (store) => {
      const by = (subject: string) => ({
        subject,
        sessionId: `session-${subject}`,
        sealedKey: `sbox1:${subject}`,
        grantHash: `grant-${subject}`,
      });
      return {
        expired: await store.cliSignIns.accept(ASK.expired, by('bob'), at(5)),
        denied: await store.cliSignIns.accept(ASK.denied, by('bob'), at(5)),
        taken: await store.cliSignIns.accept(ASK.accepted, by('bob'), at(5)),
        first: await store.cliSignIns.accept(ASK.waiting, by('bob'), at(5)),
        second: await store.cliSignIns.accept(ASK.waiting, by('cy'), at(6)),
        rows: await all(store),
      };
    },
  },
  {
    method: 'cliSignIns.deny',
    name: 'only an unanswered sign-in is denied',
    fixture: fixture(),
    run: async (store) => ({
      waiting: await store.cliSignIns.deny(ASK.waiting, at(7)),
      again: await store.cliSignIns.deny(ASK.waiting, at(8)),
      accepted: await store.cliSignIns.deny(ASK.accepted, at(7)),
      rows: await all(store),
    }),
  },
  {
    method: 'cliSignIns.recordMiss',
    name: 'a wrong grant counts, and the last one closes the sign-in',
    fixture: fixture(),
    run: async (store) => {
      await store.cliSignIns.recordMiss(ASK.accepted, 1, null);
      const counted = await store.cliSignIns.get(ASK.accepted);
      await store.cliSignIns.recordMiss(ASK.accepted, 5, at(9));
      return { counted, closed: await store.cliSignIns.get(ASK.accepted) };
    },
  },
  {
    method: 'cliSignIns.consume',
    name: 'handing over empties the row',
    fixture: fixture(),
    run: async (store) => {
      await store.cliSignIns.consume(ASK.accepted, at(9));
      return store.cliSignIns.get(ASK.accepted);
    },
  },
];
