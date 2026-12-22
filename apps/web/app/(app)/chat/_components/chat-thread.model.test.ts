/**
 * The thread's send path (chat-thread.model.ts), as a person chatting would
 * describe it: what a Send asks for, the queue behind a running reply,
 * editing and resending an earlier prompt, and the rename / delete dialogs.
 * chat-compaction.spec.ts keeps one real queue drained by the model,
 * surviving a reload; chat-time-zone.spec.ts keeps the browser's time zone
 * reaching the turns route.
 */

import type { AttachmentView, ChatMessageView, QueuedSend } from '@/lib/chat/views';
import {
  connectorsPatch,
  initialModelId,
  modelPickable,
  initialThreadSend,
  isCompactCommand,
  lastQueueId,
  looksForWake,
  menuRefreshOnTurnStart,
  nextToSend,
  sendWaits,
  machineAwayNotice,
  resumeCommand,
  filesWatchRereads,
  refusedForMachineOffline,
  machineOf,
  watchedTurnOf,
  promptActionsOffered,
  promptTextOf,
  queueView,
  refusedForRunningTurn,
  renameRequest,
  resendRequest,
  resentPrompt,
  submitRoute,
  threadSendReducer,
  briefingStage,
  turnRequest,
  wakeFound,
  type ThreadSendAction,
  type ThreadSendState,
  answerLost,
  sendIdFor,
} from './chat-thread.model';

const file = (id: string): AttachmentView => ({
  id,
  filename: `${id}.pdf`,
  contentType: 'application/pdf',
  sizeBytes: 1,
  extractStatus: 'done',
});

const prompt = (text: string, attachments: AttachmentView[] = []): ChatMessageView => ({
  id: 'm1',
  turnId: 't1',
  seq: 3,
  role: 'user',
  kind: 'prompt',
  status: 'complete',
  blocks: [{ type: 'text', text }],
  llmModelId: null,
  provider: null,
  model: null,
  stopReason: null,
  usage: null,
  error: null,
  createdAt: '2026-11-01T09:00:00.000Z',
  attachments,
});

const empty = initialThreadSend({ queue: [] });
const run = (actions: ThreadSendAction[], from: ThreadSendState = empty) =>
  actions.reduce(threadSendReducer, from);

const message = (text: string, attachments: AttachmentView[] = []) => ({ text, attachments });

describe('what a Send asks for', () => {
  it('the text, the files by id and the chat’s model', () => {
    expect(turnRequest(message('Hi', [file('a'), file('b')]), 'model-1')).toEqual({
      text: 'Hi',
      attachmentIds: ['a', 'b'],
      llmModelId: 'model-1',
    });
  });

  it('a spoken message says so, so the reply is written to be heard', () => {
    expect(turnRequest({ ...message('Hi'), voice: true }, null)).toMatchObject({ voice: true });
  });

  it('a message addressed to a bot names it, so the chat hands that bot the task', () => {
    expect(
      turnRequest({ ...message('@Triage look at INC-42'), agentId: 'agent-1' }, null)
    ).toMatchObject({ text: '@Triage look at INC-42', agentId: 'agent-1' });
    expect(turnRequest(message('Hi'), null)).not.toHaveProperty('agentId');
  });

  it('the first message of a chat opened from the briefing takes the briefing along', () => {
    expect(turnRequest(message('What does Grace need?'), null, true)).toMatchObject({
      briefing: true,
    });
    expect(turnRequest(message('And then?'), null, false)).not.toHaveProperty('briefing');
  });

  it('/compact runs a compaction pass rather than going to the model as words', () => {
    expect(isCompactCommand(' /Compact ')).toBe(true);
    expect(isCompactCommand('/compact this please')).toBe(false);
  });

  it('a chat opens on its own model, else the default, else the first, else none', () => {
    const models = [
      { id: 'a', isDefault: false },
      { id: 'b', isDefault: true },
    ];
    expect(initialModelId({ llmModelId: 'z' }, models)).toBe('z');
    expect(initialModelId({ llmModelId: null }, models)).toBe('b');
    expect(initialModelId({ llmModelId: null }, [{ id: 'a', isDefault: false }])).toBe('a');
    expect(initialModelId({ llmModelId: null }, [])).toBeNull();
  });

  it('choosing connectors saves the list; going back to the defaults saves none', () => {
    expect(connectorsPatch(['jira'])).toEqual({ toolConfig: { connectors: ['jira'] } });
    expect(connectorsPatch(null)).toEqual({ toolConfig: null });
  });
});

