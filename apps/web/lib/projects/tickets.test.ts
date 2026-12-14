import { readTicket, stageOf, ticketKeyOf, ticketRefusal } from './tickets';

describe('who ties a ticket to a deliverable', () => {
  const bobs = { ownerSubject: 'bob' };

  test('whoever changes the plan ties one to any deliverable', () => {
    expect(ticketRefusal('manager', 'ann', bobs)).toBeNull();
    expect(ticketRefusal('product_owner', 'ann', bobs)).toBeNull();
  });

  test('a contributor ties one to their own deliverable only', () => {
    expect(ticketRefusal('contributor', 'bob', bobs)).toBeNull();
    expect(ticketRefusal('contributor', 'cat', bobs)).toBe(
      'This deliverable belongs to someone else.'
    );
    expect(ticketRefusal('contributor', 'cat', { ownerSubject: null })).not.toBeNull();
  });

  test('a stakeholder ties none, even to work that names them', () => {
    expect(ticketRefusal('stakeholder', 'bob', bobs)).toBe(
      'Stakeholders follow the plan but do not change it.'
    );
  });
});

describe('what was typed is read as a ticket', () => {
  test('a key, in any case and with space around it', () => {
    expect(ticketKeyOf('ENG-789')).toBe('ENG-789');
    expect(ticketKeyOf('  eng-789 ')).toBe('ENG-789');
    expect(ticketKeyOf('OPS_2-14')).toBe('OPS_2-14');
  });

  test('a link to it in Jira or on a customer portal', () => {
    expect(ticketKeyOf('https://acme.atlassian.net/browse/ENG-789')).toBe('ENG-789');
    expect(ticketKeyOf('https://acme.atlassian.net/browse/ENG-789?focusedCommentId=4')).toBe(
      'ENG-789'
    );
    expect(ticketKeyOf('https://acme.atlassian.net/servicedesk/customer/portal/3/HELP-12')).toBe(
      'HELP-12'
    );
  });

  test('anything else names no ticket', () => {
    expect(ticketKeyOf('')).toBeNull();
    expect(ticketKeyOf('789')).toBeNull();
    expect(ticketKeyOf('the login bug')).toBeNull();
    expect(ticketKeyOf('ENG-789-extra')).toBeNull();
  });

  test('a request body without one is refused in words', () => {
    expect(readTicket({ ticket: 'help-12' })).toEqual({ ok: true, value: 'HELP-12' });
    expect(readTicket({ ticket: 'soon' })).toEqual({
      ok: false,
      error: 'Give a ticket key like ENG-789, or paste its link.',
    });
    expect(readTicket(null).ok).toBe(false);
  });
});

test('a ticket’s stage follows Jira’s status category', () => {
  expect(stageOf('new')).toBe('todo');
  expect(stageOf('indeterminate')).toBe('doing');
  expect(stageOf('done')).toBe('done');
  expect(stageOf(undefined)).toBe('todo');
});
