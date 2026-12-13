import type { TicketCard, TicketsView } from '@/lib/projects/tickets';
import {
  addCall,
  draftProblem,
  initTickets,
  removeCall,
  ticketsReducer,
  tiesTickets,
  unreadNotice,
  type TicketsAction,
  type TicketsState,
} from './tickets-card.model';

const card: TicketCard = {
  title: 'Login fails on Safari',
  status: 'In Progress',
  stage: 'doing',
  url: 'u',
};
const view = (keys: string[], connected = true): TicketsView => ({
  connected,
  tickets: keys.map((key) => ({ key, addedBy: 'ann', card: connected ? { ...card } : null })),
});
const after = (...actions: TicketsAction[]): TicketsState =>
  actions.reduce(ticketsReducer, initTickets());
const typed = (value: string): TicketsAction => ({ type: 'typed', value });

describe('a deliverable’s tickets', () => {
  it('are tied by whoever changes the plan and by the deliverable’s owner', () => {
    const bobs = { ownerSubject: 'bob' };
    expect(tiesTickets({ myRole: 'manager' }, 'ann', bobs)).toBe(true);
    expect(tiesTickets({ myRole: 'contributor' }, 'bob', bobs)).toBe(true);
    expect(tiesTickets({ myRole: 'contributor' }, 'cat', bobs)).toBe(false);
    expect(tiesTickets({ myRole: 'stakeholder' }, 'bob', bobs)).toBe(false);
  });

  it('Add is off until the list is loaded and the box names a ticket', () => {
    expect(addCall(after(typed('ENG-7')), 'p1', 'd1')).toBeNull();
    const loaded = after({ type: 'loaded', view: view([]) });
    expect(addCall(loaded, 'p1', 'd1')).toBeNull();
    expect(addCall(ticketsReducer(loaded, typed('the login bug')), 'p1', 'd1')).toBeNull();
  });

  it('Add sends the key, from a key in any case or a pasted link', () => {
    const loaded = after({ type: 'loaded', view: view([]) });
    expect(addCall(ticketsReducer(loaded, typed(' eng-7 ')), 'p1', 'd1')).toEqual({
      url: '/api/projects/p1/deliverables/d1/tickets',
      method: 'POST',
      body: { ticket: 'ENG-7' },
    });
    expect(
      addCall(ticketsReducer(loaded, typed('https://acme.atlassian.net/browse/HELP-12')), 'p', 'd')
        ?.body
    ).toEqual({ ticket: 'HELP-12' });
  });

  it('says why what is typed cannot be added, and nothing while the box is empty', () => {
    const loaded = after({ type: 'loaded', view: view(['ENG-7']) });
    expect(draftProblem(loaded)).toBeNull();
    expect(draftProblem(ticketsReducer(loaded, typed('soon')))).toBe(
      'Type a key like ENG-789, or paste the ticket’s link.'
    );
    const again = ticketsReducer(loaded, typed('eng-7'));
    expect(draftProblem(again)).toBe('ENG-7 is already here.');
    expect(addCall(again, 'p1', 'd1')).toBeNull();
  });

  it('holds twenty tickets and no more', () => {
    const keys = Array.from({ length: 20 }, (_, index) => `ENG-${index + 1}`);
    const full = after({ type: 'loaded', view: view(keys) }, typed('ENG-99'));
    expect(draftProblem(full)).toBe('A deliverable holds at most 20 tickets.');
    expect(addCall(full, 'p1', 'd1')).toBeNull();
  });

  it('a second press while one is on its way sends nothing', () => {
    const sending = after({ type: 'loaded', view: view([]) }, typed('ENG-7'), { type: 'sent' });
    expect(addCall(sending, 'p1', 'd1')).toBeNull();
  });

  it('a saved ticket empties the box; a refused one keeps what was typed and shows why', () => {
    const sent = after({ type: 'loaded', view: view([]) }, typed('ENG-7'), { type: 'sent' });
    expect(ticketsReducer(sent, { type: 'saved' })).toMatchObject({ draft: '', sending: false });
    const refused = ticketsReducer(sent, { type: 'failed', error: 'No such deliverable' });
    expect(refused).toMatchObject({ draft: 'ENG-7', sending: false, error: 'No such deliverable' });
    expect(ticketsReducer(refused, typed('ENG-8')).error).toBeNull();
  });

  it('is taken off by its key', () => {
    expect(removeCall('p1', 'd1', 'ENG-7')).toEqual({
      url: '/api/projects/p1/deliverables/d1/tickets/ENG-7',
      method: 'DELETE',
    });
  });

  it('says to connect Jira only when there are tickets it could not read', () => {
    expect(unreadNotice(initTickets())).toBeNull();
    expect(unreadNotice(after({ type: 'loaded', view: view([], false) }))).toBeNull();
    expect(unreadNotice(after({ type: 'loaded', view: view(['ENG-7']) }))).toBeNull();
    expect(unreadNotice(after({ type: 'loaded', view: view(['ENG-7'], false) }))).toBe(
      'Connect Jira to see what these tickets say and where they stand.'
    );
  });
});