describe('the queue behind a running reply', () => {
  it('a Send while a reply runs is queued, not rejected; with nothing running it goes', () => {
    expect(submitRoute(empty, true)).toBe('queue');
    expect(submitRoute(empty, false)).toBe('send');
  });

  it('lists each queued send in order, by what it will do', () => {
    const queued = run([
      { type: 'messageQueued', id: 1, sendId: 'send-1', input: message('  Left this for later  ') },
      { type: 'compactQueued', id: 2, sendId: 'send-2' },
      {
        type: 'messageQueued',
        id: 3,
        sendId: 'send-3',
        input: message('', [file('a'), file('b')]),
      },
      { type: 'messageQueued', id: 4, sendId: 'send-4', input: message('', [file('c')]) },
      { type: 'messageQueued', id: 5, sendId: 'send-5', input: message('  ') },
    ]);
    expect(queueView(queued.queue)).toEqual([
      { id: 1, isCompact: false, label: 'Left this for later' },
      { id: 2, isCompact: true, label: 'Compact this conversation' },
      { id: 3, isCompact: false, label: '2 files' },
      { id: 4, isCompact: false, label: '1 file' },
      { id: 5, isCompact: false, label: 'Message' },
    ]);
  });

  it('one can be removed and the rest keep their order; Clear all removes every one', () => {
    const queued = run([
      { type: 'messageQueued', id: 1, sendId: 'send-1', input: message('first') },
      { type: 'compactQueued', id: 2, sendId: 'send-2' },
      { type: 'messageQueued', id: 3, sendId: 'send-3', input: message('third') },
    ]);
    expect(run([{ type: 'queuedRemoved', id: 1 }], queued).queue.map((q) => q.id)).toEqual([2, 3]);
    expect(run([{ type: 'queueCleared' }], queued).queue).toEqual([]);
  });

  it('drains oldest first, one at a time, only once the model is free', () => {
    const queued = run([
      { type: 'messageQueued', id: 1, sendId: 'send-1', input: message('first') },
      { type: 'compactQueued', id: 2, sendId: 'send-2' },
    ]);
    expect(nextToSend(queued.queue, { running: true, readingReply: false })).toBeNull();
    expect(nextToSend(queued.queue, { running: false, readingReply: false })?.id).toBe(1);
    const after = run([{ type: 'queuedSent', id: 1 }], queued);
    expect(nextToSend(after.queue, { running: false, readingReply: false })?.kind).toBe('compact');
    expect(nextToSend([], { running: false, readingReply: false })).toBeNull();
  });

  it('a local chat sends nothing while its machine is away, and the machine’s messages first when it is back', () => {
    const queue: QueuedSend[] = [
      { id: 1, kind: 'message', input: message('from the page') },
      { id: 2, kind: 'message', input: message('typed at the machine'), from: 'machine' },
    ];
    const idle = { running: false, readingReply: false };
    expect(nextToSend(queue, { ...idle, machine: null })).toBeNull();
    // The machine's own screen sends the queue: the page holds back.
    expect(
      nextToSend(queue, { ...idle, machine: { label: 'mac', root: '/w', sendsQueue: true } })
    ).toBeNull();
    // A CLI that does not send the queue leaves it to the page, machine first.
    expect(
      nextToSend(queue, { ...idle, machine: { label: 'mac', root: '/w', sendsQueue: false } })?.id
    ).toBe(2);
    // Any other chat: oldest first, as ever, but the machine still wins a tie.
    expect(nextToSend(queue, idle)?.id).toBe(2);
    expect(nextToSend([queue[0]], idle)?.id).toBe(1);
  });

  it('a send waits while a reply runs or a local chat’s machine is away, and says why', () => {
    expect(sendWaits({ running: false })).toBe(false);
    expect(sendWaits({ running: true })).toBe(true);
    expect(sendWaits({ running: false, machine: null })).toBe(true);
    expect(
      sendWaits({ running: false, machine: { label: 'mac', root: '/w', sendsQueue: true } })
    ).toBe(false);
    expect(machineAwayNotice(null)).toMatch(/not connected/);
    expect(machineAwayNotice(undefined)).toBeNull();
    // The terminal picks the chat up by the head of its id, as its row on the space page shows.
    expect(resumeCommand('1a2b3c4d-5e6f-7a8b-9c0d-112233445566')).toBe('renkei resume 1a2b3c4d');
    // The code pane reads the folder again when it changes there, and when the machine comes or goes.
    const mac = { label: 'mac', root: '/w', connected: true };
    const first = filesWatchRereads(undefined, { type: 'machine', machine: mac });
    expect(first).toEqual({ reread: false, connected: true });
    expect(filesWatchRereads(true, { type: 'changed' })).toEqual({ reread: true, connected: true });
    expect(filesWatchRereads(true, { type: 'machine', machine: mac }).reread).toBe(false);
    const away = filesWatchRereads(true, {
      type: 'machine',
      machine: { ...mac, connected: false },
    });
    expect(away).toEqual({ reread: true, connected: false });
    expect(filesWatchRereads(false, { type: 'machine', machine: mac }).reread).toBe(true);
    expect(filesWatchRereads(undefined, { type: 'machine', machine: null }).reread).toBe(false);
    expect(refusedForMachineOffline({ status: 409, data: { code: 'machine-offline' } })).toBe(true);
    expect(refusedForMachineOffline({ status: 409, data: { code: 'turn-running' } })).toBe(false);
    expect(machineOf({ machine: { label: 'mac', root: '/w', sendsQueue: true } })).toEqual({
      label: 'mac',
      root: '/w',
      sendsQueue: true,
    });
    expect(machineOf({ machine: null })).toBeNull();
    expect(watchedTurnOf({ type: 'turn', turnId: 't-1' })).toBe('t-1');
    expect(watchedTurnOf({ type: 'turn', turnId: null })).toBeNull();
    expect(machineOf({ machine: { label: 3 } })).toBeNull();
  });

  it('waits while the reply is still being read aloud', () => {
    const queued = run([
      { type: 'messageQueued', id: 1, sendId: 'send-1', input: message('later') },
    ]);
    expect(nextToSend(queued.queue, { running: false, readingReply: true })).toBeNull();
  });

  it('a queued spoken message heard again in another language changes only its words', () => {
    const queued = run([
      {
        type: 'messageQueued',
        id: 1,
        sendId: 'send-1',
        input: { ...message('hola'), voice: true },
      },
      { type: 'compactQueued', id: 2, sendId: 'send-2' },
    ]);
    const corrected = run(
      [
        { type: 'queuedTextCorrected', id: 1, text: 'hello' },
        { type: 'queuedTextCorrected', id: 2, text: 'ignored' },
      ],
      queued
    );
    expect(corrected.queue).toEqual([
      {
        id: 1,
        kind: 'message',
        input: { text: 'hello', attachments: [], voice: true },
        sendId: 'send-1',
      },
      { id: 2, kind: 'compact', sendId: 'send-2' },
    ]);
  });

  it('a Send refused for a turn the page had not heard of waits first in line, not lost to an error', () => {
    expect(refusedForRunningTurn({ status: 409, data: { code: 'turn-running' } })).toBe(true);
    expect(refusedForRunningTurn({ status: 409, data: { code: 'locked' } })).toBe(false);
    expect(refusedForRunningTurn({ status: 500, data: null })).toBe(false);
    const held = run(
      [{ type: 'sendHeld', id: 3, sendId: 'send-3', input: message('why would they differ?') }],
      run([{ type: 'messageQueued', id: 2, sendId: 'send-2', input: message('later') }])
    );
    expect(held.queue.map((item) => item.id)).toEqual([3, 2]);
  });

  it('a queued send refused on its way out goes back to the front under its own id', () => {
    const queued = run([
      { type: 'messageQueued', id: 1, sendId: 'send-1', input: message('first') },
      { type: 'messageQueued', id: 2, sendId: 'send-2', input: message('second') },
    ]);
    const refused = run(
      [
        { type: 'queuedSent', id: 1 },
        { type: 'sendHeld', id: 1, sendId: 'send-1', input: message('first') },
      ],
      queued
    );
    expect(refused.queue).toEqual(queued.queue);
  });

  it('a queued message keeps the id it was queued with, held again or not', () => {
    const queued = run([{ type: 'messageQueued', id: 1, sendId: 'send-1', input: message('a') }]);
    expect(queued.queue[0]?.sendId).toBe('send-1');
    const compact = run([{ type: 'compactQueued', id: 2, sendId: 'send-2' }]);
    expect(compact.queue[0]?.sendId).toBe('send-2');
  });

  it('Send pressed again on a message whose answer was lost names the same id; one refused does not', () => {
    const request = JSON.stringify({ text: 'hello' });
    // No answer, or a server down or restarting: it may have gone through.
    expect(answerLost(0)).toBe(true);
    expect(answerLost(502)).toBe(true);
    expect(answerLost(409)).toBe(false);
    expect(answerLost(202)).toBe(false);
    const lost = { request, sendId: 'send-lost' };
    expect(sendIdFor(lost, request, 'fresh')).toBe('send-lost');
    // Another message, or nothing lost: a fresh id.
    expect(sendIdFor(lost, JSON.stringify({ text: 'other' }), 'fresh')).toBe('fresh');
    expect(sendIdFor(null, request, 'fresh')).toBe('fresh');
  });

  it('a reloaded page keeps what was waiting and draws new ids after it', () => {
    const held: QueuedSend[] = [
      { id: 4, kind: 'compact' },
      { id: 9, kind: 'message', input: message('x') },
    ];
    expect(initialThreadSend({ queue: held }).queue).toEqual(held);
    expect(lastQueueId(held)).toBe(9);
    expect(lastQueueId([])).toBe(0);
  });
});

