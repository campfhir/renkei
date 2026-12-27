import { dateLook, valueOnLeave } from './date-input.model';

describe('a day or time field', () => {
  it('shows its placeholder while empty, with nothing to clear', () => {
    expect(dateLook('', true, false)).toEqual({ empty: true, clears: false });
  });

  it('offers to clear what is in it', () => {
    expect(dateLook('2026-12-26', true, false)).toEqual({ empty: false, clears: true });
  });

  it('offers no clear where a value is needed, or while the field is off', () => {
    expect(dateLook('09:30', false, false).clears).toBe(false);
    expect(dateLook('2026-12-26', true, true).clears).toBe(false);
  });

  it('sends, as it is left, a value the picker filled in and did not report', () => {
    expect(valueOnLeave('', '2026-12-26')).toBe('2026-12-26');
  });

  it('sends nothing as it is left unchanged', () => {
    expect(valueOnLeave('2026-12-26', '2026-12-26')).toBeNull();
    expect(valueOnLeave('', '')).toBeNull();
  });
});
