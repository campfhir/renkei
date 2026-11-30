import { ARROW_QUERY_ERROR, ARROW_TWO_TABLES } from './dax.fixtures';
import { daxColumnLabels, daxTableText, readArrowAnswer, readJsonAnswer, runDax } from './dax';

const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'));

describe('an Arrow answer', () => {
  it('reads every stream as a table, each value as something JSON can hold', () => {
    const read = readArrowAnswer(bytes(ARROW_TWO_TABLES), 100);
    if (!read.ok) throw new Error(read.error);
    expect(read.truncated).toBe(false);
    expect(read.tables).toEqual([
      {
        columns: ['Sales[Region]', '[Total]', '[Orders]', '[Price]', '[When]', '[Open]'],
        rows: [
          ['North', 1234.5, 12, 19.99, '2026-03-01', true],
          ['South', 99, 3, -0.5, '2026-03-01T13:30:00Z', false],
          [null, null, 0, null, null, null],
        ],
      },
      { columns: ['[Name]', '[Expression]'], rows: [['Total Sales', 'SUM(Sales[Amount])']] },
    ]);
  });

  it('keeps the rows asked for and says the rest were cut', () => {
    const read = readArrowAnswer(bytes(ARROW_TWO_TABLES), 2);
    if (!read.ok) throw new Error(read.error);
    expect(read.tables[0].rows).toHaveLength(2);
    expect(read.truncated).toBe(true);
  });

  it("is the query's error when the stream says so, although the status was 200", () => {
    expect(readArrowAnswer(bytes(ARROW_QUERY_ERROR), 100)).toEqual({
      ok: false,
      error: "The syntax for 'EVALUTE' is incorrect.",
    });
  });

  it('says so when the bytes are not Arrow', () => {
    const read = readArrowAnswer(new TextEncoder().encode('<html>gateway</html>'), 100);
    expect(read.ok).toBe(false);
  });
});

describe('a JSON answer', () => {
  it('reads the rows under the columns they name, blanks included', () => {
    const read = readJsonAnswer(
      {
        results: [
          {
            tables: [
              {
                rows: [
                  { 'Sales[Region]': 'North', '[Total]': 1234.5 },
                  { 'Sales[Region]': 'South', '[Total]': null },
                ],
              },
            ],
          },
        ],
      },
      100
    );
    expect(read).toEqual({
      ok: true,
      truncated: false,
      tables: [
        {
          columns: ['Sales[Region]', '[Total]'],
          rows: [
            ['North', 1234.5],
            ['South', null],
          ],
        },
      ],
    });
  });

  it('is cut when Power BI kept only some rows and said so beside them', () => {
    const read = readJsonAnswer(
      {
        results: [
          {
            tables: [{ rows: [{ a: 1 }], error: { code: 'x', message: 'More than 100000 rows' } }],
          },
        ],
      },
      100
    );
    expect(read.ok && read.truncated).toBe(true);
  });

  it("is the query's error when there are no rows beside it", () => {
    const read = readJsonAnswer(
      { results: [{ error: { code: 'DaxError', message: 'Cannot find table Sale.' } }] },
      100
    );
    expect(read).toEqual({ ok: false, error: 'Cannot find table Sale.' });
  });
});

