import { parseRange, rangeStillApplies } from './http-range';

describe('a Range header for a file of 1,000 bytes', () => {
  const size = 1_000;

  it('asks for the whole file when it is absent', () => {
    expect(parseRange(null, size)).toBe('whole');
    expect(parseRange('', size)).toBe('whole');
  });

  it('names a range from a first and a last byte, both included', () => {
    expect(parseRange('bytes=0-0', size)).toEqual({ start: 0, end: 0 });
    expect(parseRange('bytes=200-499', size)).toEqual({ start: 200, end: 499 });
    expect(parseRange(' bytes=200-499 ', size)).toEqual({ start: 200, end: 499 });
  });

  it('runs to the end when the last byte is left out or lies past it', () => {
    expect(parseRange('bytes=900-', size)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=900-5000', size)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=0-', size)).toEqual({ start: 0, end: 999 });
  });

  it('names the last bytes from a suffix, all of them when it asks for more', () => {
    expect(parseRange('bytes=-100', size)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-5000', size)).toEqual({ start: 0, end: 999 });
  });

  it('cannot be satisfied from the end on, or for the last zero bytes', () => {
    expect(parseRange('bytes=1000-', size)).toBe('unsatisfiable');
    expect(parseRange('bytes=1000-1001', size)).toBe('unsatisfiable');
    expect(parseRange('bytes=-0', size)).toBe('unsatisfiable');
  });

  it('is ignored when it is another unit, several ranges, backwards or not a range', () => {
    expect(parseRange('items=0-5', size)).toBe('whole');
    expect(parseRange('bytes=0-5,10-15', size)).toBe('whole');
    expect(parseRange('bytes=500-200', size)).toBe('whole');
    expect(parseRange('bytes=-', size)).toBe('whole');
    expect(parseRange('bytes=a-b', size)).toBe('whole');
    expect(parseRange('bytes=99999999999999999999-', size)).toBe('whole');
  });
});

describe('a Range header for an empty file', () => {
  it('cannot be satisfied, whatever it asks for', () => {
    expect(parseRange('bytes=0-', 0)).toBe('unsatisfiable');
    expect(parseRange('bytes=-10', 0)).toBe('unsatisfiable');
    expect(parseRange(null, 0)).toBe('whole');
  });
});

describe('If-Range', () => {
  it('keeps the range when it is absent or is the file’s tag, and drops it otherwise', () => {
    expect(rangeStillApplies(null, '"a-1"')).toBe(true);
    expect(rangeStillApplies('"a-1"', '"a-1"')).toBe(true);
    expect(rangeStillApplies('"a-0"', '"a-1"')).toBe(false);
    expect(rangeStillApplies('W/"a-1"', '"a-1"')).toBe(false);
    expect(rangeStillApplies('Wed, 21 Oct 2015 07:28:00 GMT', '"a-1"')).toBe(false);
  });
});
