import type { ChatBlock, ChatMessageView } from '@/lib/chat/views';
import {
  INTERVIEW_START,
  NO_ABOUT_OFFER,
  aboutOfferReducer,
  canAnswer,
  canSend,
  interviewReducer,
  interviewRunning,
  offerShown,
  opensRound,
  roundOver,
  savedShown,
  savesSinceOpen,
  type AboutOfferAction,
  type InterviewAction,
} from './about-interview.model';

const offer = (actions: AboutOfferAction[]) => actions.reduce(aboutOfferReducer, NO_ABOUT_OFFER);
const talk = (actions: InterviewAction[]) => actions.reduce(interviewReducer, INTERVIEW_START);

let seq = 0;
function row(
  role: 'user' | 'assistant',
  kind: ChatMessageView['kind'],
  blocks: ChatBlock[],
  status: ChatMessageView['status'] = 'complete'
): ChatMessageView {
  seq += 1;
  return {
    id: `m${seq}`,
    turnId: 't1',
    seq,
    role,
    kind,
    status,
    blocks,
    llmModelId: null,
    provider: null,
    model: null,
    stopReason: null,
    usage: null,
    error: null,
    createdAt: '2026-12-31T10:00:00.000Z',
    attachments: [],
  };
}
const opener = () =>
  row('user', 'note', [{ type: 'text', text: 'Opened the questions about me.' }]);
const form = (id: string) =>
  row('assistant', 'assistant', [
    { type: 'tool_use', id, name: 'chat_ask_form', input: { questions: [{ question: 'Role?' }] } },
  ]);
const formShown = (id: string) =>
  row('user', 'tool_results', [{ type: 'tool_result', toolUseId: id, content: 'Shown.' }]);
const answers = () =>
  row('user', 'prompt', [{ type: 'text', text: 'My answers:\n\nQ: Role?\nA: Nurse' }]);
const save = (id: string) =>
  row('assistant', 'assistant', [
    { type: 'tool_use', id, name: 'renkei_set_my_context', input: { markdown: '# Role' } },
  ]);
const saveResult = (id: string, isError = false) =>
  row('user', 'tool_results', [
    { type: 'tool_result', toolUseId: id, content: isError ? 'Too long' : 'Saved.', isError },
  ]);
const said = (text: string, status: ChatMessageView['status'] = 'complete') =>
  row('assistant', 'assistant', [{ type: 'text', text }], status);

const opened = (messages: ChatMessageView[]): InterviewAction => ({
  type: 'opened',
  chatId: 'c1',
  messages,
  activeTurn: null,
  artifacts: [],
});
const TURN = { turnId: 't9', userMessageId: 'u9', userMessageSeq: 900 };
const AT = '2026-12-31T11:00:00.000Z';

describe('the offer above the message box', () => {
  it('shows once the server says the questions are offered, and not before', () => {
    expect(offerShown(offer([]))).toBe(false);
    expect(offerShown(offer([{ type: 'read', offered: false }]))).toBe(false);
    expect(offerShown(offer([{ type: 'read', offered: true }]))).toBe(true);
  });

  it('steps aside while the questions are open and comes back when they are closed unanswered', () => {
    const open = offer([{ type: 'read', offered: true }, { type: 'opened' }]);
    expect(offerShown(open)).toBe(false);
    expect(offerShown(aboutOfferReducer(open, { type: 'closed' }))).toBe(true);
  });

  it('"Not now" takes it away and nothing says saved', () => {
    const gone = offer([{ type: 'read', offered: true }, { type: 'dismissed' }]);
    expect(offerShown(gone)).toBe(false);
    expect(savedShown(gone)).toBe(false);
  });

  it('after "Not now" the bar comes back when the server offers the questions again', () => {
    const again = offer([
      { type: 'read', offered: true },
      { type: 'dismissed' },
      { type: 'read', offered: false },
      { type: 'read', offered: true },
    ]);
    expect(offerShown(again)).toBe(true);
  });

  it('a save ends the offer; "Saved to About you" shows once the questions are closed', () => {
    const saved = offer([{ type: 'read', offered: true }, { type: 'opened' }, { type: 'saved' }]);
    expect(offerShown(saved)).toBe(false);
    expect(savedShown(saved)).toBe(false);
    const closed = aboutOfferReducer(saved, { type: 'closed' });
    expect(savedShown(closed)).toBe(true);
    // A late read of the offer does not bring the bar back over it.
    expect(offerShown(aboutOfferReducer(closed, { type: 'read', offered: true }))).toBe(false);
  });

  it('the questions can be opened with no offer standing, from the Profile page', () => {
    const open = offer([{ type: 'opened' }, { type: 'saved' }, { type: 'closed' }]);
    expect(savedShown(open)).toBe(true);
  });
});

