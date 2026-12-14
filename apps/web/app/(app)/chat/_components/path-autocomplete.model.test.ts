import { pathMentionAt, splitMatch, withPath } from './path-autocomplete.model';

describe('completing a path in a code space message', () => {
  it('a # at the start of a word opens the list, narrowed by what follows', () => {
    expect(pathMentionAt('Look at #bill', 13)).toEqual({ start: 8, query: 'bill', end: 13 });
    expect(pathMentionAt('#', 1)).toEqual({ start: 0, query: '', end: 1 });
  });

  it('a # inside a word is not a path: an issue number or a colour stays as typed', () => {
    expect(pathMentionAt('see PR#12', 9)).toBeNull();
  });

  it('a space after the path ends it', () => {
    expect(pathMentionAt('#src/app.ts and', 15)).toBeNull();
  });

  it('an @ is a bot, never a path', () => {
    expect(pathMentionAt('ask @bill', 9)).toBeNull();
  });

  it('taking a row leaves #path and a space, the caret after them', () => {
    const mention = pathMentionAt('Look at #bill please', 13)!;
    expect(withPath('Look at #bill please', mention, 'billing.ts')).toEqual({
      text: 'Look at #billing.ts  please',
      caret: 20,
    });
  });

  it('marks where the typed text falls in a path, whatever its case', () => {
    expect(splitMatch('src/Billing.ts', 'bill')).toEqual(['src/', 'Bill', 'ing.ts']);
    expect(splitMatch('src/app.ts', '')).toEqual(['src/app.ts', '', '']);
  });
});
