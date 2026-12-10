import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { ANN, BOB, CHAT, PROJECT, at, chatWorld, uid } from '../chats/fixtures';

const MACHINE = { ann: uid(901), bob: uid(902) };
const STREAM = { ann: uid(911), bob: uid(912), next: uid(913) };

function machine(id: string, subject: string, connection: string, seen: number) {
  return {
    id,
    project_id: PROJECT.annCode,
    subject,
    label: `${subject}-laptop`,
    root: `/home/${subject}/work`,
    connection,
    sends_queue: subject === ANN,
    connected_at: at(1),
    seen_at: at(seen),
    disconnected_at: null,
    files_changed_at: subject === ANN ? at(9) : null,
  };
}

function call(
  n: number,
  minute: number,
  state: { delivered?: boolean; answered?: boolean; canceled?: boolean; machine?: string } = {}
) {
  return {
    id: uid(920 + n),
    machine_id: state.machine ?? MACHINE.ann,
    chat_id: CHAT.annCode,
    tool: 'code_run',
    input: `in-${n}`,
    result: state.answered ? `out-${n}` : null,
    is_error: false,
    created_at: at(minute),
    delivered_at: state.delivered ? at(minute + 1) : null,
    answered_at: state.answered ? at(minute + 2) : null,
    canceled_at: state.canceled ? at(minute + 2) : null,
  };
}

const fixture = () => ({
  ...chatWorld(),
  code_machines: [
    machine(MACHINE.ann, ANN, STREAM.ann, 10),
    machine(MACHINE.bob, BOB, STREAM.bob, 4),
  ],
  code_machine_calls: [
    call(1, 5),
    call(2, 3),
    call(3, 3),
    call(4, 2, { delivered: true }),
    call(5, 1, { delivered: true, answered: true }),
    call(6, 1, { delivered: true, canceled: true }),
    call(7, 1, { canceled: true }),
    call(8, 1, { machine: MACHINE.bob }),
  ],
});

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
const calls = async (store: DataStore, ns: number[]) =>
  Promise.all(ns.map((n) => store.codeMachines.getCall(uid(920 + n))));

