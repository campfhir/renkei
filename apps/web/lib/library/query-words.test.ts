import { isFiller, withoutFiller } from './query-words';

describe('the words of a search', () => {
  it('filler words are dropped from what a tool is asked', () => {
    expect(withoutFiller('Tony Liang PTO and holiday')).toBe('Tony Liang PTO holiday');
    expect(withoutFiller('  the   VPN for   the office ')).toBe('VPN office');
  });

  it('what is not a plain lowercase word is left as typed', () => {
    expect(withoutFiller('cats AND dogs')).toBe('cats AND dogs');
    expect(withoutFiller('"this and that" from:ann')).toBe('"this and that" from:ann');
  });

  it('a query of nothing but filler is sent as it is', () => {
    expect(withoutFiller('who are you')).toBe('who are you');
    expect(isFiller('And')).toBe(true);
    expect(isFiller('holiday')).toBe(false);
  });
});