describe('a turn the server started', () => {
  const look = {
    taskWait: false,
    waiting: false,
    turnRunning: false,
    seenAt: '2026-12-07T10:00:00.000Z',
    updatedAt: '2026-12-07T10:00:00.000Z',
  };

  it('is looked for while the chat sleeps on its tasks or watches a pull request, and nothing runs', () => {
    expect(looksForWake({ running: false, taskWait: true, watching: false })).toBe(true);
    expect(looksForWake({ running: false, taskWait: false, watching: true })).toBe(true);
    expect(looksForWake({ running: false, taskWait: false, watching: false })).toBe(false);
    expect(looksForWake({ running: true, taskWait: true, watching: true })).toBe(false);
  });

  it('a quiet watch reads nothing; a running turn is followed', () => {
    expect(wakeFound(look)).toBe(false);
    expect(wakeFound({ ...look, turnRunning: true })).toBe(true);
  });

  it('a chat woken and already answered between two looks is read again', () => {
    expect(wakeFound({ ...look, updatedAt: '2026-12-07T10:00:09.000Z' })).toBe(true);
  });

  it('a chat still suspended on its tasks is left alone; its wait ending is read', () => {
    expect(wakeFound({ ...look, taskWait: true, waiting: true })).toBe(false);
    expect(wakeFound({ ...look, taskWait: true, waiting: false })).toBe(true);
  });
});

