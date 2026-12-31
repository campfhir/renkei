/**
 * The Library's search: what is sent, how the answer is listed, what a row
 * says of a document, what the dialog shows of the one opened, and what
 * the person's connected tools add under the list.
 */

import {
  canSearch,
  emptyText,
  highlightTerms,
  indexAsked,
  initialSearch,
  markedParts,
  openDocument,
  requestOf,
  resultRows,
  searchReducer,
  kindTabs,
  moreTab,
  liveAnswersOf,
  liveRequestOf,
  liveSections,
  summaryOf,
  unindexedAnswer,
  weakHidden,
  type KnowledgeSearchHit,
  type KnowledgeSearchResult,
  type SearchAction,
  type SearchState,
} from './search.model';
import type { LiveHit, LiveSourceAnswer } from '@/lib/library/live-search';

const NOW = Date.UTC(2026, 10, 20, 12);

function hit(overrides: Partial<KnowledgeSearchHit> = {}): KnowledgeSearchHit {
  return {
    provider: 'jira',
    refId: 'SUP-2291#0001',
    content:
      '# VPN drops after password reset\n\nSince Monday three clinicians lose the VPN tunnel a few minutes after changing their password.',
    metadata: {
      title: 'VPN drops after password reset',
      project: 'Support',
      ticket: 'SUP-2291',
      status: 'Resolved',
      url: 'https://example.atlassian.net/browse/SUP-2291',
    },
    distance: 0.2,
    score: 0.9,
    matched: 'both',
    words: 'all',
    keywords: [],
    relevance: 'strong',
    sourceAt: '2026-11-12T09:00:00.000Z',
    ...overrides,
  };
}

const PAGE = hit({
  provider: 'confluence',
  refId: 'page-7',
  content: 'If the tunnel fails right after a password change, re-enroll the device.',
  metadata: { title: 'Remote access runbook', space: 'Engineering Handbook' },
  matched: 'semantic',
  words: 'none',
  relevance: 'good',
  score: 0.7,
});

const NOTE = hit({
  provider: 'note',
  refId: 'ann/n1',
  content: 'Re-enrolled the device, VPN came back straight away.',
  metadata: { title: 'Fix for Dr. Patel’s laptop' },
  matched: 'semantic',
  words: 'none',
  relevance: 'possible',
  score: 0.5,
  sourceAt: null,
});

function answer(overrides: Partial<KnowledgeSearchResult> = {}): KnowledgeSearchResult {
  return { hits: [hit(), PAGE, NOTE], elided: 0, error: null, ...overrides };
}

const fold = (actions: SearchAction[], from: SearchState = initialSearch) =>
  actions.reduce(searchReducer, from);

const answered = (result = answer(), query = 'vpn password') =>
  fold([
    { type: 'queryChanged', query },
    { type: 'sent', query, live: false },
    { type: 'answered', query, result },
  ]);

describe('what is sent', () => {
  it('Search needs words, and waits while a search is out', () => {
    expect(canSearch(initialSearch)).toBe(false);
    expect(canSearch(fold([{ type: 'queryChanged', query: '  ' }]))).toBe(false);
    const typed = fold([{ type: 'queryChanged', query: 'vpn' }]);
    expect(canSearch(typed)).toBe(true);
    expect(canSearch(fold([{ type: 'sent', query: 'vpn', live: false }], typed))).toBe(false);
  });

  it('sends the words, how many to show and every source, with no date bound', () => {
    expect(requestOf(initialSearch, 'vpn', NOW)).toEqual({
      query: 'vpn',
      k: 10,
      filters: { sources: [] },
    });
  });

  it('sends the sources of the kind chosen and the date preset as a time counted back from now', () => {
    const state = fold([
      { type: 'kindChosen', kind: 'pages' },
      { type: 'kindChosen', kind: 'files' },
      { type: 'dateChanged', date: '30' },
      { type: 'kChanged', k: 20 },
    ]);
    expect(requestOf(state, 'vpn', NOW)).toEqual({
      query: 'vpn',
      k: 20,
      filters: {
        sources: ['sharepoint', 'onedrive', 'files', 'shares'],
        after: '2026-10-21T12:00:00.000Z',
      },
    });
  });

  it('asking for the weaker matches asks of the words that were answered; other words drop the ask', () => {
    const asked = fold(
      [{ type: 'queryChanged', query: 'something else' }, { type: 'weakAsked' }],
      answered(answer({ weak: 4 }))
    );
    expect(asked.query).toBe('vpn password');
    expect(requestOf(asked, asked.query, NOW).filters.weak).toBe(true);
    expect(fold([{ type: 'queryChanged', query: 'printers' }], asked).weak).toBe(false);
  });
});