describe('a round of the conversation', () => {
  it('is over when nothing has been said, so opening starts one', () => {
    expect(roundOver([])).toBe(true);
    expect(opensRound(talk([opened([])]))).toBe(true);
  });

  it('is still open while a form waits for answers: opening picks it up and says nothing', () => {
    const waiting = [opener(), form('f1'), formShown('f1')];
    expect(roundOver(waiting)).toBe(false);
    expect(opensRound(talk([opened(waiting)]))).toBe(false);
  });

  it('is still open after a plain follow-up question', () => {
    expect(
      roundOver([opener(), form('f1'), formShown('f1'), answers(), said('Which EHR do you use?')])
    ).toBe(false);
  });

  it('is over once the document was saved, so opening again starts a new one', () => {
    const done = [
      opener(),
      form('f1'),
      formShown('f1'),
      answers(),
      save('s1'),
      saveResult('s1'),
      said('Saved.'),
    ];
    expect(roundOver(done)).toBe(true);
    expect(opensRound(talk([opened(done)]))).toBe(true);
  });

  it('a save the tool refused does not end it', () => {
    expect(
      roundOver([
        opener(),
        answers(),
        save('s1'),
        saveResult('s1', true),
        said('Let me shorten it.'),
      ])
    ).toBe(false);
  });

  it('is over when the reply failed or never began, so the person is not left with a dead end', () => {
    expect(roundOver([opener(), said('', 'failed')])).toBe(true);
    expect(roundOver([opener(), said('Hel', 'interrupted')])).toBe(true);
    expect(roundOver([opener()])).toBe(true);
  });

  it('a reply already being written is followed, not started over', () => {
    const state = talk([
      {
        type: 'opened',
        chatId: 'c1',
        messages: [opener()],
        activeTurn: {
          id: 't1',
          status: 'running',
          kind: 'reply',
          error: null,
          startedAt: AT,
          finishedAt: null,
        },
        artifacts: [],
      },
    ]);
    expect(interviewRunning(state)).toBe(true);
    expect(opensRound(state)).toBe(false);
  });

  it('an opening line that was refused is not said again by itself', () => {
    const refused = talk([
      opened([]),
      { type: 'asked' },
      { type: 'refused', problem: 'No model.' },
    ]);
    expect(refused.problem).toBe('No model.');
    expect(opensRound(refused)).toBe(false);
  });
});

describe('sending in the conversation', () => {
  it('the opening line goes in the thread as a note and the reply is followed', () => {
    const state = talk([
      opened([]),
      { type: 'asked' },
      { type: 'begun', turn: TURN, text: 'Opened the questions about me.', kind: 'note', at: AT },
    ]);
    expect(state.thread.messages.map((message) => [message.id, message.kind])).toEqual([
      ['u9', 'note'],
    ]);
    expect(state.activeTurnId).toBe('t9');
    expect(state.busy).toBe(false);
    expect(opensRound(state)).toBe(false);
  });

  it('Send is for something typed, between replies; a sent message empties the box', () => {
    const ready = talk([opened([opener(), said('Anything to add?')])]);
    expect(canSend(ready)).toBe(false);
    const typed = interviewReducer(ready, { type: 'typed', text: '  I work nights. ' });
    expect(canSend(typed)).toBe(true);
    const sent = [
      { type: 'asked' } as const,
      { type: 'begun', turn: TURN, text: 'I work nights.', kind: 'prompt', at: AT } as const,
    ].reduce(interviewReducer, typed);
    expect(sent.draft).toBe('');
    expect(canSend(interviewReducer(sent, { type: 'typed', text: 'More' }))).toBe(false);
  });

  it('a form answered while something is typed leaves the typed words in the box', () => {
    const typed = talk([
      opened([opener(), form('f1'), formShown('f1')]),
      { type: 'typed', text: 'Also' },
    ]);
    expect(canAnswer(typed)).toBe(true);
    const answered = interviewReducer(typed, {
      type: 'begun',
      turn: TURN,
      text: 'My answers:\n\nQ: Role?\nA: Nurse',
      kind: 'prompt',
      at: AT,
    });
    expect(answered.draft).toBe('Also');
    expect(canAnswer(answered)).toBe(false);
  });

  it('a refused send says why and can be tried again', () => {
    const refused = talk([
      opened([opener(), said('Anything to add?')]),
      { type: 'typed', text: 'Yes' },
      { type: 'asked' },
      { type: 'refused', problem: 'A reply is already in progress.' },
    ]);
    expect(refused.problem).toBe('A reply is already in progress.');
    expect(refused.draft).toBe('Yes');
    expect(canSend(refused)).toBe(true);
  });

  it('the end of the reply frees the box', () => {
    const running = talk([
      opened([]),
      { type: 'begun', turn: TURN, text: 'Opened the questions about me.', kind: 'note', at: AT },
    ]);
    const ended = interviewReducer(running, {
      type: 'event',
      event: { type: 'turn_end', turnId: 't9', status: 'completed', error: null },
    });
    expect(interviewRunning(ended)).toBe(false);
  });
});

describe('what counts as saved', () => {
  it('counts saves made since the questions were opened, not ones from an earlier round', () => {
    const earlier = [opener(), save('s1'), saveResult('s1'), said('Saved.')];
    const state = talk([opened(earlier)]);
    expect(savesSinceOpen(state)).toBe(0);
    const again = [
      { type: 'event', event: { type: 'row', message: save('s2') } } as const,
      { type: 'event', event: { type: 'row', message: saveResult('s2') } } as const,
    ].reduce(interviewReducer, state);
    expect(savesSinceOpen(again)).toBe(1);
  });

  it('a save the tool refused is not one', () => {
    const state = [
      { type: 'event', event: { type: 'row', message: save('s1') } } as const,
      { type: 'event', event: { type: 'row', message: saveResult('s1', true) } } as const,
    ].reduce(interviewReducer, talk([opened([opener()])]));
    expect(savesSinceOpen(state)).toBe(0);
  });
});
