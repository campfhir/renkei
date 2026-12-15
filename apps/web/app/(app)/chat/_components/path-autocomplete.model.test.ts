import { enterTakesPath, pathMentionAt, splitMatch, withPath } from './path-autocomplete.model';

describe('completing a path in a code space message', () => {
  it('a # at the start of a word opens the list, narrowed by what follows', () => {
    expect(pathMentionAt('Look at #bill', 13)).toEqual({
      start: 8,
      query: 'bill',
      end: 13,
      quoted: false,
    });
    expect(pathMentionAt('#', 1)).toEqual({ start: 0, query: '', end: 1, quoted: false });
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

  it('a path with a space in it is taken in quotes', () => {
    const mention = pathMentionAt('Read #my', 8)!;
    expect(withPath('Read #my', mention, 'my notes/plan.md')).toEqual({
      text: 'Read #"my notes/plan.md" ',
      caret: 25,
    });
  });

  it('after #" the spaces typed are part of the path, until the quote closes', () => {
    expect(pathMentionAt('Read #"my no', 12)).toEqual({
      start: 5,
      query: 'my no',
      end: 12,
      quoted: true,
    });
    expect(pathMentionAt('Read #"my notes/plan.md" and', 28)).toBeNull();
    expect(pathMentionAt('Read #"my notes\nand', 19)).toBeNull();
    expect(pathMentionAt('see PR#"my no', 13)).toBeNull();
  });

  it('taking a row inside quotes replaces the quote that was typed', () => {
    const mention = pathMentionAt('Read #"my no', 12)!;
    expect(withPath('Read #"my no', mention, 'my notes/plan.md').text).toBe(
      'Read #"my notes/plan.md" '
    );
    expect(withPath('Read #"ma', pathMentionAt('Read #"ma', 9)!, 'main.ts').text).toBe(
      'Read #main.ts '
    );
  });

  it('Enter after an issue number sends the message; after anything else it takes the row', () => {
    expect(enterTakesPath(pathMentionAt('Fixes #123', 10)!)).toBe(false);
    expect(enterTakesPath(pathMentionAt('Read #123a', 10)!)).toBe(true);
    expect(enterTakesPath(pathMentionAt('Read #', 6)!)).toBe(true);
    expect(enterTakesPath(pathMentionAt('Read #"123', 10)!)).toBe(true);
  });

  it('marks where the typed text falls in a path, whatever its case', () => {
    expect(splitMatch('src/Billing.ts', 'bill')).toEqual(['src/', 'Bill', 'ing.ts']);
    expect(splitMatch('src/app.ts', '')).toEqual(['src/app.ts', '', '']);
  });
});
