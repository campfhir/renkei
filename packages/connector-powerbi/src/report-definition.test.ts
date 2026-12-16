import JSZip from 'jszip';
import {
  conditionText,
  fieldText,
  layoutText,
  literalText,
  readPbixLayout,
  type ReportLayout,
} from './report-definition';

const column = (table: string, name: string) => ({
  Column: { Expression: { SourceRef: { Entity: table } }, Property: name },
});
const aliased = (alias: string, name: string) => ({
  Column: { Expression: { SourceRef: { Source: alias } }, Property: name },
});
const literal = (value: string) => ({ Literal: { Value: value } });

/** example: "Region is North, South", as Power BI stores a basic filter. */
const regionFilter = {
  name: 'Filter1',
  expression: column('Sales', 'Region'),
  type: 'Categorical',
  filter: {
    Version: 2,
    From: [{ Name: 's', Entity: 'Sales', Type: 0 }],
    Where: [
      {
        Condition: {
          In: {
            Expressions: [aliased('s', 'Region')],
            Values: [[literal("'North'")], [literal("'South'")]],
          },
        },
      },
    ],
  },
};

async function pbix(files: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(files)) zip.file(path, content);
  return zip.generateAsync({ type: 'uint8array' });
}

const utf16 = (text: string) => new Uint8Array(Buffer.from(text, 'utf16le'));

async function read(files: Record<string, string | Uint8Array>): Promise<ReportLayout> {
  const layout = await readPbixLayout(await pbix(files));
  if (typeof layout === 'string') throw new Error(layout);
  return layout;
}

describe('fields and values', () => {
  it('names a column, a measure, an aggregation and a hierarchy level', () => {
    expect(fieldText(column('Sales', 'Region'))).toBe('Sales[Region]');
    expect(
      fieldText({ Measure: { Expression: { SourceRef: { Entity: 'Sales' } }, Property: 'Total' } })
    ).toBe('Sales[Total]');
    expect(fieldText({ Aggregation: { Expression: column('Sales', 'Amount'), Function: 0 } })).toBe(
      'Sum of Sales[Amount]'
    );
    expect(
      fieldText({
        HierarchyLevel: {
          Expression: {
            Hierarchy: { Expression: { SourceRef: { Entity: 'Date' } }, Hierarchy: 'Calendar' },
          },
          Level: 'Year',
        },
      })
    ).toBe('Date[Calendar.Year]');
    expect(fieldText({ Something: {} })).toBe('');
  });

  it('reads literals as the values they stand for', () => {
    expect(literalText("'North'")).toBe('"North"');
    expect(literalText("'O''Brien'")).toBe('"O\'Brien"');
    expect(literalText('2024L')).toBe('2024');
    expect(literalText('1.5D')).toBe('1.5');
    expect(literalText("datetime'2026-01-01T00:00:00'")).toBe('2026-01-01');
    expect(literalText('null')).toBe('(blank)');
    expect(literalText('true')).toBe('true');
  });
});

describe('a condition in words', () => {
  it('lists what a basic filter keeps, and what it leaves out', () => {
    const keeps = {
      In: { Expressions: [column('Sales', 'Region')], Values: [[literal("'North'")]] },
    };
    expect(conditionText(keeps)).toBe('Sales[Region] is "North"');
    expect(conditionText({ Not: { Expression: keeps } })).toBe('Sales[Region] is not "North"');
  });

  it('reads comparisons joined by and/or, a range, and a text match', () => {
    const atLeast = {
      Comparison: { ComparisonKind: 2, Left: column('Sales', 'Amount'), Right: literal('100L') },
    };
    const below = {
      Comparison: { ComparisonKind: 3, Left: column('Sales', 'Amount'), Right: literal('500L') },
    };
    expect(conditionText({ And: { Left: atLeast, Right: below } })).toBe(
      '(Sales[Amount] >= 100 and Sales[Amount] < 500)'
    );
    expect(
      conditionText({
        Between: {
          Expression: column('Date', 'Day'),
          LowerBound: literal("datetime'2026-01-01T00:00:00'"),
          UpperBound: literal("datetime'2026-03-31T00:00:00'"),
        },
      })
    ).toBe('Date[Day] is between 2026-01-01 and 2026-03-31');
    expect(
      conditionText({ Contains: { Left: column('Product', 'Name'), Right: literal("'bike'") } })
    ).toBe('Product[Name] contains "bike"');
  });

  it('says so, rather than guess, for a condition it does not know', () => {
    expect(conditionText({ Exists: {} })).toBe('(a condition Renkei does not read)');
  });
});

