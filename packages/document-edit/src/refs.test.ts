import { shiftArea, shiftAreas, shiftFormula, translateFormula, type Shift } from './refs';

const rowsIn = (at: number, count = 1): Shift => ({ axis: 'row', at, count, remove: false });
const rowsOut = (at: number, count = 1): Shift => ({ axis: 'row', at, count, remove: true });
const columnsIn = (at: number, count = 1): Shift => ({ axis: 'column', at, count, remove: false });
const columnsOut = (at: number, count = 1): Shift => ({ axis: 'column', at, count, remove: true });
const own = (formula: string, shift: Shift) => shiftFormula(formula, 'Sales', true, shift);

describe('a formula when rows or columns are put in', () => {
  it('moves what sits at or after them, and stretches a range they land in', () => {
    expect(own('SUM(B2:B3)+A1', rowsIn(3))).toBe('SUM(B2:B4)+A1');
    expect(own('B2*$C$5', rowsIn(2, 2))).toBe('B4*$C$7');
    expect(own('SUM(B2:D2)', columnsIn(3))).toBe('SUM(B2:E2)');
    expect(own('A1+C1', columnsIn(2))).toBe('A1+D1');
  });

  it('leaves whole columns alone when rows move, and moves whole rows', () => {
    expect(own('SUM(B:B)+SUM(2:3)', rowsIn(1))).toBe('SUM(B:B)+SUM(3:4)');
    expect(own('SUM(B:C)', columnsIn(2))).toBe('SUM(C:D)');
  });

  it('passes over text, names and functions that look like cells', () => {
    expect(own('IF(A2="B2","A3",LOG10(B2))', rowsIn(1))).toBe('IF(A3="B2","A3",LOG10(B3))');
    expect(own('Taxes2024+Rate.B2+B2', rowsIn(1))).toBe('Taxes2024+Rate.B2+B3');
  });
});

describe('a formula when rows or columns are taken out', () => {
  it('pulls up what was after them and shortens a range they were in', () => {
    expect(own('SUM(B2:B6)+B9', rowsOut(3, 2))).toBe('SUM(B2:B4)+B7');
    expect(own('SUM(B2:B6)', rowsOut(1, 3))).toBe('SUM(B1:B3)');
    expect(own('SUM(B2:B6)', rowsOut(5, 4))).toBe('SUM(B2:B4)');
    expect(own('SUM(A1:D1)', columnsOut(2))).toBe('SUM(A1:C1)');
  });

  it('says #REF! where the cell or the whole range went', () => {
    expect(own('B3*2', rowsOut(3))).toBe('#REF!*2');
    expect(own('SUM(B3:B4)', rowsOut(2, 4))).toBe('SUM(#REF!)');
    expect(own('C1', columnsOut(3))).toBe('#REF!');
  });
});

describe('formulas on other sheets', () => {
  const shift = rowsIn(2);
  it('follow only the references that name the sheet that changed', () => {
    expect(shiftFormula('Sales!B4*2+B4', 'Sales', false, shift)).toBe('Sales!B5*2+B4');
    expect(shiftFormula("'Notes & more'!A2+Sales!A2", 'Notes & more', false, shift)).toBe(
      "'Notes & more'!A3+Sales!A2"
    );
    expect(shiftFormula("'It''s'!A2", "It's", false, shift)).toBe("'It''s'!A3");
  });

  it('on the sheet itself, a reference to another sheet stays', () => {
    expect(own('Summary!B4+B4', shift)).toBe('Summary!B4+B5');
  });
});

describe('areas', () => {
  it('move as references do, and are dropped when nothing is left', () => {
    expect(shiftArea('A1:C3', rowsIn(2))).toBe('A1:C4');
    expect(shiftArea('B2', rowsOut(2))).toBeNull();
    expect(shiftAreas('A1:B2 D4 A9', rowsOut(4))).toBe('A1:B2 A8');
    expect(shiftAreas('D4', rowsOut(4))).toBeNull();
  });
});

describe('a shared formula written out for another cell', () => {
  it('steps what is not held with $', () => {
    expect(translateFormula('B2*$C$1+B$1', 2, 1)).toBe('C4*$C$1+C$1');
    expect(translateFormula('SUM(A1:A3)', 0, 2)).toBe('SUM(C1:C3)');
    expect(translateFormula('A1', -1, 0)).toBe('#REF!');
  });
});
