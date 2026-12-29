/**
 * A cell's value as the sheet shows it: a number under the cell's number
 * format (`0.00`, `#,##0`, `0%`, a currency, a date), anything else as
 * itself. This reads the common shapes of a format code and shows the
 * rest as the plain number; it does not colour, pad or align.
 */

import { isError, numberText, type Scalar } from './formula';

/** The formats a workbook has without declaring them, by their id. */
const BUILT_IN: Record<number, string> = {
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  14: 'yyyy-mm-dd',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm',
  19: 'h:mm:ss',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'yyyy-mm-dd h:mm',
  37: '#,##0;(#,##0)',
  38: '#,##0;(#,##0)',
  39: '#,##0.00;(#,##0.00)',
  40: '#,##0.00;(#,##0.00)',
  44: '$#,##0.00',
  45: 'mm:ss',
  46: 'h:mm:ss',
  47: 'mm:ss',
};

/** The format code of a built-in id; null for General and text. */
export const builtInFormat = (id: number): string | null => BUILT_IN[id] ?? null;

/** A code with what is not pattern taken out: quoted words, colours and conditions. */
const bare = (code: string): string => code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');

const isDayFormat = (code: string): boolean =>
  /[ymdhs]/i.test(bare(code)) && !/[0#?]/.test(bare(code));

const two = (value: number): string => String(value).padStart(2, '0');

/** A serial day as a date, a time, or both, by what the format asks for. */
function dayText(serial: number, code: string | null): string {
  const moment = new Date(Math.round((serial - 25_569) * 86_400_000));
  if (Number.isNaN(moment.getTime())) return numberText(serial);
  const pattern = code ? bare(code).toLowerCase() : '';
  const date = `${moment.getUTCFullYear()}-${two(moment.getUTCMonth() + 1)}-${two(moment.getUTCDate())}`;
  const seconds = pattern.includes('s') && pattern.includes('h');
  const time = `${two(moment.getUTCHours())}:${two(moment.getUTCMinutes())}${
    seconds ? `:${two(moment.getUTCSeconds())}` : ''
  }`;
  const hasTime = /[hs]/.test(pattern);
  const hasDate = /[yd]/.test(pattern) || (!hasTime && pattern.includes('m'));
  if (!code) return Number.isInteger(serial) ? date : `${date} ${time}`;
  if (hasTime && !hasDate) return time;
  return hasTime ? `${date} ${time}` : date;
}

/** A number with no format of its own: as short as it reads true. */
function general(value: number): string {
  const size = Math.abs(value);
  if (size !== 0 && (size >= 1e11 || size < 1e-9)) {
    return value
      .toExponential(5)
      .replace(/\.?0+e/, 'E')
      .replace('e', 'E');
  }
  return String(Number(value.toPrecision(10)));
}

function patterned(value: number, code: string): string | null {
  const sections = code.split(';');
  let section = sections[0];
  // The sign is put before any symbol, so the figure itself is worked without it.
  let number = Math.abs(value);
  if (value < 0 && sections[1] !== undefined) {
    // The second section draws a negative its own way: the sign is its to give.
    section = sections[1];
  } else if (value === 0 && sections[2] !== undefined) section = sections[2];
  // A currency is kept as its symbol; colours, conditions, padding and fill go.
  const text = section
    .replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/_.|\*./g, '');
  const literal = (part: string) => part.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1');
  const digits = /[0#?][0#?,.]*(?:E[+-]0+)?/.exec(
    text.replace(/"[^"]*"/g, (quoted) => ' '.repeat(quoted.length))
  );
  if (!digits) return bare(text).trim() === '' && text !== '' ? literal(text) : null;
  const pattern = digits[0];
  const before = literal(text.slice(0, digits.index));
  const after = literal(text.slice(digits.index + pattern.length));
  if (text.includes('%')) number *= 100;
  const thousands = /,+$/.exec(pattern.replace(/E.*$/, ''))?.[0].length ?? 0;
  number /= 1000 ** thousands;
  const [whole, fraction = ''] = pattern.replace(/E.*$/, '').replace(/,+$/, '').split('.');
  const places = fraction.replace(/[^0#?]/g, '').length;
  let shown: string;
  if (/E[+-]/.test(pattern)) shown = number.toExponential(places).replace('e', 'E');
  else {
    shown = number.toLocaleString('en-US', {
      minimumFractionDigits: (fraction.match(/0/g) ?? []).length,
      maximumFractionDigits: places,
      useGrouping: whole.includes(','),
    });
  }
  const sign = value < 0 && section === sections[0] && /[1-9]/.test(shown);
  return `${sign ? '-' : ''}${before}${shown}${after}`;
}

/**
 * What a cell shows. `code` is its number format, null for General;
 * `day` says a formula answered a day, which a cell with no format of
 * its own then shows as one.
 */
export function formatValue(value: Scalar, code: string | null, day = false): string {
  if (value === null) return '';
  if (isError(value)) return value.message;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'string') return value;
  if (code && isDayFormat(code)) return dayText(value, code);
  if (!code || code === '@' || /^general$/i.test(code)) {
    return day ? dayText(value, null) : general(value);
  }
  return patterned(value, code) ?? general(value);
}