describe('a legacy report (Report/Layout)', () => {
  const layout = {
    filters: JSON.stringify([regionFilter]),
    sections: [
      {
        name: 'ReportSection2',
        displayName: 'Detail',
        ordinal: 1,
        filters: '[]',
        config: JSON.stringify({ visibility: 1 }),
        visualContainers: [],
      },
      {
        name: 'ReportSection1',
        displayName: 'Overview',
        ordinal: 0,
        filters: JSON.stringify([
          { expression: column('Date', 'Year'), type: 'Categorical', isHiddenInViewMode: true },
        ]),
        config: '{}',
        visualContainers: [
          {
            config: JSON.stringify({
              name: 'v1',
              singleVisual: {
                visualType: 'barChart',
                projections: {
                  Category: [{ queryRef: 'Sales.Region' }],
                  Y: [{ queryRef: 'Sum(Sales.Amount)' }],
                },
                prototypeQuery: {
                  From: [{ Name: 's', Entity: 'Sales' }],
                  Select: [
                    { ...aliased('s', 'Region'), Name: 'Sales.Region' },
                    {
                      Aggregation: { Expression: aliased('s', 'Amount'), Function: 0 },
                      Name: 'Sum(Sales.Amount)',
                    },
                  ],
                },
                vcObjects: {
                  title: [{ properties: { text: { expr: literal("'Sales by region'") } } }],
                },
              },
            }),
            filters: JSON.stringify([
              {
                expression: column('Sales', 'Amount'),
                type: 'Advanced',
                filter: {
                  From: [{ Name: 's', Entity: 'Sales' }],
                  Where: [
                    {
                      Condition: {
                        Comparison: {
                          ComparisonKind: 1,
                          Left: aliased('s', 'Amount'),
                          Right: literal('0L'),
                        },
                      },
                    },
                  ],
                },
              },
            ]),
          },
          {
            config: JSON.stringify({
              name: 'v2',
              singleVisual: {
                visualType: 'slicer',
                projections: { Values: [{ queryRef: 'Date.Year' }] },
                prototypeQuery: {
                  From: [{ Name: 'd', Entity: 'Date' }],
                  Select: [{ ...aliased('d', 'Year'), Name: 'Date.Year' }],
                },
                objects: {
                  general: [
                    {
                      properties: {
                        filter: {
                          filter: {
                            From: [{ Name: 'd', Entity: 'Date' }],
                            Where: [
                              {
                                Condition: {
                                  In: {
                                    Expressions: [aliased('d', 'Year')],
                                    Values: [[literal('2026L')]],
                                  },
                                },
                              },
                            ],
                          },
                        },
                      },
                    },
                  ],
                },
              },
            }),
            filters: '[]',
          },
          // vendor: a group of visuals has no visual of its own.
          { config: JSON.stringify({ name: 'group', singleVisualGroup: {} }), filters: '[]' },
        ],
      },
    ],
  };

  it('reads pages in order, with their visuals, fields and filters at every level', async () => {
    const report = await read({ 'Report/Layout': utf16(JSON.stringify(layout)) });
    expect(report.format).toBe('legacy');
    expect(report.filters).toEqual([
      {
        field: 'Sales[Region]',
        kind: 'Categorical',
        condition: 'Sales[Region] is "North", "South"',
        hidden: false,
        locked: false,
      },
    ]);
    expect(report.pages.map((page) => [page.displayName, page.hidden])).toEqual([
      ['Overview', false],
      ['Detail', true],
    ]);
    const [overview] = report.pages;
    // invariant: declared on the page with nothing selected, it shows all.
    expect(overview.filters).toEqual([
      { field: 'Date[Year]', kind: 'Categorical', condition: null, hidden: true, locked: false },
    ]);
    expect(overview.visuals).toEqual([
      {
        name: 'v1',
        type: 'barChart',
        title: 'Sales by region',
        fields: [
          { role: 'Category', field: 'Sales[Region]' },
          { role: 'Y', field: 'Sum of Sales[Amount]' },
        ],
        filters: [
          {
            field: 'Sales[Amount]',
            kind: 'Advanced',
            condition: 'Sales[Amount] > 0',
            hidden: false,
            locked: false,
          },
        ],
      },
      {
        name: 'v2',
        type: 'slicer',
        title: '',
        fields: [{ role: 'Values', field: 'Date[Year]' }],
        filters: [
          {
            field: 'Date[Year]',
            kind: 'Slicer selection',
            condition: 'Date[Year] is 2026',
            hidden: false,
            locked: false,
          },
        ],
      },
    ]);
  });

  it('reads as text a person could follow, and keeps to one page when asked', async () => {
    const report = await read({ 'Report/Layout': utf16(JSON.stringify(layout)) });
    expect(layoutText(report, 'overview')).toBe(
      [
        'Filters on the whole report:',
        '- Sales[Region] — Sales[Region] is "North", "South" [Categorical]',
        '',
        'Page "Overview" — ReportSection1',
        '  Filters on this page:',
        '  - Date[Year] — nothing selected (shows all) [Categorical, hidden]',
        '  - barChart "Sales by region"',
        '      Category: Sales[Region]',
        '      Y: Sum of Sales[Amount]',
        '      filter: Sales[Amount] — Sales[Amount] > 0 [Advanced]',
        '  - slicer',
        '      Values: Date[Year]',
        '      filter: Date[Year] — Date[Year] is 2026 [Slicer selection]',
      ].join('\n')
    );
    expect(layoutText(report, 'Nowhere')).toContain(
      'No page named "Nowhere". Pages: Overview, Detail.'
    );
  });
});

