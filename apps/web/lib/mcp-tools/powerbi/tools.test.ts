/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The powerbi_ tools against a fake Power BI: which tools the grant's
 * scopes register (a model's data only when that scope was granted), what
 * a read tells the model, that a report's visuals and filters are read
 * out of its exported file, and that a query goes out as the person wrote
 * it and comes back as rows — by Arrow, or by JSON for a model that does
 * not take the Arrow call.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));

import JSZip from 'jszip';
import type { McpServer } from '@modelcontextprotocol/server';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { ARROW_MODEL_SCHEMA } from '../../../../../packages/connector-powerbi/src/dax.fixtures';
import type { MCPToolContext } from '../common';
import { registerPowerBiTools } from './index';
import type { PowerBiAuth } from './powerbi-auth';

type ToolResult = {
  content: { type: string; text?: string }[];
  isError?: boolean;
  structuredContent?: unknown;
};
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;

const BASE = 'https://powerbi.test/v1.0/myorg';
const CONTENT_SCOPES = [
  'Workspace.Read.All',
  'Report.Read.All',
  'Report.ReadWrite.All',
  'Dashboard.Read.All',
  'App.Read.All',
];
const ALL_SCOPES = [...CONTENT_SCOPES, 'Dataset.Read.All'];

const WS = '11111111-1111-4111-8111-111111111111';
const REPORT = '22222222-2222-4222-8222-222222222222';
const MODEL = '33333333-3333-4333-8333-333333333333';
const DASH = '44444444-4444-4444-8444-444444444444';
const APP = '55555555-5555-4555-8555-555555555555';

type Reply = { status: number; body?: unknown; bytes?: Uint8Array };
/** `METHOD path` → its reply; anything unlisted is 404. */
let powerbi: Record<string, Reply>;
let requests: { method: string; path: string; body: unknown }[];

const stubAuth: PowerBiAuth = {
  kind: 'oauth',
  resolve: async () => ({
    fetcher: (url, init) => fetch(url, init),
    base: BASE,
    accountId: 'oid-me',
    upn: 'dana@contoso.com',
  }),
};

/** A report file with one page, one visual and a report-level filter on Sales[Region]. */
async function pbix(): Promise<Uint8Array> {
  const region = { Column: { Expression: { SourceRef: { Entity: 'Sales' } }, Property: 'Region' } };
  const layout = {
    filters: JSON.stringify([
      {
        expression: region,
        type: 'Categorical',
        filter: {
          From: [{ Name: 's', Entity: 'Sales' }],
          Where: [
            {
              Condition: {
                In: {
                  Expressions: [
                    { Column: { Expression: { SourceRef: { Source: 's' } }, Property: 'Region' } },
                  ],
                  Values: [[{ Literal: { Value: "'North'" } }]],
                },
              },
            },
          ],
        },
      },
    ]),
    sections: [
      {
        name: 'ReportSection1',
        displayName: 'Overview',
        ordinal: 0,
        filters: '[]',
        visualContainers: [
          {
            config: JSON.stringify({
              name: 'v1',
              singleVisual: {
                visualType: 'card',
                projections: { Values: [{ queryRef: 'Sales.Total Sales' }] },
                prototypeQuery: {
                  From: [{ Name: 's', Entity: 'Sales' }],
                  Select: [
                    {
                      Measure: {
                        Expression: { SourceRef: { Source: 's' } },
                        Property: 'Total Sales',
                      },
                      Name: 'Sales.Total Sales',
                    },
                  ],
                },
              },
            }),
            filters: '[]',
          },
        ],
      },
    ],
  };
  const zip = new JSZip();
  zip.file('Report/Layout', Buffer.from(JSON.stringify(layout), 'utf16le'));
  return zip.generateAsync({ type: 'uint8array' });
}