describe('the list', () => {
  it('is one row a document, in the order answered, and says how many', () => {
    const state = answered();
    expect(resultRows(state).map((row) => row.title)).toEqual([
      'VPN drops after password reset',
      'Remote access runbook',
      'Fix for Dr. Patel’s laptop',
    ]);
    expect(summaryOf(state)).toBe('3 results, best match first');
    expect(summaryOf(answered(answer({ hits: [PAGE] })))).toBe('1 result, best match first');
  });

  it('several passages of one document are one row, shown by its best', () => {
    const second = hit({ refId: 'SUP-2291#0002', content: 'Resolution: re-enroll.', score: 0.95 });
    const rows = resultRows(answered(answer({ hits: [hit(), second, PAGE] })));
    expect(rows).toHaveLength(2);
    expect(rows[0].match).toBe('Strong match · every word appears · 2 passages');
    expect(rows[0].excerpt.map((part) => part.text).join('')).toBe('Resolution: re-enroll.');
  });

  it('a row says its source, where the document sits, and when it is from', () => {
    const [issue, page, note] = resultRows(answered());
    expect(issue).toMatchObject({
      source: 'Jira',
      tone: 'purple',
      where: 'Support · SUP-2291 · Resolved',
      date: '2026-11-12T09:00:00.000Z',
    });
    expect(page).toMatchObject({ source: 'Confluence', where: 'Engineering Handbook' });
    expect(note).toMatchObject({ source: 'Note', where: 'My notes', date: null });
  });

  it('a row says how good the match is, and that the words appear only when they do', () => {
    const [issue, page, note] = resultRows(answered());
    expect(issue.match).toBe('Strong match · every word appears');
    expect(page.match).toBe('Good match');
    expect(note.match).toBe('Possible match');
  });

  it('the excerpt leaves out the document’s own title and marks the words searched for', () => {
    const [issue] = resultRows(answered());
    expect(issue.excerpt[0]).toEqual({
      text: 'Since Monday three clinicians lose the ',
      hit: false,
    });
    expect(issue.excerpt.filter((part) => part.hit).map((part) => part.text)).toEqual([
      'VPN',
      'password',
    ]);
  });

  it('a long document’s excerpt starts a little before the first word found', () => {
    const long = hit({
      content: `${'Background that has nothing to do with it. '.repeat(10)}Then the VPN dropped. ${'More. '.repeat(60)}`,
      metadata: { title: 'Long one' },
    });
    const text = resultRows(answered(answer({ hits: [long] })))[0]
      .excerpt.map((part) => part.text)
      .join('');
    expect(text.startsWith('…')).toBe(true);
    expect(text.endsWith('…')).toBe(true);
    expect(text).toContain('Then the VPN dropped.');
  });

  it('with no words searched the newest items are listed, and said to be', () => {
    const browsing = fold([
      { type: 'sent', query: 'vpn', live: false },
      { type: 'answered', query: '', result: answer({ browsing: true }) },
    ]);
    expect(summaryOf(browsing)).toBe('The 3 most recent items, newest first');
    expect(resultRows(browsing)[0].excerpt.every((part) => !part.hit)).toBe(true);
  });
});

