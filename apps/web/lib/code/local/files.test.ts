import { pagePath, parseFile, parseListing, parseRefusal, parseWritten } from './files';

describe('what the machine answers the Files tab', () => {
  it('a folder, leaving out what is not an entry', () => {
    expect(
      parseListing(
        JSON.stringify({
          entries: [
            { name: 'src', kind: 'dir', size: 0 },
            { name: 'README.md', kind: 'file', size: 12 },
            { name: '../escape', kind: 'file' },
            { kind: 'file' },
            { name: 'odd', kind: 'socket' },
          ],
        })
      )
    ).toEqual([
      { name: 'src', kind: 'dir', size: 0 },
      { name: 'README.md', kind: 'file', size: 12 },
      { name: 'odd', kind: 'other', size: 0 },
    ]);
    expect(parseListing('not json')).toBeNull();
  });

  it('a file, a save, and a refusal that says the file changed', () => {
    expect(parseFile(JSON.stringify({ content: 'hi', sha256: 'abc', size: 2 }))).toEqual({
      content: 'hi',
      sha256: 'abc',
      size: 2,
      binary: false,
      tooLarge: false,
    });
    expect(parseWritten(JSON.stringify({ sha256: 'def', size: 3 }))).toEqual({
      sha256: 'def',
      size: 3,
    });
    expect(parseRefusal(JSON.stringify({ error: 'a.txt changed', conflict: true }))).toEqual({
      status: 409,
      code: 'conflict',
      message: 'a.txt changed',
    });
    expect(parseRefusal('plain words').message).toBe('plain words');
  });

  it('a path the page sends stays inside the folder', () => {
    expect(pagePath('src/main.go')).toBe('src/main.go');
    expect(pagePath('/src/')).toBe('src');
    expect(pagePath('')).toBe('');
    expect(pagePath('../etc')).toBeNull();
    expect(pagePath('a/../../b')).toBeNull();
    expect(pagePath(3)).toBeNull();
  });
});
