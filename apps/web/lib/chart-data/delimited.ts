/**
 * invariant: a field in double quotes may hold the separator, a line break,
 * and a quote written twice.
 */

import {
  SOURCE_MAX_COLUMNS,
  SOURCE_MAX_ROWS,
  cellOfText,
  columnNames,
  type TableRead,
} from './table';

const SEPARATORS = ['\t', ',', ';', '|'] as const;
export type Separator = (typeof SEPARATORS)[number];

export function splitRecords(text: string, separator: string, maxRecords: number): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  // invariant: a quote opens a quoted field only at the field's start.
  let atStart = true;
  const endField = () => {
    record.push(field);
    field = '';
    atStart = true;
  };
  const endRecord = () => {
    endField();
    // invariant: a blank line is not a record.
    if (record.length > 1 || record[0].trim() !== '') records.push(record);
    record = [];
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && atStart) {
      quoted = true;
      atStart = false;
    } else if (char === separator) {
      endField();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      endRecord();
      if (records.length >= maxRecords) return records;
    } else {
      field += char;
      if (char !== ' ') atStart = false;
    }
  }
  if (field !== '' || record.length > 0) endRecord();
  return records;
}

/**
 * invariant: a separator counts only when it gives at least two fields. The
 * most fields win, and on a tie the earlier of SEPARATORS, so a tab before a
 * comma. Null means one column, or prose.
 */
export function detectSeparator(text: string): Separator | null {
  let best: { separator: Separator; fields: number } | null = null;
  for (const separator of SEPARATORS) {
    const sample = splitRecords(text, separator, 20);
    if (sample.length < 2) continue;
    const fields = sample[0].length;
    if (fields < 2) continue;
    // why: a real file has the odd short row, so most lines must agree with
    // the header, not all of them.
    const agreeing = sample.filter((record) => record.length === fields).length;
    if (agreeing < 2 || agreeing / sample.length < 0.75) continue;
    if (!best || fields > best.fields) best = { separator, fields };
  }
  return best?.separator ?? null;
}

/** example: `| --- | :--: |`, a Markdown table's ruler row. */
function isRuler(record: readonly string[]): boolean {
  return record.every((field) => /^\s*:?-{2,}:?\s*$/.test(field));
}

export function parseDelimited(text: string, separator?: Separator): TableRead {
  const body = text.replace(/^\uFEFF/, '');
  const used = separator ?? detectSeparator(body);
  if (!used) {
    return {
      ok: false,
      message:
        'No table was found: the text is not comma-, tab-, semicolon- or bar-separated lines with the same number of fields.',
    };
  }
  let records = splitRecords(body, used, SOURCE_MAX_ROWS + 2);
  if (used === '|') {
    // vendor: a Markdown table has bars at each end of a line, and a ruler
    // under the header.
    records = records
      .map((record) => {
        const fields = [...record];
        if (fields[0]?.trim() === '') fields.shift();
        if (fields[fields.length - 1]?.trim() === '') fields.pop();
        return fields;
      })
      .filter((record) => !isRuler(record));
  }
  if (records.length < 2) {
    return { ok: false, message: 'The table has a header and no rows under it.' };
  }
  const [header, ...rest] = records;
  if (header.length > SOURCE_MAX_COLUMNS) {
    return { ok: false, message: `The table has more than ${SOURCE_MAX_COLUMNS} columns.` };
  }
  const columns = columnNames(header);
  const rows = rest.slice(0, SOURCE_MAX_ROWS).map((record) =>
    // why: the header says how many columns there are, so a short row is
    // padded and a long one cut.
    columns.map((_, index) => cellOfText(record[index] ?? ''))
  );
  return { ok: true, table: { columns, rows } };
}

export function tableInText(text: string): TableRead | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let best: { start: number; end: number; separator: Separator } | null = null;
  for (const separator of SEPARATORS) {
    let start = -1;
    let fields = 0;
    const close = (end: number) => {
      if (start !== -1 && end - start >= 2 && (!best || end - start > best.end - best.start)) {
        best = { start, end, separator };
      }
      start = -1;
    };
    lines.forEach((line, index) => {
      const count = line.trim() === '' ? 0 : (splitRecords(line, separator, 1)[0]?.length ?? 0);
      if (count < 2) {
        close(index);
      } else if (start === -1) {
        start = index;
        fields = count;
      } else if (count !== fields) {
        close(index);
        start = index;
        fields = count;
      }
    });
    close(lines.length);
  }
  if (!best) return null;
  const found: { start: number; end: number; separator: Separator } = best;
  return parseDelimited(lines.slice(found.start, found.end).join('\n'), found.separator);
}