describe('marking the words searched for', () => {
  it('marks words of three letters and more, each once, whatever their case', () => {
    expect(highlightTerms('VPN is on, vpn again')).toEqual(['vpn', 'again']);
    expect(markedParts('The Vpn and the VPN.', ['vpn'])).toEqual([
      { text: 'The ', hit: false },
      { text: 'Vpn', hit: true },
      { text: ' and the ', hit: false },
      { text: 'VPN', hit: true },
      { text: '.', hit: false },
    ]);
  });

  it('marks a word where it starts, never inside another, and no filler words', () => {
    expect(highlightTerms('Tony Liang PTO and holiday')).toEqual([
      'tony',
      'liang',
      'pto',
      'holiday',
    ]);
    expect(markedParts('Wanda and random holidays', ['and', 'holiday'])).toEqual([
      { text: 'Wanda ', hit: false },
      { text: 'and', hit: true },
      { text: ' random ', hit: false },
      { text: 'holiday', hit: true },
      { text: 's', hit: false },
    ]);
  });

  it('what was typed is never read as a pattern', () => {
    expect(markedParts('a.b and axb', ['a.b'])).toEqual([
      { text: 'a.b', hit: true },
      { text: ' and axb', hit: false },
    ]);
  });

  it('marks nothing when nothing was searched', () => {
    expect(markedParts('Plain text', [])).toEqual([{ text: 'Plain text', hit: false }]);
  });
});

describe('nothing to list', () => {
  const none = (extra: Partial<KnowledgeSearchResult> = {}) => answer({ hits: [], ...extra });

  it('a search that found nothing says so, and blames the filters when there are some', () => {
    expect(emptyText(answered(none()))).toBe('No accessible results.');
    const narrowed = fold(
      [{ type: 'answered', query: 'vpn', result: none() }],
      fold([{ type: 'kindChosen', kind: 'tickets' }])
    );
    expect(emptyText(narrowed)).toBe('No accessible results for those filters.');
  });

  it('someone with nothing indexed is pointed at Sources', () => {
    const state = fold([{ type: 'answered', query: '', result: none({ browsing: true }) }]);
    expect(emptyText(state)).toBe('Nothing indexed for you yet. Add a source under Sources.');
  });

  it('says nothing of emptiness before an answer, over a list, or beside an error', () => {
    expect(emptyText(initialSearch)).toBeNull();
    expect(emptyText(answered())).toBeNull();
    expect(
      emptyText(answered(none({ error: 'The knowledge store could not be searched.' })))
    ).toBeNull();
    expect(summaryOf(answered(none()))).toBeNull();
  });
});

describe('weaker matches', () => {
  it('are counted when left out, until they are asked for', () => {
    expect(weakHidden(answered(answer({ weak: 4 })))).toBe('4 weaker matches hidden.');
    expect(weakHidden(answered(answer({ weak: 1 })))).toBe('1 weaker match hidden.');
    expect(weakHidden(answered())).toBeNull();
    expect(weakHidden(fold([{ type: 'weakAsked' }], answered(answer({ weak: 4 }))))).toBeNull();
  });
});

describe('the kind tabs', () => {
  const counts = (state: SearchState) =>
    Object.fromEntries(kindTabs(state).map((tab) => [tab.label, tab.count]));

  it('open on All, with nothing counted before an answer', () => {
    const tabs = kindTabs(initialSearch);
    expect(tabs.map((tab) => tab.label)).toEqual([
      'All',
      'Files',
      'Mail',
      'Meetings',
      'Messages',
      'Tickets',
      'Pages',
      'Notes',
    ]);
    expect(tabs.filter((tab) => tab.chosen).map((tab) => tab.label)).toEqual(['All']);
    expect(tabs.every((tab) => tab.count === null)).toBe(true);
  });

  it('under All each kind counts its own results, and All counts nothing', () => {
    expect(counts(answered())).toEqual({
      All: null,
      Files: 0,
      Mail: 0,
      Meetings: 0,
      Messages: 0,
      Tickets: 1,
      Pages: 1,
      Notes: 1,
    });
  });

  it('one kind is chosen at a time: another takes its place, and All lets go', () => {
    const tickets = fold([{ type: 'kindChosen', kind: 'tickets' }]);
    expect(tickets.kinds).toEqual(['tickets']);
    expect(fold([{ type: 'kindChosen', kind: 'tickets' }], tickets).kinds).toEqual(['tickets']);
    expect(fold([{ type: 'kindChosen', kind: 'pages' }], tickets).kinds).toEqual(['pages']);
    expect(fold([{ type: 'kindChosen', kind: null }], tickets).kinds).toEqual([]);
  });

  it('a chosen kind counts its own results; the others, not searched, say nothing', () => {
    const narrowed = fold(
      [{ type: 'answered', query: 'vpn', result: answer({ hits: [hit()] }) }],
      fold([{ type: 'kindChosen', kind: 'tickets' }])
    );
    expect(kindTabs(narrowed).find((tab) => tab.chosen)?.id).toBe('tickets');
    expect(counts(narrowed)).toMatchObject({ Tickets: 1, Pages: null });
  });

  it('More says the chosen kind when it is under it, on a phone for the kinds that only fit a wide row', () => {
    expect(moreTab(kindTabs(initialSearch))).toEqual({
      label: 'More',
      chosen: false,
      phoneLabel: 'More',
      phoneChosen: false,
    });
    expect(moreTab(kindTabs(fold([{ type: 'kindChosen', kind: 'notes' }])))).toEqual({
      label: 'Notes',
      chosen: true,
      phoneLabel: 'Notes',
      phoneChosen: true,
    });
    expect(moreTab(kindTabs(fold([{ type: 'kindChosen', kind: 'messages' }])))).toEqual({
      label: 'More',
      chosen: false,
      phoneLabel: 'Messages',
      phoneChosen: true,
    });
  });
});