describe('editing and resending an earlier prompt', () => {
  it('only the owner may, and only with nothing running or sending', () => {
    expect(promptActionsOffered({ isOwner: true, running: false, sending: false })).toBe(true);
    expect(promptActionsOffered({ isOwner: false, running: false, sending: false })).toBe(false);
    expect(promptActionsOffered({ isOwner: true, running: true, sending: false })).toBe(false);
    expect(promptActionsOffered({ isOwner: true, running: false, sending: true })).toBe(false);
  });

  it('the box gets the prompt’s typed text, without the attachment excerpts the model saw', () => {
    const row = prompt('Summarise this\n<attachment name="a.pdf">lots of text</attachment>');
    expect(promptTextOf(row)).toBe('Summarise this');
  });

  it('while editing, Send resends that prompt — even with a reply running', () => {
    const editing = run([{ type: 'editStarted', message: prompt('Old') }]);
    expect(submitRoute(editing, false)).toBe('resend');
    expect(submitRoute(editing, true)).toBe('resend');
    expect(run([{ type: 'editCancelled' }], editing).editing).toBeNull();
  });

  it('an edited resend sends the new text and new files; the row keeps the old files too', () => {
    const row = prompt('Old', [file('old')]);
    const input = message('New', [file('new')]);
    expect(resendRequest(input, 'model-1')).toEqual({
      text: 'New',
      attachmentIds: ['new'],
      llmModelId: 'model-1',
    });
    expect(resentPrompt(row, input)).toEqual({
      text: 'New',
      attachments: [file('old'), file('new')],
    });
  });

  it('“Resend” as it was sends no text, and the row shows the old prompt', () => {
    const row = prompt('As it was', [file('old')]);
    expect(resendRequest(null, null)).toEqual({ text: null, attachmentIds: [], llmModelId: null });
    expect(resentPrompt(row, null)).toEqual({ text: 'As it was', attachments: [file('old')] });
  });

  it('a resend asks first; cancelling keeps everything; a started resend ends the edit', () => {
    const asked = run([{ type: 'resendAsked', message: prompt('Again') }]);
    expect(asked.confirmResend?.id).toBe('m1');
    expect(run([{ type: 'resendDismissed' }], asked).confirmResend).toBeNull();
    const editing = run([{ type: 'editStarted', message: prompt('Old') }, { type: 'resent' }]);
    expect(editing.editing).toBeNull();
  });
});

