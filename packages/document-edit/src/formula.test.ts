import {
  createCalculator,
  isError,
  type Scalar,
  type SourceCell,
  type WorkbookSource,
} from './formula';

/** A workbook from rows of what a person would type: `=…` is a formula. */
function book(sheets: Record<string, (string | number | boolean | null)[][]>): WorkbookSource {
  const names = new Map<string, string>();
  return {
    sheet(name) {
      const key = Object.keys(sheets).find((sheet) => sheet.toLowerCase() === name.toLowerCase());
      if (!key) return null;
      const rows = sheets[key];
      return {
        rows: rows.length,
        columns: Math.max(...rows.map((row) => row.length), 0),
        cell(row, column): SourceCell | undefined {
          const held = rows[row - 1]?.[column - 1];
          if (held === undefined || held === null) return undefined;
          return typeof held === 'string' && held.startsWith('=')
            ? { formula: held.slice(1), value: null }
            : { value: held };
        },
      };
    },
    name: (name) => names.get(name.toLowerCase()) ?? (name === 'Rate' ? 'Rates!$B$1' : null),
  };
}

const shown = (value: Scalar): Scalar => (isError(value) ? value.message : value);

/** What a formula comes to over a small sheet of figures. */
function work(formula: string, extra: Record<string, (string | number | boolean | null)[][]> = {}) {
  const calculator = createCalculator(
    book({
      Sales: [
        ['Region', 'Units', 'Price'],
        ['North', 12, 2.5],
        ['South', 9, 4],
        ['West', 0, 10],
      ],
      Rates: [['Rate', 0.2]],
      ...extra,
    })
  );
  return shown(calculator.evaluate(formula, 'Sales').value);
}

describe('a formula worked out', () => {
  it('does arithmetic in the order a sheet does', () => {
    expect(work('=1+2*3')).toBe(7);
    expect(work('=(1+2)*3')).toBe(9);
    expect(work('=2^3^2')).toBe(64);
    expect(work('=-2^2')).toBe(4);
    expect(work('=50%*B2')).toBe(6);
    expect(work('=10/4')).toBe(2.5);
    expect(work('=1/0')).toBe('#DIV/0!');
  });

  it('joins and compares', () => {
    expect(work('=A2&" has "&B2')).toBe('North has 12');
    expect(work('="a"="A"')).toBe(true);
    expect(work('=B2>B3')).toBe(true);
    expect(work('=B2<>12')).toBe(false);
    expect(work('="say ""hi"""')).toBe('say "hi"');
  });

  it('reads cells, ranges, whole columns, other sheets and names', () => {
    expect(work('=B2+B3')).toBe(21);
    expect(work('=SUM(B2:B4)')).toBe(21);
    expect(work('=SUM($B$2:$B$4)')).toBe(21);
    expect(work('=SUM(B:B)')).toBe(21);
    expect(work('=SUM(2:2)')).toBe(14.5);
    expect(work('=Rates!B1*100')).toBe(20);
    expect(work("='Rates'!B1*100")).toBe(20);
    expect(work('=B2*Rate')).toBeCloseTo(2.4);
    expect(work('=Nowhere!A1')).toBe('#REF!');
    expect(work('=Unknown')).toBe('#NAME?');
  });

  it('calls the functions a workbook is made of', () => {
    expect(work('=AVERAGE(B2:B4)')).toBe(7);
    expect(work('=ROUND(SUMPRODUCT(B2:B4,C2:C4),1)')).toBe(66);
    expect(work('=COUNTIF(B2:B4,">0")')).toBe(2);
    expect(work('=SUMIF(A2:A4,"South",B2:B4)')).toBe(9);
    expect(work('=VLOOKUP("South",A2:C4,3,FALSE)')).toBe(4);
    expect(work('=INDEX(A2:A4,MATCH(9,B2:B4,0))')).toBe('South');
    expect(work('=XLOOKUP("West",A2:A4,C2:C4)')).toBe(10);
    expect(work('=XLOOKUP("East",A2:A4,C2:C4,"none")')).toBe('none');
    expect(work('=UPPER(LEFT(A2,3))')).toBe('NOR');
    expect(work('=MAX(B2:B4)-MIN(B2:B4)')).toBe(12);
    expect(work('=TEXT(Rates!B1,"0%")')).toBe('20%');
    expect(work('=_xlfn.STDEV.S(B2:B4)')).toBeCloseTo(6.245, 3);
    expect(work('=NOSUCH(1)')).toBe('#NAME?');
  });

  it('takes only the branch IF chose, and catches an error with IFERROR', () => {
    expect(work('=IF(B4=0,"none",C4/B4)')).toBe('none');
    expect(work('=IF(B2>10,"many")')).toBe('many');
    expect(work('=IF(B3>10,"many")')).toBe(false);
    expect(work('=IFERROR(C4/B4,"n/a")')).toBe('n/a');
    expect(work('=IFERROR(B2/B3,0)')).toBeCloseTo(1.3333, 3);
    expect(work('=IFNA(VLOOKUP("East",A2:C4,2,FALSE),"missing")')).toBe('missing');
    expect(work('=IFS(B4>5,"big",B4=0,"zero")')).toBe('zero');
    expect(work('=ISERROR(1/0)')).toBe(true);
    expect(work('=ISNA(1/0)')).toBe(false);
    expect(work('=ISERR(1/0)')).toBe(true);
  });

  it('an error in a cell is the answer of what reads it', () => {
    expect(work('=D1+1', { Sales: [['a', 'b', 'c', '=1/0']] })).toBe('#DIV/0!');
    expect(work('=LEFT(D1,2)', { Sales: [['a', 'b', 'c', '=1/0']] })).toBe('#DIV/0!');
    expect(work('=SUM(A1:D1)', { Sales: [[1, 2, 3, '=1/0']] })).toBe('#DIV/0!');
    expect(work('=COUNT(A1:D1)', { Sales: [[1, 2, 3, '=1/0']] })).toBe(3);
    expect(work('="x"+1')).toBe('#VALUE!');
    expect(work('=1+')).toBe('#NAME?');
  });

  it('knows where it stands', () => {
    expect(work('=ROW(B3)')).toBe(3);
    expect(work('=COLUMN(C1)')).toBe(3);
    expect(work('=ROWS(A2:C4)*COLUMNS(A2:C4)')).toBe(9);
    expect(work('=SUM(INDIRECT("B2:B3"))')).toBe(21);
  });

  it('keeps a day as its serial number and says it is one', () => {
    const calculator = createCalculator(book({ S: [[46000]] }));
    const day = calculator.evaluate('=DATE(2026,1,5)', 'S');
    expect(day).toEqual({ value: 46027, day: true });
    expect(calculator.evaluate('=DATE(2026,1,5)+7', 'S')).toEqual({ value: 46034, day: true });
    expect(calculator.evaluate('=DATE(2026,1,12)-DATE(2026,1,5)', 'S')).toEqual({
      value: 7,
      day: false,
    });
    expect(calculator.evaluate('=YEAR(A1)', 'S').value).toBe(2025);
  });
});