export const codeMachineScenarios: Scenario<DataStore>[] = [
  {
    method: 'codeMachines.connect',
    name: 'a new machine, then the same one taken over by another stream',
    fixture: fixture(),
    run: async (store) => {
      const fresh = await store.codeMachines.connect({
        projectId: PROJECT.annCode,
        subject: 'cy',
        label: 'desk',
        root: '/srv/app',
        connection: STREAM.next,
        sendsQueue: false,
        now: at(20),
      });
      const again = await store.codeMachines.connect({
        projectId: PROJECT.annCode,
        subject: ANN,
        label: 'ann-desktop',
        root: '/work',
        connection: STREAM.next,
        sendsQueue: true,
        now: at(21),
      });
      const { id: _id, ...rest } = fresh;
      return {
        rest,
        again,
        // Handed out before and never answered: handed out again.
        claimed: ids(await store.codeMachines.claimCalls(MACHINE.ann, at(22))),
        oldStream: await store.codeMachines.touch(MACHINE.ann, STREAM.ann, at(23)),
      };
    },
  },
  {
    method: 'codeMachines.touch',
    name: 'only the stream that holds it',
    fixture: fixture(),
    run: async (store) => [
      await store.codeMachines.touch(MACHINE.ann, STREAM.bob, at(30)),
      await store.codeMachines.touch(MACHINE.ann, STREAM.ann, at(30)),
      await store.codeMachines.touch(uid(999), STREAM.ann, at(30)),
      await store.codeMachines.get(MACHINE.ann),
    ],
  },
  {
    method: 'codeMachines.disconnect',
    name: 'the holder marks the machine gone and drops its calls; the row stays',
    fixture: fixture(),
    run: async (store) => {
      await store.codeMachines.disconnect(MACHINE.ann, STREAM.bob, at(30));
      const kept = await store.codeMachines.get(MACHINE.ann);
      await store.codeMachines.disconnect(MACHINE.ann, STREAM.ann, at(31));
      // Again, later: it stays gone as it went.
      await store.codeMachines.disconnect(MACHINE.ann, STREAM.ann, at(32));
      return {
        kept,
        gone: await store.codeMachines.get(MACHINE.ann),
        connected: await store.codeMachines.getForProject(PROJECT.annCode, ANN, at(0)),
        touched: await store.codeMachines.touch(MACHINE.ann, STREAM.ann, at(33)),
        calls: await calls(store, [1, 8]),
      };
    },
  },
  {
    method: 'codeMachines.getLastForProject',
    name: 'the folder is known after the machine went, and back when it returns',
    fixture: fixture(),
    run: async (store) => {
      await store.codeMachines.disconnect(MACHINE.ann, STREAM.ann, at(30));
      const went = await store.codeMachines.getLastForProject(PROJECT.annCode, ANN);
      await store.codeMachines.connect({
        projectId: PROJECT.annCode,
        subject: ANN,
        label: 'ann-laptop',
        root: '/home/ann/work',
        connection: STREAM.next,
        sendsQueue: true,
        now: at(40),
      });
      return {
        went,
        back: await store.codeMachines.getLastForProject(PROJECT.annCode, ANN),
        nobody: await store.codeMachines.getLastForProject(PROJECT.annCode, 'cy'),
      };
    },
  },
  {
    method: 'codeMachines.markFilesChanged',
    name: 'a connected machine only',
    fixture: fixture(),
    run: async (store) => {
      const marked = await store.codeMachines.markFilesChanged(MACHINE.bob, at(35));
      await store.codeMachines.disconnect(MACHINE.ann, STREAM.ann, at(36));
      return {
        marked,
        afterGone: await store.codeMachines.markFilesChanged(MACHINE.ann, at(37)),
        nobody: await store.codeMachines.markFilesChanged(uid(999), at(37)),
        bob: (await store.codeMachines.get(MACHINE.bob))?.filesChangedAt,
        ann: (await store.codeMachines.get(MACHINE.ann))?.filesChangedAt,
      };
    },
  },
  {
    method: 'codeMachines.getForProject',
    name: 'own machine, seen since',
    fixture: fixture(),
    run: async (store) => [
      await store.codeMachines.getForProject(PROJECT.annCode, ANN, at(10)),
      await store.codeMachines.getForProject(PROJECT.annCode, ANN, at(11)),
      await store.codeMachines.getForProject(PROJECT.annCode, 'cy', at(0)),
      await store.codeMachines.getForProject(PROJECT.annChat, ANN, at(0)),
    ],
  },
  {
    method: 'codeMachines.get',
    name: 'by id',
    fixture: fixture(),
    run: async (store) => [
      await store.codeMachines.get(MACHINE.bob),
      await store.codeMachines.get(uid(999)),
    ],
  },
  {
    method: 'codeMachines.createCall',
    name: 'waiting, readable after',
    fixture: fixture(),
    run: async (store) => {
      const created = await store.codeMachines.createCall({
        machineId: MACHINE.bob,
        chatId: CHAT.annCode,
        tool: 'code_ls',
        input: 'sealed',
      });
      const fromPage = await store.codeMachines.createCall({
        machineId: MACHINE.bob,
        chatId: null,
        tool: 'fs_list',
        input: 'sealed-under-the-project',
      });
      const { id: _id, createdAt: _createdAt, ...rest } = created;
      const { id: _pageId, createdAt: _pageAt, ...page } = fromPage;
      return { rest, page, same: (await store.codeMachines.getCall(created.id))?.input };
    },
  },
  {
    method: 'codeMachines.getCall',
    name: 'by id',
    fixture: fixture(),
    run: async (store) => [
      ...(await calls(store, [5, 6])),
      await store.codeMachines.getCall(uid(999)),
    ],
  },
  {
    method: 'codeMachines.claimCalls',
    name: 'the waiting ones once, oldest first, ties by id',
    fixture: fixture(),
    run: async (store) => [
      await store.codeMachines.claimCalls(MACHINE.ann, at(40)),
      await store.codeMachines.claimCalls(MACHINE.ann, at(41)),
      ids(await store.codeMachines.claimCalls(uid(999), at(41))),
    ],
  },
  {
    method: 'codeMachines.answerCall',
    name: 'its own open call, once',
    fixture: fixture(),
    run: async (store) => {
      const answer = (n: number, machineId = MACHINE.ann) =>
        store.codeMachines.answerCall({
          id: uid(920 + n),
          machineId,
          result: 'done',
          isError: n === 4,
          now: at(50),
        });
      return [
        await answer(4),
        await answer(4),
        await answer(5),
        await answer(6),
        await answer(1, MACHINE.bob),
        await calls(store, [4, 5, 1]),
      ];
    },
  },
  {
    method: 'codeMachines.cancelCall',
    name: 'a call not answered yet',
    fixture: fixture(),
    run: async (store) => [
      await store.codeMachines.cancelCall(uid(921), at(60)),
      await store.codeMachines.cancelCall(uid(921), at(61)),
      await store.codeMachines.cancelCall(uid(925), at(60)),
      await calls(store, [1, 5]),
    ],
  },
  {
    method: 'codeMachines.takeCanceled',
    name: 'names the ones the machine saw, drops them all',
    fixture: fixture(),
    run: async (store) => [
      await store.codeMachines.takeCanceled(MACHINE.ann),
      await store.codeMachines.takeCanceled(MACHINE.ann),
      await calls(store, [6, 7, 4]),
    ],
  },
  {
    method: 'codeMachines.deleteCall',
    name: 'one call',
    fixture: fixture(),
    run: async (store) => {
      await store.codeMachines.deleteCall(uid(925));
      return calls(store, [5, 4]);
    },
  },
];
