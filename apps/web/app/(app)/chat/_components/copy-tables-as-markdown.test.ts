import { cellText } from './copy-tables-as-markdown';

const cell = (textContent: string | null) => ({ textContent });

describe('a copied table cell', () => {
  it('is its text on one line', () => {
    expect(cellText(cell('  first\n   second  '))).toBe('first second');
    expect(cellText(cell(null))).toBe('');
  });

  it('escapes a pipe so it does not split the cell', () => {
    expect(cellText(cell('a | b'))).toBe('a \\| b');
  });

  it('escapes a backslash, so one before a pipe cannot undo the pipe’s escape', () => {
    expect(cellText(cell('C:\\temp'))).toBe('C:\\\\temp');
    expect(cellText(cell('a\\|b'))).toBe('a\\\\\\|b');
  });
});