describe('what the person’s tools add', () => {
  const live = (overrides: Partial<LiveHit> = {}): LiveHit => ({
    provider: 'jira',
    refId: 'OPS-7',
    title: 'OPS-7 VPN drops on wake',
    snippet: 'In Progress',
    url: 'https://acme.atlassian.net/browse/OPS-7',
    where: 'Operations',
    updatedAt: '2026-11-18T09:00:00Z',
    ...overrides,
  });
  const searched = (answers: LiveSourceAnswer[], result = answer()) =>
    fold([
      { type: 'queryChanged', query: 'vpn' },
      { type: 'sent', query: 'vpn', live: true },
      { type: 'answered', query: 'vpn', result },
      { type: 'liveAnswered', query: 'vpn', answers },
    ]);

  it('words ask every tool, or the tools of the kinds chosen; browsing and bare filters ask none', () => {
    expect(liveRequestOf(initialSearch, 'vpn')).toEqual([
      'microsoft',
      'mail',
      'events',
      'teams',
      'jira',
      'confluence',
    ]);
    const tickets = fold([{ type: 'kindChosen', kind: 'tickets' }]);
    expect(liveRequestOf(tickets, 'vpn')).toEqual(['jira']);
    expect(liveRequestOf(fold([{ type: 'kindChosen', kind: 'notes' }]), 'vpn')).toEqual([]);
    expect(liveRequestOf(initialSearch, '  ')).toEqual([]);
    expect(liveRequestOf(initialSearch, 'reporter:Evan && space:Eng')).toEqual([]);
    expect(liveRequestOf(initialSearch, 'printers ticket:ENG-787')).toHaveLength(6);
  });

  it('the tools are being asked from the send until they answer, and the index is not kept waiting', () => {
    const sent = fold([{ type: 'sent', query: 'vpn', live: true }]);
    expect(sent.liveBusy).toBe(true);
    const indexed = fold([{ type: 'answered', query: 'vpn', result: answer() }], sent);
    expect(indexed.busy).toBe(false);
    expect(indexed.liveBusy).toBe(true);
    expect(resultRows(indexed).length).toBeGreaterThan(0);
  });

  it('lists what a tool found as a line that leads there, its words marked', () => {
    const [section] = liveSections(searched([{ id: 'jira', status: 'ok', hits: [live()] }]));
    expect(section).toMatchObject({ id: 'jira', name: 'Jira', problem: null });
    expect(section.rows).toEqual([
      {
        key: 'jira:OPS-7',
        source: 'Jira',
        tone: 'purple',
        where: 'Operations',
        date: '2026-11-18T09:00:00Z',
        title: 'OPS-7 VPN drops on wake',
        snippet: [{ text: 'In Progress', hit: false }],
        href: 'https://acme.atlassian.net/browse/OPS-7',
      },
    ]);
  });

  it('leaves out what the index already answered with, every passage of it', () => {
    const state = searched([
      { id: 'jira', status: 'ok', hits: [live({ refId: 'SUP-2291' }), live()] },
      { id: 'confluence', status: 'ok', hits: [] },
    ]);
    const sections = liveSections(state);
    expect(sections.map((section) => section.id)).toEqual(['jira']);
    expect(sections[0].rows.map((row) => row.key)).toEqual(['jira:OPS-7']);
  });

  it('a tool that did not answer is said so, with no rows', () => {
    const sections = liveSections(
      searched([
        { id: 'jira', status: 'timeout', hits: [] },
        { id: 'microsoft', status: 'failed', hits: [] },
      ])
    );
    expect(sections.map((section) => section.problem)).toEqual([
      'Jira did not answer in time.',
      'Microsoft 365 could not be searched.',
    ]);
  });

  it('a file from the person’s own drive is OneDrive’s', () => {
    const [section] = liveSections(
      searched([
        {
          id: 'microsoft',
          status: 'ok',
          hits: [live({ provider: 'sharepoint', refId: 'd/i', onedrive: true })],
        },
      ])
    );
    expect(section.rows[0].source).toBe('OneDrive');
  });

  it('mail and the calendar are Outlook’s, found live; an event counts as a meeting', () => {
    const state = searched([
      {
        id: 'mail',
        status: 'ok',
        hits: [live({ provider: 'mail', refId: 'm1', title: 'VPN outage', where: 'Evan Jeing' })],
      },
      { id: 'events', status: 'timeout', hits: [] },
    ]);
    const [mail, events] = liveSections(state);
    expect(mail.rows[0]).toMatchObject({ source: 'Mail', where: 'Evan Jeing' });
    expect(events.problem).toBe('Outlook calendar did not answer in time.');
    const chips = Object.fromEntries(kindTabs(state).map((tab) => [tab.label, tab.count]));
    expect(chips).toMatchObject({ Mail: 1, Meetings: 0 });
  });

  it('a Teams message is a message, beside WebEx’s; a calendar event is a meeting, beside Zoom’s', () => {
    const state = searched([
      {
        id: 'teams',
        status: 'ok',
        hits: [live({ provider: 'teams', refId: 't1', title: 'vpn is back', where: 'Evan Jeing' })],
      },
      {
        id: 'events',
        status: 'ok',
        hits: [live({ provider: 'event', refId: 'e1', title: 'VPN review' })],
      },
    ]);
    const [teams, events] = liveSections(state);
    expect(teams.rows[0]).toMatchObject({ source: 'Teams', where: 'Evan Jeing' });
    expect(events.rows[0]).toMatchObject({ source: 'Calendar' });
    const chips = Object.fromEntries(kindTabs(state).map((tab) => [tab.label, tab.count]));
    expect(chips).toMatchObject({ Messages: 1, Meetings: 1 });
    const indexed = answered(
      answer({
        hits: [
          hit({ provider: 'webex', refId: 'w1', metadata: { room: 'Ops' } }),
          hit({ provider: 'zoom', refId: 'z1', metadata: { kind: 'summary' } }),
        ],
      })
    );
    const counts = Object.fromEntries(kindTabs(indexed).map((tab) => [tab.label, tab.count]));
    expect(counts).toMatchObject({ Messages: 1, Meetings: 1 });
  });

  it('with only mail pressed the index is not asked, and browsing says to search', () => {
    const mailOnly = fold([{ type: 'kindChosen', kind: 'mail' }]);
    expect(indexAsked(mailOnly)).toBe(false);
    expect(indexAsked(fold([{ type: 'kindChosen', kind: 'tickets' }], mailOnly))).toBe(true);
    const browsing = fold([{ type: 'answered', query: '', result: unindexedAnswer('') }], mailOnly);
    expect(emptyText(browsing)).toBe('Search to find mail.');
    expect(unindexedAnswer('vpn')).toEqual({ hits: [], elided: 0, error: null, browsing: false });
  });

  it('an answer to words the person has moved on from is dropped, and a new send clears the old', () => {
    const state = searched([{ id: 'jira', status: 'ok', hits: [live()] }]);
    const resent = fold([{ type: 'sent', query: 'printer', live: true }], state);
    expect(resent.live).toBeNull();
    const late = fold(
      [{ type: 'liveAnswered', query: 'vpn', answers: [{ id: 'jira', status: 'ok', hits: [] }] }],
      resent
    );
    expect(late.live).toBeNull();
    expect(late.liveBusy).toBe(true);
  });

  it('an index with nothing says so only once the tools have nothing either', () => {
    const none = answer({ hits: [] });
    const waiting = fold([
      { type: 'sent', query: 'vpn', live: true },
      { type: 'answered', query: 'vpn', result: none },
    ]);
    expect(emptyText(waiting)).toBeNull();
    expect(emptyText(searched([{ id: 'jira', status: 'ok', hits: [live()] }], none))).toBeNull();
    expect(emptyText(searched([{ id: 'jira', status: 'ok', hits: [] }], none))).toBe(
      'No accessible results.'
    );
  });

  it('reads the route’s answer, and takes anything else for no answer', () => {
    const sources = [{ id: 'jira', status: 'ok', hits: [] }];
    expect(liveAnswersOf({ sources })).toEqual(sources);
    expect(liveAnswersOf({ sources: [{ id: 'slack', status: 'ok', hits: [] }, null] })).toEqual([]);
    expect(liveAnswersOf(null)).toEqual([]);
  });
});

