/**
 * Live results: what each tool's answer becomes, and what the page is told
 * when a tool is slow, broken or not connected.
 */

import {
  confluenceSearchHits,
  driveSearchHits,
  eventSearchHits,
  graphSearchHits,
  jiraSearchHits,
  liveSourcesFor,
  mailSearchHits,
  teamsSearchHits,
  renderLiveAnswers,
  plainSnippet,
  searchLive,
  type LiveGrant,
} from './live-search';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Send = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;

function grant(send: Send, scopes: string[] = []): LiveGrant {
  return {
    auth: Object.assign(send, { grantKey: 'grant:ann' }),
    cloudId: 'cloud-1',
    siteUrl: 'https://acme.atlassian.net',
    scopes,
  };
}

const JIRA_ANSWER = {
  issues: [
    {
      key: 'OPS-7',
      fields: {
        summary: 'VPN drops on wake',
        status: { name: 'In Progress' },
        project: { name: 'Operations' },
        updated: '2026-12-20T10:00:00.000+0000',
      },
    },
    { fields: { summary: 'no key' } },
  ],
};

describe('what a tool’s answer becomes', () => {
  it('a snippet loses its highlight tags and entities', () => {
    expect(plainSnippet('the <c0>VPN</c0> drops<ddd/> on &amp; off')).toBe(
      'the VPN drops… on & off'
    );
    expect(plainSnippet('@@@hl@@@VPN@@@endhl@@@ setup&nbsp;guide')).toBe('VPN setup guide');
    // An entity is decoded once, after the tags are off: text that spells a tag stays text.
    expect(plainSnippet('&amp;lt;b&amp;gt; and &lt;script&gt;')).toBe('&lt;b&gt; and <script>');
    expect(plainSnippet('<scr<b>ipt>x')).toBe('ipt>x');
  });

  it('Graph: files under the index’s own ref, folders left out, a person’s own drive told apart', () => {
    const hits = graphSearchHits({
      value: [
        {
          hitsContainers: [
            {
              hits: [
                {
                  summary: 'the <c0>rota</c0> for March',
                  resource: {
                    id: 'item-1',
                    name: 'Rota.xlsx',
                    webUrl: 'https://acme-my.sharepoint.com/personal/ann/Documents/Rota.xlsx',
                    lastModifiedDateTime: '2026-12-01T00:00:00Z',
                    parentReference: { driveId: 'drive-1' },
                  },
                },
                {
                  summary: '',
                  resource: {
                    id: 'item-2',
                    name: 'Policy.docx',
                    webUrl: 'https://acme.sharepoint.com/sites/eng/Policy.docx',
                    parentReference: { driveId: 'drive-2', siteId: 'site-1' },
                  },
                },
                {
                  resource: {
                    id: 'item-3',
                    name: 'Plans',
                    folder: { childCount: 2 },
                    parentReference: { driveId: 'drive-2' },
                  },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(hits).toEqual([
      expect.objectContaining({
        provider: 'sharepoint',
        refId: 'drive-1/item-1',
        title: 'Rota.xlsx',
        snippet: 'the rota for March',
        onedrive: true,
      }),
      expect.objectContaining({ refId: 'drive-2/item-2', title: 'Policy.docx', updatedAt: null }),
    ]);
    expect(hits[1].onedrive).toBeUndefined();
  });

  it('a search of the person’s own drive is all OneDrive', () => {
    const [hit] = driveSearchHits({
      value: [
        {
          id: 'i',
          name: 'Notes.txt',
          webUrl: 'https://x.example/Notes.txt',
          parentReference: { driveId: 'd' },
        },
      ],
    });
    expect(hit).toMatchObject({ refId: 'd/i', onedrive: true });
  });

  it('a Teams message is named by what it says, with who said it and when', () => {
    const body = {
      value: [
        {
          hitsContainers: [
            {
              hits: [
                {
                  hitId: 'msg-1',
                  summary: 'the <c0>VPN</c0> is back',
                  resource: {
                    createdDateTime: '2026-12-20T10:00:00Z',
                    webLink: 'https://teams.microsoft.com/l/message/1',
                    from: { emailAddress: { name: 'Evan Jeing', address: 'evan@example.com' } },
                  },
                },
                {
                  hitId: 'msg-2',
                  summary: 'moved to Tuesday',
                  resource: { subject: 'VPN cutover', from: { user: { displayName: 'Ann Li' } } },
                },
              ],
            },
          ],
        },
      ],
    };
    expect(teamsSearchHits(body)).toEqual([
      {
        provider: 'teams',
        refId: 'msg-1',
        title: 'the VPN is back',
        snippet: '',
        url: 'https://teams.microsoft.com/l/message/1',
        where: 'Evan Jeing',
        updatedAt: '2026-12-20T10:00:00Z',
      },
      {
        provider: 'teams',
        refId: 'msg-2',
        title: 'VPN cutover',
        snippet: 'moved to Tuesday',
        url: null,
        where: 'Ann Li',
        updatedAt: null,
      },
    ]);
    expect(teamsSearchHits({})).toEqual([]);
  });

  it('Outlook: a message by its subject and sender, an event by its title, place and start', () => {
    const answer = (resource: Record<string, unknown>, summary = '') => ({
      value: [{ hitsContainers: [{ hits: [{ hitId: 'id-1', summary, resource }] }] }],
    });
    expect(
      mailSearchHits(
        answer(
          {
            subject: 'VPN outage',
            bodyPreview: 'ignored when there is a summary',
            webLink: 'https://outlook.office.com/mail/id-1',
            receivedDateTime: '2026-12-20T10:00:00Z',
            from: { emailAddress: { name: 'Evan Jeing', address: 'evan@example.com' } },
          },
          'the <c0>VPN</c0> is down'
        )
      )
    ).toEqual([
      {
        provider: 'mail',
        refId: 'id-1',
        title: 'VPN outage',
        snippet: 'the VPN is down',
        url: 'https://outlook.office.com/mail/id-1',
        where: 'Evan Jeing',
        updatedAt: '2026-12-20T10:00:00Z',
      },
    ]);
    expect(
      eventSearchHits(
        answer({
          subject: 'VPN review',
          start: { dateTime: '2026-12-22T15:00:00.0000000', timeZone: 'UTC' },
          location: { displayName: 'Room 4' },
        })
      )
    ).toEqual([
      expect.objectContaining({
        provider: 'event',
        title: 'VPN review',
        where: 'Room 4',
        updatedAt: '2026-12-22T15:00:00.0000000Z',
      }),
    ]);
  });

  it('Jira: an issue by its key, with its link, project and status', () => {
    expect(jiraSearchHits(JIRA_ANSWER, 'https://acme.atlassian.net/')).toEqual([
      {
        provider: 'jira',
        refId: 'OPS-7',
        title: 'OPS-7 VPN drops on wake',
        snippet: 'In Progress',
        url: 'https://acme.atlassian.net/browse/OPS-7',
        where: 'Operations',
        updatedAt: '2026-12-20T10:00:00.000+0000',
      },
    ]);
  });

  it('Confluence: a page by its id, under the site’s own base', () => {
    expect(
      confluenceSearchHits(
        {
          results: [
            {
              content: { id: '991', title: 'VPN setup' },
              title: '@@@hl@@@VPN@@@endhl@@@ setup',
              excerpt: 'Install the <b>client</b>',
              url: '/spaces/IT/pages/991/VPN+setup',
              resultGlobalContainer: { title: 'IT' },
              lastModified: '2026-11-02T00:00:00.000Z',
            },
            { title: 'no content' },
          ],
          _links: { base: 'https://acme.atlassian.net/wiki' },
        },
        'https://acme.atlassian.net'
      )
    ).toEqual([
      {
        provider: 'confluence',
        refId: '991',
        title: 'VPN setup',
        snippet: 'Install the client',
        url: 'https://acme.atlassian.net/wiki/spaces/IT/pages/991/VPN+setup',
        where: 'IT',
        updatedAt: '2026-11-02T00:00:00.000Z',
      },
    ]);
  });
});

describe('searchLive', () => {
  const asked: { url: string; body: string }[] = [];
  const answering =
    (body: unknown): Send =>
    async (url, init) => {
      asked.push({ url: String(url), body: typeof init?.body === 'string' ? init.body : '' });
      return json(body);
    };
  beforeEach(() => {
    asked.length = 0;
  });

  it('asks each connected tool as the person and leaves out one they have not connected', async () => {
    const answers = await searchLive({
      subject: 'ann',
      query: 'vpn "wake"',
      sources: ['microsoft', 'jira', 'confluence'],
      grants: async (provider) =>
        provider === 'atlassian'
          ? grant(answering(JIRA_ANSWER))
          : provider === 'atlassian-confluence'
            ? grant(answering({ results: [] }))
            : null,
    });
    expect(answers.map((answer) => [answer.id, answer.status, answer.hits.length])).toEqual([
      ['jira', 'ok', 1],
      ['confluence', 'ok', 0],
    ]);
    // The words are a quoted string: a quote in them cannot end it and add a clause.
    const jira = asked.find((call) => call.url.includes('/search/jql'));
    expect(JSON.parse(jira?.body ?? '{}').jql).toBe('text ~ "vpn  wake" ORDER BY updated DESC');
  });

  it('Microsoft on Files.Read searches the person’s own drive; with the wide scope, everything', async () => {
    await searchLive({
      subject: 'ann',
      query: "ann's rota",
      sources: ['microsoft'],
      grants: async () => grant(answering({ value: [] }), ['Files.Read']),
    });
    await searchLive({
      subject: 'ann',
      query: 'rota',
      sources: ['microsoft'],
      grants: async () => grant(answering({ value: [] }), ['Files.Read.All']),
    });
    expect(asked[0].url).toContain("/me/drive/root/search(q='ann''s%20rota')");
    expect(asked[1].url).toMatch(/\/search\/query$/);
  });

  it('Outlook is asked only for what the grant reads: mail without a Mail scope is left out', async () => {
    const answers = await searchLive({
      subject: 'ann',
      query: 'vpn',
      sources: ['microsoft', 'mail', 'events'],
      grants: async () => grant(answering({ value: [] }), ['Calendars.Read']),
    });
    expect(answers.map((answer) => answer.id)).toEqual(['events']);
    expect(JSON.parse(asked[0].body).requests[0].entityTypes).toEqual(['event']);
  });

  it('Teams is asked with a consent to read chats or channels, and not on one that only sends', async () => {
    const ask = (scopes: string[]) =>
      searchLive({
        subject: 'ann',
        query: 'vpn',
        sources: ['teams'],
        grants: async () => grant(answering({ value: [] }), scopes),
      });
    expect(await ask(['ChatMessage.Send', 'Chat.Create'])).toEqual([]);
    expect((await ask(['ChannelMessage.Read.All'])).map((answer) => answer.id)).toEqual(['teams']);
    expect((await ask(['Chat.Read'])).map((answer) => answer.id)).toEqual(['teams']);
    expect(JSON.parse(asked[0].body).requests[0].entityTypes).toEqual(['chatMessage']);
  });

  it('a tool that does not answer in time is said to have timed out, and the others still answer', async () => {
    const never = () => new Promise<Response>(() => undefined);
    const problems: string[] = [];
    const answers = await searchLive({
      subject: 'ann',
      query: 'vpn',
      sources: ['jira', 'confluence'],
      budgetMs: 20,
      grants: async (provider) =>
        provider === 'atlassian' ? grant(never) : grant(answering({ results: [] })),
      onProblem: (id, status) => problems.push(`${id}:${status}`),
    });
    expect(answers).toEqual([
      { id: 'jira', status: 'timeout', hits: [] },
      { id: 'confluence', status: 'ok', hits: [] },
    ]);
    expect(problems).toEqual(['jira:timeout']);
  });

  it('a tool that refuses is said to have failed', async () => {
    const answers = await searchLive({
      subject: 'ann',
      query: 'vpn',
      sources: ['jira'],
      grants: async () => grant(async () => json({ errorMessages: ['nope'] }, 403)),
    });
    expect(answers).toEqual([{ id: 'jira', status: 'failed', hits: [] }]);
  });

  it('keeps to the date asked for, and asks nothing without words', async () => {
    const answers = await searchLive({
      subject: 'ann',
      query: 'vpn',
      sources: ['jira'],
      after: '2026-12-25T00:00:00.000Z',
      grants: async () => grant(answering(JIRA_ANSWER)),
    });
    expect(answers).toEqual([{ id: 'jira', status: 'ok', hits: [] }]);
    expect(await searchLive({ subject: 'ann', query: '  ', sources: ['jira'] })).toEqual([]);
  });
});

describe('the live arm of search_knowledge', () => {
  it('asks the tools of the sources named, and all of them when none is', () => {
    expect(liveSourcesFor([])).toEqual(['microsoft', 'jira', 'confluence']);
    expect(liveSourcesFor(['onedrive', 'jira', 'notes'])).toEqual(['microsoft', 'jira']);
    expect(liveSourcesFor(['zoom'])).toEqual([]);
  });

  it('lists what the index did not answer with, says which tool is missing, and nothing when there is nothing', () => {
    const hits = jiraSearchHits(JIRA_ANSWER, 'https://acme.atlassian.net');
    const text = renderLiveAnswers(
      [
        { id: 'jira', status: 'ok', hits },
        { id: 'confluence', status: 'timeout', hits: [] },
      ],
      new Set()
    );
    expect(text).toContain(
      '- OPS-7 VPN drops on wake — jira — Operations — https://acme.atlassian.net/browse/OPS-7'
    );
    expect(text).toContain('Confluence did not answer in time; its live results are missing.');
    expect(renderLiveAnswers([{ id: 'jira', status: 'ok', hits }], new Set(['jira:OPS-7']))).toBe(
      ''
    );
  });
});
