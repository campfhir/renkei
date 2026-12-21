import { diffWords } from './text-diff';

const text = (kind: string, before: string, after: string) =>
  diffWords(before, after)
    .filter((piece) => piece.kind === kind)
    .map((piece) => piece.text.trim())
    .filter(Boolean);

describe('what changed between two pieces of prose', () => {
  it('is nothing when they are the same', () => {
    expect(diffWords('Sort the mail.', 'Sort the mail.')).toEqual([
      { kind: 'same', text: 'Sort the mail.' },
    ]);
    expect(diffWords('', '')).toEqual([]);
  });

  it('names the words put in', () => {
    expect(text('added', 'Ignore mail.', 'Ignore mail. Never reply to newsletters.')).toEqual([
      'Never reply to newsletters.',
    ]);
    expect(text('removed', 'Ignore mail.', 'Ignore mail. Never reply to newsletters.')).toEqual([]);
  });

  it('names the words taken out and what took their place', () => {
    const before = 'Send the draft to its owner to check.';
    const after = 'Send the draft to Dana to check.';
    expect(text('removed', before, after)).toEqual(['its owner']);
    expect(text('added', before, after)).toEqual(['Dana']);
  });

  it('keeps a word whose punctuation changed', () => {
    expect(diffWords('Sort the mail.', 'Sort the mail, then answer.')).toEqual([
      { kind: 'same', text: 'Sort the mail' },
      { kind: 'added', text: ', then answer' },
      { kind: 'same', text: '.' },
    ]);
  });

  it('goes back together as each side was', () => {
    const before = '1. Read it.\n2. File it.';
    const after = '1. Read it.\n2. Answer it.\n3. File it.';
    const pieces = diffWords(before, after);
    const side = (drop: string) =>
      pieces
        .filter((piece) => piece.kind !== drop)
        .map((piece) => piece.text)
        .join('');
    expect(side('added')).toBe(before);
    expect(side('removed')).toBe(after);
  });

  it('shows all of one side when the other is empty', () => {
    expect(diffWords('', 'New part.')).toEqual([{ kind: 'added', text: 'New part.' }]);
    expect(diffWords('Old part.', '')).toEqual([{ kind: 'removed', text: 'Old part.' }]);
  });
});