describe('rename and delete', () => {
  it('Rename opens on the current title with no old error', () => {
    const failed = run([
      { type: 'renameOpened', title: 'A' },
      { type: 'manageFailed', error: 'No.' },
    ]);
    const reopened = run(
      [{ type: 'dialogClosed' }, { type: 'renameOpened', title: 'Q3 plan' }],
      failed
    );
    expect(reopened).toMatchObject({ dialog: 'rename', renameDraft: 'Q3 plan', manageError: null });
    expect(run([{ type: 'renameOpened', title: null }]).renameDraft).toBe('');
  });

  it('an empty name is refused; a name is saved trimmed', () => {
    expect(renameRequest('   ')).toEqual({ error: 'The name can’t be empty.' });
    expect(renameRequest('  Q3 plan ')).toEqual({ title: 'Q3 plan' });
  });

  it('a refused rename or delete keeps the dialog open with the reason; success closes it', () => {
    const busy = run([{ type: 'deleteOpened' }, { type: 'manageStarted' }]);
    expect(busy.manageBusy).toBe(true);
    const refused = run([{ type: 'manageFailed', error: 'Not yours.' }], busy);
    expect(refused).toMatchObject({
      dialog: 'delete',
      manageBusy: false,
      manageError: 'Not yours.',
    });
    const retried = run([{ type: 'manageStarted' }], refused);
    expect(retried.manageError).toBeNull();
    expect(run([{ type: 'manageDone' }], retried)).toMatchObject({
      dialog: null,
      manageBusy: false,
    });
  });

  it('Switch branch opens its picker', () => {
    expect(run([{ type: 'branchOpened' }]).dialog).toBe('branch');
  });
});

describe('the app menu', () => {
  it('a new chat’s first send re-reads the menu, so the chat is listed while the reply comes', () => {
    expect(menuRefreshOnTurnStart({ messagesBefore: 0, loadedRunning: false })).toBe(true);
  });

  it('a later send leaves the menu to the turn’s end, which brings the title and the order', () => {
    expect(menuRefreshOnTurnStart({ messagesBefore: 3, loadedRunning: false })).toBe(false);
  });

  it('a chat opened while its first reply was already running was listed by that very load', () => {
    expect(menuRefreshOnTurnStart({ messagesBefore: 0, loadedRunning: true })).toBe(false);
  });
});

describe('a model at a token limit', () => {
  it('cannot be picked; any other can', () => {
    expect(modelPickable({ limitReached: 'Weekly limit for this model reached' })).toBe(false);
    expect(modelPickable({ limitReached: null })).toBe(true);
    expect(modelPickable({})).toBe(true);
  });
});

describe('a conversation that opens with the briefing', () => {
  const opened = { opened: true, words: 'Good morning.', sounding: false, messages: 0 };

  it('gets the words, reads them, then waits to be asked', () => {
    expect(briefingStage({ ...opened, words: null })).toBe('getting');
    expect(briefingStage({ ...opened, sounding: true })).toBe('reading');
    expect(briefingStage(opened)).toBe('read');
    expect(briefingStage({ ...opened, words: 'failed' })).toBe('failed');
  });

  it('is an ordinary conversation once something is asked, as any other chat is', () => {
    expect(briefingStage({ ...opened, messages: 1 })).toBeNull();
    expect(briefingStage({ ...opened, opened: false })).toBeNull();
  });
});