describe('an enhanced-format report (Report/definition)', () => {
  it('reads a file per page and per visual, in the order pages.json gives', async () => {
    const report = await read({
      'Report/definition/report.json': JSON.stringify({
        filterConfig: {
          filters: [
            { field: column('Sales', 'Region'), type: 'Categorical', filter: regionFilter.filter },
          ],
        },
      }),
      'Report/definition/pages/pages.json': JSON.stringify({ pageOrder: ['p2', 'p1'] }),
      'Report/definition/pages/p1/page.json': JSON.stringify({ name: 'p1', displayName: 'Detail' }),
      'Report/definition/pages/p2/page.json': JSON.stringify({
        name: 'p2',
        displayName: 'Overview',
        visibility: 'HiddenInViewMode',
      }),
      'Report/definition/pages/p2/visuals/a/visual.json': JSON.stringify({
        name: 'a',
        visual: {
          visualType: 'card',
          query: {
            queryState: {
              Values: {
                projections: [
                  {
                    field: {
                      Measure: {
                        Expression: { SourceRef: { Entity: 'Sales' } },
                        Property: 'Total',
                      },
                    },
                    queryRef: 'Sales.Total',
                  },
                ],
              },
            },
          },
          visualContainerObjects: {
            title: [{ properties: { text: { expr: literal("'Total sales'") } } }],
          },
        },
        filterConfig: { filters: [] },
      }),
    });
    expect(report.format).toBe('pbir');
    expect(report.filters[0].condition).toBe('Sales[Region] is "North", "South"');
    expect(report.pages.map((page) => [page.displayName, page.hidden])).toEqual([
      ['Overview', true],
      ['Detail', false],
    ]);
    expect(report.pages[0].visuals).toEqual([
      {
        name: 'a',
        type: 'card',
        title: 'Total sales',
        fields: [{ role: 'Values', field: 'Sales[Total]' }],
        filters: [],
      },
    ]);
  });
});

describe('a file that is not a report layout', () => {
  it('says a paginated report cannot be read this way', async () => {
    const answer = await readPbixLayout(new TextEncoder().encode('<?xml version="1.0"?><Report/>'));
    expect(answer).toContain('paginated report');
  });

  it('says so when the .pbix holds no layout', async () => {
    expect(await readPbixLayout(await pbix({ Version: '1.0' }))).toBe(
      'The exported .pbix holds no report layout.'
    );
  });
});
