import {
  chatIdOf,
  issueDetailsOf,
  pagePath,
  parseIssue,
  parseRating,
  ratingDetailsOf,
} from './shape';
import { reportMarkdown, reportSummary, reportView } from './view';

const CHAT = '00000000-0000-4000-8000-000000000001';

describe('a reported problem', () => {
  it('needs words', () => {
    expect(parseIssue({ comment: '   ' })).toEqual({ ok: false, error: 'Say what went wrong.' });
    expect(parseIssue(null).ok).toBe(false);
  });

  it('keeps the words, the page of this app and the browser; activity only when asked', () => {
    expect(
      parseIssue({ comment: ' Search is empty ', page: '/chat?x=1', browser: 'Firefox' })
    ).toEqual({
      ok: true,
      value: {
        comment: 'Search is empty',
        page: '/chat?x=1',
        includeActivity: false,
        browser: 'Firefox',
      },
    });
    const asked = parseIssue({ comment: 'x', includeActivity: true });
    expect(asked.ok && asked.value.includeActivity).toBe(true);
  });

  it('never stores an address somewhere else as the page', () => {
    expect(pagePath('https://example.com/x')).toBeNull();
    expect(pagePath('//example.com/x')).toBeNull();
    expect(pagePath('/admin/reports')).toBe('/admin/reports');
  });
});

describe('a rating', () => {
  const base = { chatId: CHAT, turnKey: 'turn-1', rating: 'down' };

  it('names a reply and says up or down', () => {
    expect(parseRating({ ...base, chatId: 'nope' }).ok).toBe(false);
    expect(parseRating({ ...base, turnKey: '' }).ok).toBe(false);
    expect(parseRating({ ...base, rating: 'meh' })).toEqual({
      ok: false,
      error: 'A rating is up or down.',
    });
  });

  it('carries the model and each tool once, and no text of the chat', () => {
    const parsed = parseRating({
      ...base,
      model: 'model-a',
      tools: ['jira_search', 'jira_search', 7],
      prompt: 'What is open?',
      reply: 'Three issues.',
    });
    expect(parsed).toEqual({
      ok: true,
      value: {
        chatId: CHAT,
        turnKey: 'turn-1',
        rating: 'down',
        comment: null,
        model: 'model-a',
        details: { tools: ['jira_search'] },
      },
    });
  });

  it('carries the question and the reply only when the person said so', () => {
    const parsed = parseRating({
      ...base,
      comment: 'Wrong.',
      includeText: true,
      prompt: 'What is open?',
      reply: 'Three issues.',
    });
    expect(parsed.ok && parsed.value.details).toEqual({
      prompt: 'What is open?',
      reply: 'Three issues.',
    });
    expect(parsed.ok && parsed.value.comment).toBe('Wrong.');
  });

  it('reads a chat id only when it is one', () => {
    expect(chatIdOf(CHAT)).toBe(CHAT);
    expect(chatIdOf('1 OR 1=1')).toBeNull();
    expect(chatIdOf(null)).toBeNull();
  });
});

describe('what is read back', () => {
  it('survives whatever was stored', () => {
    expect(issueDetailsOf(null)).toEqual({});
    expect(
      issueDetailsOf({ activity: [{ at: 'a', level: 'warn', message: 'm' }, { nope: 1 }] })
    ).toEqual({
      activity: [{ at: 'a', level: 'warn', message: 'm' }],
    });
    expect(ratingDetailsOf({ tools: ['a', 1], reply: 'r' })).toEqual({ tools: ['a'], reply: 'r' });
  });

  it('a report is written out for a ticket with what the administrator sees', () => {
    const view = reportView(
      {
        id: 'r-1',
        subject: 'ada',
        kind: 'issue',
        rating: null,
        comment: 'Search is empty\nsince this morning',
        page: '/chat',
        chatId: null,
        turnKey: null,
        model: null,
        details: {
          browser: 'Firefox',
          activity: [
            {
              at: '2026-06-01T11:50:00.000Z',
              level: 'error',
              message: 'Jira said 500',
              component: 'jira/fetch',
            },
          ],
        },
        announcedAt: null,
        createdAt: new Date('2026-06-01T12:00:00.000Z'),
        updatedAt: new Date('2026-06-01T12:00:00.000Z'),
      },
      'Ada Lovelace (ada@example.com)'
    );
    expect(reportSummary(view)).toBe('Search is empty');
    expect(reportMarkdown(view)).toBe(
      [
        '# Problem from Ada Lovelace (ada@example.com)',
        '',
        '- Sent: 2026-06-01T12:00:00.000Z',
        '- Page: /chat',
        '- Browser: Firefox',
        '- Report: r-1',
        '',
        '## What they wrote',
        '',
        '> Search is empty',
        '> since this morning',
        '',
        '## Their recent activity',
        '',
        '- [error] 2026-06-01T11:50:00.000Z Jira said 500 (jira/fetch)',
        '',
      ].join('\n')
    );
  });
});
