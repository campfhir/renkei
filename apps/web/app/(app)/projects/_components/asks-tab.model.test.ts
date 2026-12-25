import type { FaqView, RequestView } from '@/lib/projects/asking';
import {
  answerCall,
  answerProblem,
  askOffers,
  asksReducer,
  faqCall,
  initAsks,
  keepsFaq,
  removeFaqCall,
  shownAsks,
  withdrawCall,
  type AsksAction,
} from './asks-tab.model';

const ask = (extra: Partial<RequestView> = {}): RequestView => ({
  id: 'r1',
  askedBy: 'hedy',
  kind: 'request',
  title: 'Pricing page',
  text: 'Add a pricing page before launch.',
  decisionId: null,
  status: 'open',
  answeredBy: null,
  answeredAt: null,
  note: null,
  deliverableId: null,
  askedAt: '2026-12-13T10:00:00.000Z',
  ...extra,
});

const faq: FaqView = {
  id: 'f1',
  question: 'When do we launch?',
  answer: 'In March.',
  answeredBy: 'ada',
  updatedAt: '2026-12-13T10:00:00.000Z',
};

const fold = (...actions: AsksAction[]) => actions.reduce(asksReducer, initAsks());
const opened = (
  kind: 'accept' | 'answer' | 'decline' | 'decide',
  milestoneId = 'm1'
): AsksAction => ({
  type: 'answerOpened',
  request: ask(),
  kind,
  milestoneId,
  stakeholdersVote: true,
});

describe('what the Asks tab lists', () => {
  it('puts what waits, what is closed and the FAQ behind a chip each, with a count', () => {
    const shown = shownAsks({
      requests: [
        ask(),
        ask({ id: 'r2', status: 'answered' }),
        ask({ id: 'r3', status: 'withdrawn' }),
      ],
      faqs: [faq],
    });
    expect(shown.waiting.map((item) => item.id)).toEqual(['r1']);
    expect(shown.closed.map((item) => item.id)).toEqual(['r2', 'r3']);
    expect(shown.counts).toEqual({ waiting: 1, closed: 2, faq: 1 });
  });

  it('keeps the chip chosen after something is saved', () => {
    expect(fold({ type: 'shelfChosen', shelf: 'faq' }, { type: 'saved' }).shelf).toBe('faq');
  });
});

describe('what each person is offered on an ask', () => {
  it('the project manager or product owner answers it and may put it to a decision', () => {
    const offers = askOffers({ myRole: 'product_owner', closed: null }, 'grace', ask());
    expect(offers).toEqual({ answer: true, decide: true, withdraw: false });
  });

  it('one already waiting on a decision is not put to another', () => {
    const offers = askOffers({ myRole: 'manager', closed: null }, 'ada', ask({ decisionId: 'd1' }));
    expect(offers).toMatchObject({ answer: true, decide: false });
  });

  it('a contributor reads it and does not answer; whoever asked may withdraw it', () => {
    expect(askOffers({ myRole: 'contributor', closed: null }, 'kat', ask())).toEqual({
      answer: false,
      decide: false,
      withdraw: false,
    });
    expect(askOffers({ myRole: 'follower', closed: null }, 'hedy', ask()).withdraw).toBe(true);
  });

  it('nothing is offered on one that was answered, or on a project that ended', () => {
    const none = { answer: false, decide: false, withdraw: false };
    expect(
      askOffers({ myRole: 'manager', closed: null }, 'ada', ask({ status: 'declined' }))
    ).toEqual(none);
    const closed = { as: 'completed' as const, at: '', by: null, note: null, archived: false };
    expect(askOffers({ myRole: 'manager', closed }, 'hedy', ask())).toEqual(none);
    expect(keepsFaq({ myRole: 'manager', closed })).toBe(false);
  });
});

describe('answering an ask', () => {
  it('taking it on starts the deliverable named as the ask, under the first milestone', () => {
    const state = fold(opened('accept'));
    expect(answerCall(state, 'p1')).toEqual({
      url: '/api/projects/p1/requests/r1',
      method: 'PATCH',
      body: { answer: 'accept', name: 'Pricing page', milestoneId: 'm1' },
    });
  });

  it('taking it on needs a milestone to put it under', () => {
    const state = fold(opened('accept', ''));
    expect(state.answering && answerProblem(state.answering)).toBe(
      'Add a milestone to the plan first.'
    );
    expect(answerCall(state, 'p1')).toBeNull();
  });

  it('an answer needs words, and goes to the FAQ only when ticked', () => {
    expect(answerCall(fold(opened('answer')), 'p1')).toBeNull();
    const written = fold(opened('answer'), {
      type: 'answerEdited',
      field: 'note',
      value: ' In March. ',
    });
    expect(answerCall(written, 'p1')?.body).toEqual({
      answer: 'answer',
      note: 'In March.',
      faq: false,
    });
    const kept = asksReducer(written, { type: 'answerSet', field: 'faq', on: true });
    expect(answerCall(kept, 'p1')?.body).toMatchObject({ faq: true });
  });

  it('declining needs a why', () => {
    const state = fold(opened('decline'));
    expect(state.answering && answerProblem(state.answering)).toBe(
      'Say why, so they are not left guessing.'
    );
  });

  it('putting it to a decision needs nothing written, and may leave the stakeholders out', () => {
    expect(answerCall(fold(opened('decide')), 'p1')?.body).toEqual({
      answer: 'decide',
      stakeholdersVote: true,
    });
    const without = fold(opened('decide'), {
      type: 'answerSet',
      field: 'stakeholdersVote',
      on: false,
    });
    expect(answerCall(without, 'p1')?.body).toEqual({ answer: 'decide', stakeholdersVote: false });
  });

  it('withdrawing is one call', () => {
    expect(withdrawCall('p1', 'r1')).toEqual({
      url: '/api/projects/p1/requests/r1',
      method: 'PATCH',
      body: { answer: 'withdraw' },
    });
  });
});

describe('the FAQ', () => {
  it('a new answer needs a question and an answer', () => {
    const empty = fold({ type: 'faqOpened', faq: null });
    expect(faqCall(empty, 'p1')).toBeNull();
    const written = fold(
      { type: 'faqOpened', faq: null },
      { type: 'faqEdited', field: 'question', value: 'When do we launch?' },
      { type: 'faqEdited', field: 'answer', value: 'In March.' }
    );
    expect(faqCall(written, 'p1')).toEqual({
      url: '/api/projects/p1/faqs',
      method: 'POST',
      body: { question: 'When do we launch?', answer: 'In March.' },
    });
  });

  it('rewording one starts from what it says and saves over it', () => {
    const state = fold(
      { type: 'faqOpened', faq },
      { type: 'faqEdited', field: 'answer', value: 'In April.' }
    );
    expect(faqCall(state, 'p1')).toEqual({
      url: '/api/projects/p1/faqs/f1',
      method: 'PATCH',
      body: { question: 'When do we launch?', answer: 'In April.' },
    });
    expect(removeFaqCall('p1', 'f1')).toEqual({
      url: '/api/projects/p1/faqs/f1',
      method: 'DELETE',
    });
  });
});