beforeEach(() => {
  registerDataStore(createMemoryDataStore());
  requests = [];
  powerbi = {
    'GET /groups': { status: 200, body: { value: [{ id: WS, name: 'Sales' }] } },
    [`GET /groups/${WS}/reports`]: {
      status: 200,
      body: {
        value: [
          { id: REPORT, name: 'Sales overview', datasetId: MODEL, reportType: 'PowerBIReport' },
        ],
      },
    },
    [`GET /groups/${WS}/datasets`]: {
      status: 200,
      body: { value: [{ id: MODEL, name: 'Sales model', configuredBy: 'dana@contoso.com' }] },
    },
  };
  // The same two by id, as Power BI serves a single report or model.
  powerbi[`GET /groups/${WS}/reports/${REPORT}`] = {
    status: 200,
    body: { id: REPORT, name: 'Sales overview', datasetId: MODEL, reportType: 'PowerBIReport' },
  };
  powerbi[`GET /groups/${WS}/datasets/${MODEL}`] = {
    status: 200,
    body: { id: MODEL, name: 'Sales model', configuredBy: 'dana@contoso.com' },
  };
  global.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = `${url.pathname.replace(/^\/v1\.0\/myorg/, '')}${decodeURIComponent(url.search)}`;
    const method = init?.method ?? 'GET';
    requests.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const reply = powerbi[`${method} ${path}`];
    if (!reply) {
      return Response.json({ error: { code: 'ItemNotFound', message: 'Nope' } }, { status: 404 });
    }
    if (reply.bytes) return new Response(Buffer.from(reply.bytes), { status: reply.status });
    return new Response(reply.body === undefined ? '' : JSON.stringify(reply.body), {
      status: reply.status,
    });
  }) as unknown as typeof fetch;
});
afterEach(() => resetDataStore());

async function tools(scopes: string[] = ALL_SCOPES): Promise<Map<string, ToolHandler>> {
  const handlers = new Map<string, ToolHandler>();
  const server = {
    registerTool: (name: string, _config: unknown, handler: ToolHandler) =>
      handlers.set(name, handler),
  } as unknown as McpServer;
  await registerPowerBiTools(
    server,
    {
      subject: 'subject-1',
      origin: 'https://renkei.test',
      powerbiScopes: scopes,
    } as MCPToolContext,
    stubAuth
  );
  return handlers;
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const handler = (await tools()).get(name);
  if (!handler) throw new Error(`${name} is not registered`);
  return handler(args);
}

const text = (result: ToolResult) => result.content[0]?.text ?? '';

describe('registration', () => {
  it('without the data scope there is no tool that reads a semantic model', async () => {
    const names = [...(await tools(CONTENT_SCOPES)).keys()].sort();
    expect(names).toEqual([
      'powerbi_check_access',
      'powerbi_get_app',
      'powerbi_get_dashboard',
      'powerbi_get_report',
      'powerbi_get_report_layout',
      'powerbi_list_apps',
      'powerbi_list_dashboards',
      'powerbi_list_reports',
      'powerbi_list_workspaces',
    ]);
  });

  it('the data scope adds the three semantic model tools', async () => {
    const names = [...(await tools()).keys()].filter((name) => name.includes('semantic'));
    expect(names.sort()).toEqual([
      'powerbi_describe_semantic_model',
      'powerbi_list_semantic_models',
      'powerbi_query_semantic_model',
    ]);
  });

  it('a grant for reports alone cannot read a report’s file, a dashboard or an app', async () => {
    const names = [...(await tools(['Workspace.Read.All', 'Report.Read.All'])).keys()].sort();
    expect(names).toEqual([
      'powerbi_check_access',
      'powerbi_get_report',
      'powerbi_list_reports',
      'powerbi_list_workspaces',
    ]);
  });
});