describe('the document opened', () => {
  it('a press on a row opens its document; closing leaves the list as it was', () => {
    const state = answered();
    const key = resultRows(state)[0].key;
    const opened = fold([{ type: 'opened', key }], state);
    expect(resultRows(opened).map((row) => row.open)).toEqual([true, false, false]);
    expect(openDocument(opened)?.title).toBe('VPN drops after password reset');
    const closed = fold([{ type: 'closed' }], opened);
    expect(openDocument(closed)).toBeNull();
    expect(resultRows(closed)).toHaveLength(3);
  });

  it('shows where it is from, a way to it in its tool, its fields and that access was checked', () => {
    const state = answered();
    const document = openDocument(fold([{ type: 'opened', key: resultRows(state)[0].key }], state));
    expect(document).toMatchObject({
      source: 'Jira',
      where: 'Support · SUP-2291 · Resolved',
      link: { label: 'Open in Jira', href: 'https://example.atlassian.net/browse/SUP-2291' },
      foot: 'Checked against Jira for your access just now.',
    });
    const labels = document?.fields.map((row) => row.label) ?? [];
    expect(labels).toEqual(expect.arrayContaining(['Project', 'Ticket', 'Status']));
    expect(labels).not.toContain('Source');
    // What traces the result comes after what the document says of itself.
    expect(labels.slice(-2)).toEqual(['Reference', 'Match distance']);
  });

  it('shows every matching passage in the document’s own order, and copies them as one text', () => {
    const later = hit({ refId: 'SUP-2291#0003', content: 'Comment: confirmed.', score: 0.99 });
    const state = answered(answer({ hits: [later, hit()] }));
    const document = openDocument(fold([{ type: 'opened', key: resultRows(state)[0].key }], state));
    expect(document?.sections.map((section) => section.key)).toEqual([
      'SUP-2291#0001',
      'SUP-2291#0003',
    ]);
    expect(document?.text.endsWith('Comment: confirmed.')).toBe(true);
  });

  it('a note is the person’s own, with no tool to open it in', () => {
    const state = answered();
    const note = openDocument(fold([{ type: 'opened', key: resultRows(state)[2].key }], state));
    expect(note).toMatchObject({ link: null, foot: 'Your own note.' });
  });

  it('Ask about this starts a question naming the document, for the person to finish', () => {
    const state = answered();
    const document = openDocument(fold([{ type: 'opened', key: resultRows(state)[0].key }], state));
    expect(document?.question).toBe(
      'About “VPN drops after password reset” (Jira, Support · SUP-2291 · Resolved): '
    );
  });

  it('a chat that could not be opened says why and leaves the document open', () => {
    const state = answered();
    const key = resultRows(state)[0].key;
    const failed = fold(
      [
        { type: 'opened', key },
        { type: 'askFailed', error: 'Could not reach the server' },
      ],
      state
    );
    expect(failed.askError).toBe('Could not reach the server');
    expect(openDocument(failed)).not.toBeNull();
    expect(fold([{ type: 'closed' }], failed).askError).toBeNull();
  });

  it('a file from a OneDrive says so, and where it sits is its folder; a library’s file names the library', () => {
    const file = (metadata: Record<string, unknown>) =>
      hit({
        provider: 'sharepoint',
        refId: `drive-1/${String(metadata.name)}`,
        metadata: { title: String(metadata.name), ...metadata },
      });
    const mine = file({
      name: 'Rota.xlsx',
      kind: 'onedrive',
      path: '/Documents/Plans/Rota.xlsx',
      scopeLabel: 'OneDrive',
      site: 'OneDrive',
      library: 'OneDrive',
    });
    const shared = file({ name: 'Policy.docx', site: 'Engineering', library: 'Plans' });
    const state = answered(answer({ hits: [mine, shared] }));
    const [first, second] = resultRows(state);
    expect(first).toMatchObject({ source: 'OneDrive', where: 'Documents / Plans' });
    expect(second).toMatchObject({ source: 'SharePoint', where: 'Engineering / Plans' });
    const opened = openDocument(fold([{ type: 'opened', key: first.key }], state));
    expect(opened?.source).toBe('OneDrive');
    expect(opened?.foot).toBe('Checked against OneDrive for your access just now.');
    expect(kindTabs(state).find((tab) => tab.id === 'files')?.count).toBe(2);
  });

  it('a file of the person’s own is a File, opened in the app and not checked against any tool', () => {
    const file = hit({
      provider: 'artifact',
      refId: '7b0c1d6e-0000-4000-8000-000000000001',
      metadata: {
        kind: 'file',
        title: 'Plan.docx',
        url: '/chat/artifacts?artifact=7b0c1d6e-0000-4000-8000-000000000001',
      },
    });
    const state = answered(answer({ hits: [file] }));
    const [row] = resultRows(state);
    expect(row).toMatchObject({ source: 'File', title: 'Plan.docx' });
    const opened = openDocument(fold([{ type: 'opened', key: row.key }], state));
    expect(opened?.link).toEqual({
      label: 'Open file',
      href: '/chat/artifacts?artifact=7b0c1d6e-0000-4000-8000-000000000001',
    });
    expect(opened?.foot).toBe('Found by its name and summary.');
  });

  it('a file on a network share says its share and folder, and opens from the share', () => {
    const share = '7b0c1d6e-0000-4000-8000-000000000002';
    const file = hit({
      provider: 'fileshare',
      refId: `${share}:/plans/q1.docx`,
      metadata: {
        kind: 'file',
        title: 'q1.docx',
        shareName: 'Team',
        folder: '/plans',
        url: `/api/fileshares/${share}/file?path=%2Fplans%2Fq1.docx`,
      },
    });
    const state = answered(answer({ hits: [file] }));
    const [row] = resultRows(state);
    expect(row).toMatchObject({
      source: 'Network share',
      title: 'q1.docx',
      where: 'Team · /plans',
    });
    expect(kindTabs(state).find((tab) => tab.id === 'files')?.count).toBe(1);
    const opened = openDocument(fold([{ type: 'opened', key: row.key }], state));
    expect(opened?.link).toEqual({
      label: 'Open file',
      href: `/api/fileshares/${share}/file?path=%2Fplans%2Fq1.docx`,
    });
    expect(opened?.foot).toBe('Found by its name and folder.');
  });

  it('a new answer closes a document open over the old one', () => {
    const state = answered();
    const opened = fold([{ type: 'opened', key: resultRows(state)[0].key }], state);
    const next = fold(
      [{ type: 'answered', query: 'vpn', result: answer({ hits: [PAGE] }) }],
      opened
    );
    expect(openDocument(next)).toBeNull();
  });
});
