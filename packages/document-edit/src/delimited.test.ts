import { applyEdits, readOutline, type EditOp } from './index';
import { parseDelimited, serializeDelimited } from './delimited';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);
const set = (field: string, value: string): EditOp => ({
  op: 'setText',
  part: 'table',
  field,
  text: value,
});

describe('reading a delimited file', () => {
  it('takes quoted cells with separators, quotes and line breaks in them', () => {
    const table = parseDelimited('name,note\r\n"Stone, Bob","said ""hi""\nthen left"\r\n', 'csv');
    expect(table.rows).toEqual([
      ['name', 'note'],
      ['Stone, Bob', 'said "hi"\nthen left'],
    ]);
    expect(table).toMatchObject({ newline: '\r\n', endsWithNewline: true, separator: ',' });
  });

  it('writes back what it read, byte for byte', () => {
    for (const source of [
      'a,b\n1,2\n',
      'a,b\n1,2',
      '\uFEFFa;b\r\n1,5;2\r\n',
      'a\tb\n"x\ty"\t2\n',
      'a,b\n\n1,2\n',
      'a,,\n,,\n',
    ]) {
      const extension = source.includes('\t') ? 'tsv' : 'csv';
      expect(serializeDelimited(parseDelimited(source, extension))).toBe(source);
    }
  });
});

describe('a CSV file', () => {
  const source = 'Region,Units\nEMEA,1200\nAPAC,900\n';

  it('reads as one grid with room to type past the data', async () => {
    const outline = await readOutline('sales.csv', bytes(source));
    expect(outline.kind).toBe('table');
    expect(outline.supports).toContain('setText');
    expect(outline.supports).toContain('insertRows');
    expect(outline.parts).toHaveLength(1);
    const grid = outline.parts[0].grid!;
    expect(grid.rows.slice(0, 3).map((row) => row.slice(0, 2))).toEqual([
      ['Region', 'Units'],
      ['EMEA', '1200'],
      ['APAC', '900'],
    ]);
    expect(grid.rows.length).toBeGreaterThan(3);
  });

  it('changes the cells named and leaves the rest as written', async () => {
    const edited = await applyEdits('sales.csv', bytes(source), [
      set('B2', '1500'),
      set('A4', 'LATAM, south'),
      set('B4', '300'),
    ]);
    expect(text(edited.bytes)).toBe('Region,Units\nEMEA,1500\nAPAC,900\n"LATAM, south",300\n');
    expect(edited.summary).toBe('Edited the table');
  });

  it('a cell typed and emptied far below adds no blank lines', async () => {
    const edited = await applyEdits('sales.csv', bytes(source), [set('C9', 'x'), set('C9', '')]);
    expect(text(edited.bytes)).toBe(source);
  });

  it('a tab-separated file keeps its tabs', async () => {
    const edited = await applyEdits('sales.tsv', bytes('a\tb\n1\t2\n'), [set('B2', 'two, 2')]);
    expect(text(edited.bytes)).toBe('a\tb\n1\ttwo, 2\n');
  });

  it('takes nothing but cells, and only text it can read', async () => {
    await expect(
      applyEdits('sales.csv', bytes(source), [{ op: 'remove', part: 'table' }])
    ).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    await expect(applyEdits('sales.csv', bytes(source), [set('nope', 'x')])).rejects.toMatchObject({
      code: 'NO_SUCH_TARGET',
    });
    await expect(
      readOutline('sales.csv', new Uint8Array([0xff, 0xfe, 0x00]))
    ).rejects.toMatchObject({ code: 'UNREADABLE' });
  });
});

describe('rows and columns of a delimited file', () => {
  const change = async (source: string, ops: EditOp[]) =>
    text((await applyEdits('calls.csv', bytes(source), ops)).bytes);

  it('are put in and taken out, the rest as written', async () => {
    const source = 'name,calls\nAda,3\nBob,5\n';
    expect(await change(source, [{ op: 'insertRows', part: 'table', at: 2, count: 1 }])).toBe(
      'name,calls\n,\nAda,3\nBob,5\n'
    );
    expect(await change(source, [{ op: 'removeRows', part: 'table', at: 2, count: 1 }])).toBe(
      'name,calls\nBob,5\n'
    );
    expect(await change(source, [{ op: 'insertColumns', part: 'table', at: 2, count: 1 }])).toBe(
      'name,,calls\nAda,,3\nBob,,5\n'
    );
    expect(await change(source, [{ op: 'removeColumns', part: 'table', at: 1, count: 1 }])).toBe(
      'calls\n3\n5\n'
    );
  });

  it('past the end of the data they change nothing', async () => {
    const source = 'a,b\n1,2\n';
    expect(await change(source, [{ op: 'insertRows', part: 'table', at: 9, count: 2 }])).toBe(
      source
    );
    expect(await change(source, [{ op: 'insertColumns', part: 'table', at: 5, count: 1 }])).toBe(
      source
    );
  });
});