describe('reports', () => {
  it('lists a workspace’s reports with the semantic model each sits on', async () => {
    const result = await call('powerbi_list_reports', { workspace: 'sales' });
    expect(text(result)).toBe(
      `1 report(s) in "Sales":\n- Sales overview — id ${REPORT}, semantic model ${MODEL}`
    );
  });

  it('reads My workspace at the root, with no group in the path', async () => {
    powerbi['GET /reports'] = { status: 200, body: { value: [] } };
    const result = await call('powerbi_list_reports', { workspace: 'My workspace' });
    expect(text(result)).toBe('"My workspace" has no reports.');
    expect(requests.map((request) => request.path)).toEqual(['/reports']);
  });

  it('names a report’s pages in order', async () => {
    powerbi[`GET /groups/${WS}/reports/${REPORT}/pages`] = {
      status: 200,
      body: {
        value: [
          { name: 'ReportSection2', displayName: 'Detail', order: 1 },
          { name: 'ReportSection1', displayName: 'Overview', order: 0 },
        ],
      },
    };
    const result = await call('powerbi_get_report', { workspace: WS, report: 'Sales overview' });
    expect(text(result)).toContain(
      'Pages:\n- Overview — ReportSection1\n- Detail — ReportSection2'
    );
    expect(text(result)).toContain(`Semantic model: ${MODEL}`);
  });

  it('refuses a name two reports share, with their ids, rather than pick one', async () => {
    powerbi[`GET /groups/${WS}/reports`] = {
      status: 200,
      body: {
        value: [
          { id: REPORT, name: 'Sales overview' },
          { id: DASH, name: 'sales overview' },
        ],
      },
    };
    const result = await call('powerbi_get_report', { workspace: WS, report: 'Sales overview' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(`say which by id: ${REPORT}, ${DASH}`);
  });

  it('reads visuals and filters out of the report’s file, exported with a live connection', async () => {
    powerbi[`GET /groups/${WS}/reports/${REPORT}/Export?downloadType=LiveConnect`] = {
      status: 200,
      bytes: await pbix(),
    };
    const result = await call('powerbi_get_report_layout', {
      workspace: WS,
      report: 'Sales overview',
    });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe(
      [
        `Report "Sales overview" in "Sales", as saved — semantic model ${MODEL}`,
        'Filters on the whole report:',
        '- Sales[Region] — Sales[Region] is "North" [Categorical]',
        '',
        'Page "Overview" — ReportSection1',
        '  - card',
        '      Values: Sales[Total Sales]',
      ].join('\n')
    );
  });

  it('asks for the file plainly when Power BI will not export it with a live connection', async () => {
    powerbi[`GET /groups/${WS}/reports/${REPORT}/Export`] = { status: 200, bytes: await pbix() };
    const result = await call('powerbi_get_report_layout', { workspace: WS, report: REPORT });
    expect(result.isError).toBeUndefined();
    expect(requests.map((request) => request.path).slice(-2)).toEqual([
      `/groups/${WS}/reports/${REPORT}/Export?downloadType=LiveConnect`,
      `/groups/${WS}/reports/${REPORT}/Export`,
    ]);
  });

  it('says why when the file may not be downloaded, and that the pages can still be listed', async () => {
    powerbi[`GET /groups/${WS}/reports/${REPORT}/Export?downloadType=LiveConnect`] = {
      status: 403,
      body: { error: { code: 'PowerBINotAuthorizedException', message: 'Download is disabled.' } },
    };
    const result = await call('powerbi_get_report_layout', { workspace: WS, report: REPORT });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(
      /Download is disabled\..*powerbi_get_report still lists its pages/
    );
    // A refusal of the person is final: the file is not asked for a second way.
    expect(requests.filter((request) => request.path.includes('/Export'))).toHaveLength(1);
  });
});

describe('dashboards and apps', () => {
  it('lists a dashboard’s tiles with where each comes from', async () => {
    powerbi[`GET /groups/${WS}/dashboards`] = {
      status: 200,
      body: { value: [{ id: DASH, displayName: 'Executive' }] },
    };
    powerbi[`GET /groups/${WS}/dashboards/${DASH}/tiles`] = {
      status: 200,
      body: { value: [{ id: 'tile-1', title: 'Total sales', reportId: REPORT, datasetId: MODEL }] },
    };
    const result = await call('powerbi_get_dashboard', {
      workspace: 'Sales',
      dashboard: 'executive',
    });
    expect(text(result)).toContain(
      `Tiles:\n- Total sales — id tile-1, from report ${REPORT}, semantic model ${MODEL}`
    );
  });

  it('shows an installed app’s reports and its dashboards’ tiles', async () => {
    powerbi['GET /apps'] = {
      status: 200,
      body: { value: [{ id: APP, name: 'Finance', publishedBy: 'Bill', workspaceId: WS }] },
    };
    powerbi[`GET /apps/${APP}/reports`] = {
      status: 200,
      body: { value: [{ id: 'app-report', name: 'P&L', datasetId: MODEL }] },
    };
    powerbi[`GET /apps/${APP}/dashboards`] = {
      status: 200,
      body: { value: [{ id: DASH, displayName: 'Executive' }] },
    };
    powerbi[`GET /apps/${APP}/dashboards/${DASH}/tiles`] = {
      status: 200,
      body: { value: [{ id: 'tile-1', title: 'Margin' }] },
    };
    const result = await call('powerbi_get_app', { app: 'finance' });
    expect(text(result)).toBe(
      [
        `App "Finance" — id ${APP}`,
        `Published from workspace ${WS}`,
        'Reports:',
        `- P&L — id app-report, semantic model ${MODEL}`,
        `Dashboard "Executive" — id ${DASH}`,
        '  - Margin — id tile-1',
      ].join('\n')
    );
  });
});

describe('semantic models', () => {
  const dataset = `/groups/${WS}/datasets/${MODEL}`;

  it('sends the query as written and returns its rows', async () => {
    powerbi[`POST ${dataset}/executeDaxQueries`] = {
      status: 400,
      body: { error: { code: 'NotSupported', message: 'Not for this model.' } },
    };
    powerbi[`POST ${dataset}/executeQueries`] = {
      status: 200,
      body: {
        results: [
          {
            tables: [
              {
                rows: [
                  { 'Sales[Region]': 'North', '[Total]': 1200 },
                  { 'Sales[Region]': 'South', '[Total]': 800 },
                ],
              },
            ],
          },
        ],
      },
    };
    const dax = 'EVALUATE SUMMARIZECOLUMNS(\'Sales\'[Region], "Total", [Total Sales])';
    const result = await call('powerbi_query_semantic_model', {
      workspace: 'Sales',
      model: 'Sales model',
      query: dax,
    });
    expect(text(result)).toBe(
      [
        'From "Sales model" in "Sales":',
        '',
        '2 row(s):',
        '| Sales[Region] | [Total] |',
        '| --- | --- |',
        '| North | 1200 |',
        '| South | 800 |',
      ].join('\n')
    );
    const sent = requests.filter((request) => request.method === 'POST');
    expect(sent[0].body).toEqual({ query: dax, resultSetRowCountLimit: 101 });
    expect(sent[1].body).toEqual({
      queries: [{ query: dax }],
      serializerSettings: { includeNulls: true },
    });
  });

  it('says more rows exist when the answer was cut at max_rows', async () => {
    powerbi[`POST ${dataset}/executeDaxQueries`] = { status: 400, body: {} };
    powerbi[`POST ${dataset}/executeQueries`] = {
      status: 200,
      body: { results: [{ tables: [{ rows: [{ a: 1 }, { a: 2 }, { a: 3 }] }] }] },
    };
    const result = await call('powerbi_query_semantic_model', {
      workspace: WS,
      model: MODEL,
      query: 'EVALUATE T',
      max_rows: 2,
    });
    expect(text(result)).toContain('2 row(s):');
    expect(text(result)).toContain('More rows exist than are shown.');
  });

  it('reports a mistake in the query in Power BI’s words', async () => {
    powerbi[`POST ${dataset}/executeDaxQueries`] = { status: 400, body: {} };
    powerbi[`POST ${dataset}/executeQueries`] = {
      status: 400,
      body: {
        error: {
          code: 'DatasetExecuteQueriesError',
          'pbi.error': { details: [{ detail: { value: "Cannot find table 'Sale'." } }] },
        },
      },
    };
    const result = await call('powerbi_query_semantic_model', {
      workspace: WS,
      model: MODEL,
      query: 'EVALUATE Sale',
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("Cannot find table 'Sale'.");
  });

  it('describes a model’s tables, columns, measures and relationships', async () => {
    powerbi[`GET ${dataset}/refreshes?$top=1`] = {
      status: 200,
      body: { value: [{ status: 'Completed', endTime: '2026-11-28T04:00:00Z' }] },
    };
    powerbi[`POST ${dataset}/executeDaxQueries`] = {
      status: 200,
      bytes: new Uint8Array(Buffer.from(ARROW_MODEL_SCHEMA, 'base64')),
    };
    const result = await call('powerbi_describe_semantic_model', { workspace: WS, model: MODEL });
    expect(text(result)).toBe(
      [
        `Semantic model "Sales model" in "Sales" — id ${MODEL}`,
        'Configured by dana@contoso.com',
        'Last refresh: Completed, 2026-11-28T04:00:00Z',
        "Table 'Sales' — One row per order line",
        '  - Region (String)',
        '  - Amount (Decimal) (hidden)',
        '  - measure [Total Sales] = SUM(Sales[Amount]) — Before returns',
        "Table 'Date' (hidden)",
        '  - Year (Integer) = YEAR([Day])',
        'Relationships:',
        "  - 'Sales'[Day] *-1 'Date'[Day]",
        `Open in Power BI: https://app.powerbi.com/groups/${WS}/datasets/${MODEL}`,
      ].join('\n')
    );
  });

  it('falls back to tables and columns, and says measures are missing, for a model without INFO', async () => {
    powerbi[`POST ${dataset}/executeDaxQueries`] = { status: 400, body: {} };
    powerbi[`POST ${dataset}/executeQueries`] = {
      status: 200,
      body: {
        results: [
          {
            tables: [
              {
                rows: [
                  { '[Table Name]': 'Sales', '[Column Name]': 'Region', '[Cardinality]': 4 },
                  {
                    '[Table Name]': 'Sales',
                    '[Column Name]': 'RowNumber-2662',
                    '[Cardinality]': 9,
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    const result = await call('powerbi_describe_semantic_model', { workspace: WS, model: MODEL });
    expect(text(result)).toContain("Table 'Sales'\n  - Region (4 distinct values)");
    expect(text(result)).not.toContain('RowNumber');
    expect(text(result)).toContain('Its measures and relationships could not be listed');
  });
});

describe('the connection', () => {
  it('says who is connected and what the grant lets Renkei read', async () => {
    const result = await (await tools(CONTENT_SCOPES)).get('powerbi_check_access')!({});
    expect(text(result)).toContain('Connected to Power BI as dana@contoso.com.');
    expect(text(result)).toContain('✓ See dashboards and their tiles');
    expect(text(result)).toContain('✗ Describe semantic models and query their data');
  });
});

describe('a query shown as a chart', () => {
  const dataset = `/groups/${WS}/datasets/${MODEL}`;
  const rows = (records: Record<string, unknown>[]) => {
    powerbi[`POST ${dataset}/executeDaxQueries`] = { status: 400, body: {} };
    powerbi[`POST ${dataset}/executeQueries`] = {
      status: 200,
      body: { results: [{ tables: [{ rows: records }] }] },
    };
  };
  const show = (args: Record<string, unknown> = {}) =>
    call('powerbi_show_visual', {
      workspace: WS,
      model: MODEL,
      query: 'EVALUATE SUMMARIZECOLUMNS(Sales[Region], "Total", [Total Sales])',
      kind: 'bar',
      title: 'Sales by region',
      ...args,
    });

  it('is a tool of the data scope: without it there is nothing that shows rows', async () => {
    expect((await tools()).has('powerbi_show_visual')).toBe(true);
    expect((await tools(CONTENT_SCOPES)).has('powerbi_show_visual')).toBe(false);
  });

  it('hands the thread the rows as Power BI gave them, columns named as a person reads them', async () => {
    rows([
      { 'Sales[Region]': 'North', '[Total]': 1200 },
      { 'Sales[Region]': 'South', '[Total]': 800 },
    ]);
    const result = await show({ subtitle: 'This year' });
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      chart: {
        kind: 'bar',
        title: 'Sales by region',
        subtitle: 'This year',
        columns: ['Region', 'Total'],
        rows: [
          ['North', 1200],
          ['South', 800],
        ],
        x: 'Region',
        series: ['Total'],
        note: expect.stringMatching(
          /^Power BI · Sales model in Sales · read \d{1,2} \w{3} \d{4}, \d\d:\d\d UTC$/
        ),
      },
    });
  });

  it('tells the model what was shown, with the rows to speak about', async () => {
    rows([
      { 'Sales[Region]': 'North', '[Total]': 1200 },
      { 'Sales[Region]': 'South', '[Total]': 800 },
    ]);
    const said = text(await show());
    expect(said).toContain('Showed “Sales by region” to the person as a live bar chart');
    expect(said).toContain('2 row(s) from "Sales model" in "Sales"');
    expect(said).toContain('| North | 1200 |');
  });

  it('asks for as many rows as one view holds, and one more to know it was cut', async () => {
    rows([{ 'Sales[Region]': 'North', '[Total]': 1200 }]);
    await show();
    const sent = requests.find((request) => request.path.endsWith('/executeDaxQueries'));
    expect(sent?.body).toMatchObject({ resultSetRowCountLimit: 2001 });
  });

  it('a column the query does not return is refused, naming the ones it does', async () => {
    rows([{ 'Sales[Region]': 'North', '[Total]': 1200 }]);
    const result = await show({ series: ['Margin'] });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/series must name value columns/);
    expect(text(result)).toContain('The query’s columns are: Region, Total.');
    expect(result.structuredContent).toBeUndefined();
  });

  it('a query with no rows shows nothing, and says so', async () => {
    rows([]);
    const result = await show();
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/no rows/);
  });

  it('a query Power BI cannot run is its error, not an empty chart', async () => {
    powerbi[`POST ${dataset}/executeDaxQueries`] = { status: 400, body: {} };
    powerbi[`POST ${dataset}/executeQueries`] = {
      status: 400,
      body: { error: { code: 'DatasetExecuteQueriesError', message: 'Bad DAX.' } },
    };
    const result = await show();
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Bad DAX.');
  });
});
