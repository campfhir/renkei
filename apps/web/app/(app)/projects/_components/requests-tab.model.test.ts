import type { RequestView } from '@/lib/projects/asking';
import {
  answerCall,
  answerProblem,
  answers,
  initRequests,
  requestsLead,
  requestsReducer,
  sendCall,
  type RequestsAction,
} from './requests-tab.model';

const after = (...actions: RequestsAction[]) => actions.reduce(requestsReducer, initRequests());

const request = (extra: Partial<RequestView> = {}): RequestView => ({
  id: 'r1',
  askedBy: 'hedy',
  text: 'Add a pricing page',
  status: 'open',
  answeredBy: null,
  answeredAt: null,
  note: null,
  deliverableId: null,
  askedAt: '2026-12-13T10:00:00.000Z',
  ...extra,
});

describe('asking for something on a project', () => {
  it('sends nothing until something is typed, then the words trimmed', () => {
    expect(sendCall(initRequests(), 'p1')).toBeNull();
    expect(sendCall(after({ type: 'typed', draft: '  Add a pricing page ' }), 'p1')).toEqual({
      url: '/api/projects/p1/requests',
      method: 'POST',
      body: { request: 'Add a pricing page' },
    });
  });

  it('clears what was typed once it is sent', () => {
    expect(after({ type: 'typed', draft: 'Add it' }, { type: 'saved' })).toEqual(initRequests());
  });
});

describe('answering a request', () => {
  it('is for whoever runs the plan, and only while it is open', () => {
    expect(answers({ myRole: 'manager' }, request())).toBe(true);
    expect(answers({ myRole: 'product_owner' }, request())).toBe(true);
    expect(answers({ myRole: 'contributor' }, request())).toBe(false);
    expect(answers({ myRole: 'stakeholder' }, request())).toBe(false);
    expect(answers({ myRole: 'manager' }, request({ status: 'declined' }))).toBe(false);
  });

  it('takes it on as a deliverable named as it was asked, under a milestone', () => {
    const state = after({
      type: 'answerOpened',
      request: request(),
      kind: 'accept',
      milestoneId: 'm1',
    });
    expect(answerCall(state, 'p1')).toEqual({
      url: '/api/projects/p1/requests/r1',
      method: 'PATCH',
      body: { answer: 'accept', name: 'Add a pricing page', milestoneId: 'm1' },
    });
    const noted = requestsReducer(state, {
      type: 'answerEdited',
      field: 'note',
      value: ' For the spring release ',
    });
    expect(answerCall(noted, 'p1')?.body).toMatchObject({ note: 'For the spring release' });
  });

  it('cannot take it on without a name or a milestone to put it under', () => {
    const state = after({
      type: 'answerOpened',
      request: request(),
      kind: 'accept',
      milestoneId: '',
    });
    expect(answerProblem(state.answering!)).toBe('Add a milestone to the plan first.');
    expect(answerCall(state, 'p1')).toBeNull();
    const unnamed = requestsReducer(
      requestsReducer(state, { type: 'answerEdited', field: 'milestoneId', value: 'm1' }),
      { type: 'answerEdited', field: 'name', value: ' ' }
    );
    expect(answerProblem(unnamed.answering!)).toBe('Give the deliverable a name.');
  });

  it('declines or answers only with a note', () => {
    const declining = after({
      type: 'answerOpened',
      request: request(),
      kind: 'decline',
      milestoneId: 'm1',
    });
    expect(answerProblem(declining.answering!)).toBe('Say why, so they are not left guessing.');
    expect(answerCall(declining, 'p1')).toBeNull();
    const said = requestsReducer(declining, {
      type: 'answerEdited',
      field: 'note',
      value: 'Out of scope this year.',
    });
    expect(answerCall(said, 'p1')?.body).toEqual({
      answer: 'decline',
      note: 'Out of scope this year.',
    });
  });

  it('closes the answer without sending it', () => {
    const state = after(
      { type: 'answerOpened', request: request(), kind: 'answer', milestoneId: 'm1' },
      { type: 'answerClosed' }
    );
    expect(state.answering).toBeNull();
  });
});

describe('what the tab says', () => {
  it('tells whoever answers that nothing is work until they take it on', () => {
    expect(requestsLead({ myRole: 'manager' })).toContain('nothing becomes work until you do');
    expect(requestsLead({ myRole: 'stakeholder' })).toBe(
      'What you asked for, and the answer to each.'
    );
  });
});
