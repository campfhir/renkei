/**
 * report_list and report_get: for administrators only, read-only, and a
 * report read whole is the text an administrator would paste into a ticket.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import type { ReportView } from '@/lib/reports/view';

const mockList = jest.fn();
const mockGet = jest.fn();
jest.mock('@/lib/reports/read', () => ({
  listReportViews: (...args: unknown[]) => mockList(...args),
  getReportView: (...args: unknown[]) => mockGet(...args),
}));

import { registerReportTools } from './reports';
import type { MCPToolContext } from '../common';

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}>;

function registered(roles: string[] | undefined): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => {
      handlers.set(name, handler);
    },
  };
  const context: MCPToolContext = {
    accountId: 'account-1',
    siteUrl: '',
    apiBaseUrl: '',
    jiraAuth: null,
    maxJqlResults: 100,
    subject: 'auth0|alice',
    roles,
  };
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  registerReportTools(server as unknown as McpServer, context);
  return handlers;
}

function view(id: string, patch: Partial<ReportView>): ReportView {
  return {
    id,
    kind: 'rating',
    rating: 'down',
    comment: null,
    page: null,
    chatId: null,
    turnKey: null,
    model: null,
    reporter: 'Ada Lovelace (ada@example.com)',
    reporterSubject: 'ada',
    createdAt: '2026-06-01T12:00:00.000Z',
    browser: null,
    activity: null,
    tools: [],
    prompt: null,
    reply: null,
    ...patch,
  };
}

const ID = '00000000-0000-4000-8000-000000000001';

beforeEach(() => jest.clearAllMocks());

test('nobody but an administrator is given the tools', () => {
  expect(registered(undefined).size).toBe(0);
  expect(registered(['renkei-user']).size).toBe(0);
  expect([...registered(['renkei-operator']).keys()]).toEqual(['report_list', 'report_get']);
});

test('the list names each report, who sent it and its id', async () => {
  mockList.mockResolvedValue([
    view(ID, { comment: 'Wrong project\nand more' }),
    view('00000000-0000-4000-8000-000000000002', {
      kind: 'issue',
      rating: null,
      comment: 'Search is empty',
    }),
  ]);
  const result = await registered(['renkei-operator']).get('report_list')!({});
  expect(mockList).toHaveBeenCalledWith({ kind: undefined, limit: 25 });
  const text = result.content[0].text ?? '';
  expect(text).toContain('2 reports, newest first');
  expect(text).toContain(
    `Thumbs down from Ada Lovelace (ada@example.com): Wrong project (id ${ID})`
  );
  expect(text).toContain('Problem from Ada Lovelace (ada@example.com): Search is empty');
});

test('asking for thumbs down reads the ratings and keeps only those', async () => {
  mockList.mockResolvedValue([
    view(ID, {}),
    view('00000000-0000-4000-8000-000000000003', { rating: 'up' }),
  ]);
  const result = await registered(['renkei-operator']).get('report_list')!({ rating: 'down' });
  expect(mockList).toHaveBeenCalledWith({ kind: 'rating', limit: undefined });
  expect(result.content[0].text).toContain('1 report, newest first');
});

test('one report reads as the text for a ticket', async () => {
  mockGet.mockResolvedValue(
    view(ID, {
      comment: 'Wrong project',
      model: 'model-a',
      tools: ['jira_search'],
      reply: 'Three.',
    })
  );
  const result = await registered(['renkei-operator']).get('report_get')!({ id: ID });
  const text = result.content[0].text ?? '';
  expect(text).toContain('# Thumbs down from Ada Lovelace (ada@example.com)');
  expect(text).toContain('- Model: model-a');
  expect(text).toContain('- Tools: jira_search');
  expect(text).toContain('> Wrong project');
  expect(text).toContain('## The reply');
});

test('a report that was removed says so', async () => {
  mockGet.mockResolvedValue(null);
  const result = await registered(['renkei-operator']).get('report_get')!({ id: ID });
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toContain('may have been removed');
});