describe('running a query', () => {
  const arrowAnswer = () =>
    new Response(bytes(ARROW_TWO_TABLES), {
      status: 200,
      headers: { 'content-type': 'application/vnd.apache.arrow.stream' },
    });
  const jsonAnswer = () => Response.json({ results: [{ tables: [{ rows: [{ '[n]': 7 }] }] }] });

  it('asks for Arrow with one row more than wanted, and reads it', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const outcome = await runDax(
      async (url, init) => {
        calls.push({ url, body: JSON.parse(String(init?.body)) });
        return arrowAnswer();
      },
      'https://api.powerbi.com/v1.0/myorg',
      '/groups/ws-1/datasets/ds-1',
      'EVALUATE Sales',
      50
    );
    expect(calls).toEqual([
      {
        url: 'https://api.powerbi.com/v1.0/myorg/groups/ws-1/datasets/ds-1/executeDaxQueries',
        body: { query: 'EVALUATE Sales', resultSetRowCountLimit: 51 },
      },
    ]);
    expect(outcome.ok && outcome.via).toBe('arrow');
  });

  it('asks the JSON way when the model does not take the Arrow call', async () => {
    const urls: string[] = [];
    const outcome = await runDax(
      async (url) => {
        urls.push(url.split('/').pop() ?? '');
        return urls.length === 1
          ? Response.json({ error: { code: 'NotSupported', message: 'no' } }, { status: 400 })
          : jsonAnswer();
      },
      'https://x/v1.0/myorg',
      '/groups/ws-1/datasets/ds-1',
      'EVALUATE ROW("n", 7)',
      50
    );
    expect(urls).toEqual(['executeDaxQueries', 'executeQueries']);
    expect(outcome).toEqual({
      ok: true,
      via: 'json',
      truncated: false,
      tables: [{ columns: ['[n]'], rows: [[7]] }],
    });
  });

  it('does not ask twice when the connection itself was refused', async () => {
    let asked = 0;
    const outcome = await runDax(
      async () => {
        asked += 1;
        return new Response('', { status: 401 });
      },
      'https://x/v1.0/myorg',
      '/groups/ws-1/datasets/ds-1',
      'EVALUATE Sales',
      50
    );
    expect(asked).toBe(1);
    expect(outcome.ok).toBe(false);
  });

  it("reports a query's own error without asking the other way", async () => {
    let asked = 0;
    const outcome = await runDax(
      async () => {
        asked += 1;
        return new Response(bytes(ARROW_QUERY_ERROR), { status: 200 });
      },
      'https://x/v1.0/myorg',
      '/groups/ws-1/datasets/ds-1',
      'EVALUTE Sales',
      50
    );
    expect(asked).toBe(1);
    expect(outcome).toMatchObject({ ok: false, code: 'QueryError' });
  });
});

describe('a table as text', () => {
  it('is a header and a row per line, blanks empty and bars escaped', () => {
    expect(
      daxTableText({
        columns: ['Sales[Region]', '[Total]'],
        rows: [
          ['North | East', 10],
          [null, 2.5],
        ],
      })
    ).toBe(
      [
        '| Sales[Region] | [Total] |',
        '| --- | --- |',
        '| North \\| East | 10 |',
        '|  | 2.5 |',
      ].join('\n')
    );
  });
});

describe('column names as a person reads them', () => {
  it('a column is its own name, without its table; a measure loses its brackets', () => {
    expect(daxColumnLabels(['Sales[Region]', "'Order lines'[Product name]", '[Total]'])).toEqual([
      'Region',
      'Product name',
      'Total',
    ]);
  });

  it('two columns that would share a name both keep the one Power BI gave', () => {
    expect(daxColumnLabels(['Sales[Region]', 'Returns[Region]', '[Total]'])).toEqual([
      'Sales[Region]',
      'Returns[Region]',
      'Total',
    ]);
  });

  it('a long run of brackets is read at once', () => {
    const name = `${'[\\'.repeat(50_000)}[Total]`;
    expect(daxColumnLabels([name, '[Other]'])).toEqual(['Total', 'Other']);
  });

  it('a name with no brackets is left as it is', () => {
    expect(daxColumnLabels(['a', ' Total '])).toEqual(['a', 'Total']);
  });
});

describe('a cell in a table as text', () => {
  it('keeps a backslash and a bar apart from the table’s own', () => {
    const text = daxTableText({ columns: ['Path'], rows: [['C:\\temp|x']] });
    expect(text.split('\n')[2]).toBe('| C:\\\\temp\\|x |');
  });
});
