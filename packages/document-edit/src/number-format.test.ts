import { error } from './formula';
import { builtInFormat, formatValue } from './number-format';

describe('what a cell shows', () => {
  it('a plain number is as short as it reads true', () => {
    expect(formatValue(21, null)).toBe('21');
    expect(formatValue(0.1 + 0.2, null)).toBe('0.3');
    expect(formatValue(1 / 3, null)).toBe('0.3333333333');
    expect(formatValue(123456789012345, null)).toBe('1.23457E+14');
    expect(formatValue(-4.5, 'General')).toBe('-4.5');
  });

  it('follows the cell’s number format', () => {
    expect(formatValue(1234.5, '0.00')).toBe('1234.50');
    expect(formatValue(1234.5, '#,##0')).toBe('1,235');
    expect(formatValue(1234567.891, '#,##0.00')).toBe('1,234,567.89');
    expect(formatValue(0.256, '0%')).toBe('26%');
    expect(formatValue(0.256, '0.0%')).toBe('25.6%');
    expect(formatValue(-12.5, '0.00')).toBe('-12.50');
    expect(formatValue(1.5, '0.0#')).toBe('1.5');
    expect(formatValue(12345, '0.00E+00')).toBe('1.23E+4');
    expect(formatValue(1500000, '0.0,,"M"')).toBe('1.5M');
  });

  it('shows money with its symbol, and a negative as its format draws it', () => {
    expect(formatValue(1234.5, '$#,##0.00')).toBe('$1,234.50');
    expect(formatValue(-1234.5, '$#,##0.00')).toBe('-$1,234.50');
    expect(formatValue(-1234.5, '#,##0.00;(#,##0.00)')).toBe('(1,234.50)');
    expect(formatValue(-5, '#,##0;[Red]-#,##0')).toBe('-5');
    expect(formatValue(99, '[$€-407]#,##0.00')).toBe('€99.00');
    expect(formatValue(1200, '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)')).toBe(
      '$1,200.00'
    );
    expect(formatValue(3, '0 "units"')).toBe('3 units');
  });

  it('shows a day as a date, a time, or both', () => {
    expect(formatValue(46027, 'yyyy-mm-dd')).toBe('2026-01-05');
    expect(formatValue(46027, 'mm/dd/yy')).toBe('2026-01-05');
    expect(formatValue(46027, builtInFormat(14))).toBe('2026-01-05');
    expect(formatValue(46027.75, 'yyyy-mm-dd h:mm')).toBe('2026-01-05 18:00');
    expect(formatValue(0.5, 'h:mm:ss')).toBe('12:00:00');
    expect(formatValue(46027, '[$-409]d-mmm-yy')).toBe('2026-01-05');
    // A formula that answered a day, in a cell with no format of its own.
    expect(formatValue(46027, null, true)).toBe('2026-01-05');
    expect(formatValue(46027, '0', true)).toBe('46027');
  });

  it('shows everything else as itself', () => {
    expect(formatValue('North', '0.00')).toBe('North');
    expect(formatValue(true, null)).toBe('TRUE');
    expect(formatValue(null, '0.00')).toBe('');
    expect(formatValue(error('#DIV/0!'), '0.00')).toBe('#DIV/0!');
  });
});