describe('a workbook of formulas', () => {
  it('works out a cell from the cells it reads, each once', () => {
    const calculator = createCalculator(
      book({
        S: [
          [1, '=A1+1', '=B1*2'],
          ['=C1+C1', '=SUM(A1:C1)'],
        ],
      })
    );
    expect(calculator.cell('S', 2, 1).value).toBe(8);
    expect(calculator.cell('S', 2, 2).value).toBe(7);
    expect(calculator.cell('s', 1, 3).value).toBe(4);
    expect(calculator.cell('S', 9, 9).value).toBeNull();
  });

  it('a formula that comes back to itself is an error, and so is what reads it', () => {
    const calculator = createCalculator(book({ S: [['=B1+1', '=A1+1', '=A1']] }));
    expect(shown(calculator.cell('S', 1, 1).value)).toBe('#CIRC!');
    expect(shown(calculator.cell('S', 1, 3).value)).toBe('#CIRC!');
  });

  it('a formula shared down a column reads the cells beside each copy', () => {
    const rows: (number | null)[][] = [
      [2, 10],
      [3, 20],
      [4, 30],
    ];
    const calculator = createCalculator({
      sheet: () => ({
        rows: 3,
        columns: 3,
        cell(row, column) {
          if (column === 3) {
            // Written once in C1 as A1*B1+$A$1, and shared by C2 and C3.
            return { formula: 'A1*B1+$A$1', anchor: { row: 1, column: 3 }, value: null };
          }
          const held = rows[row - 1]?.[column - 1];
          return held === undefined || held === null ? undefined : { value: held };
        },
      }),
    });
    expect([1, 2, 3].map((row) => calculator.cell('S', row, 3).value)).toEqual([22, 62, 122]);
  });

  it('reads the cells a chart’s reference names', () => {
    const calculator = createCalculator(
      book({
        'Q4 data': [
          ['a', 1],
          ['b', '=B1*3'],
        ],
      })
    );
    expect(calculator.range("'Q4 data'!$B$1:$B$2", 'Q4 data')).toEqual([[1], [3]]);
    expect(calculator.range("'Q4 data'!$A$1:$A$2", 'Q4 data')).toEqual([['a'], ['b']]);
    expect(calculator.range('Missing!A1', 'Q4 data')).toBeNull();
    expect(calculator.range('SUM(A1)', 'Q4 data')).toBeNull();
  });
});
