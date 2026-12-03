import { fileLinkLabel, offsetOfPlace, parseFileLink } from './file-links';

describe('parseFileLink', () => {
  it('reads a bare repository path as the file alone', () => {
    expect(parseFileLink('src/auth/login.ts')).toEqual({
      path: 'src/auth/login.ts',
      line: null,
      column: null,
      endLine: null,
    });
    expect(parseFileLink('./README.md')?.path).toBe('README.md');
  });

  it('reads a line, a line and column, and a range from the fragment', () => {
    expect(parseFileLink('src/app.ts#L42')).toMatchObject({ line: 42, column: null });
    expect(parseFileLink('src/app.ts#L42C7')).toMatchObject({ line: 42, column: 7 });
    expect(parseFileLink('src/app.ts#L42-L58')).toMatchObject({ line: 42, endLine: 58 });
    expect(parseFileLink('src/app.ts#L42C7-L58C3')).toMatchObject({
      line: 42,
      column: 7,
      endLine: 58,
    });
  });

  it('reads the place an editor prints after the path', () => {
    expect(parseFileLink('src/app.ts:42')).toMatchObject({ path: 'src/app.ts', line: 42 });
    expect(parseFileLink('src/app.ts:42:7')).toMatchObject({
      path: 'src/app.ts',
      line: 42,
      column: 7,
    });
  });

  it('decodes an escaped path', () => {
    expect(parseFileLink('docs/my%20notes.md#L3')?.path).toBe('docs/my notes.md');
  });

  it('drops a range that ends before it starts', () => {
    expect(parseFileLink('a.ts#L9-L4')).toMatchObject({ line: 9, endLine: null });
  });

  it('leaves ordinary links alone', () => {
    for (const href of [
      'https://example.com/src/app.ts#L4',
      'mailto:ada@example.com',
      '/admin/settings',
      '//example.com/a.ts',
      '#heading',
      'docs/guide.md#install',
      'search?q=a.ts',
      '',
      undefined,
    ]) {
      expect(parseFileLink(href)).toBeNull();
    }
  });

  it('never names a file outside the checkout', () => {
    expect(parseFileLink('../secrets.env')).toBeNull();
    expect(parseFileLink('src/../../etc/passwd')).toBeNull();
    expect(parseFileLink('src/%2e%2e/x')).toBeNull();
    expect(parseFileLink('src\\app.ts')).toBeNull();
    expect(parseFileLink('src/')).toBeNull();
  });
});

describe('fileLinkLabel', () => {
  it('prints the place the way an editor does', () => {
    expect(fileLinkLabel(parseFileLink('a/b.ts')!)).toBe('a/b.ts');
    expect(fileLinkLabel(parseFileLink('a/b.ts#L4')!)).toBe('a/b.ts:4');
    expect(fileLinkLabel(parseFileLink('a/b.ts#L4C2')!)).toBe('a/b.ts:4:2');
    expect(fileLinkLabel(parseFileLink('a/b.ts#L4-L9')!)).toBe('a/b.ts:4-9');
  });
});

describe('offsetOfPlace', () => {
  const text = 'one\ntwo words\nthree';
  it('finds the start of a line and a column in it', () => {
    expect(offsetOfPlace(text, 1, 1)).toBe(0);
    expect(offsetOfPlace(text, 2, 1)).toBe(4);
    expect(offsetOfPlace(text, 2, 5)).toBe(8);
  });
  it('stops at the end of a short line and of the text', () => {
    expect(offsetOfPlace(text, 1, 40)).toBe(3);
    expect(offsetOfPlace(text, 9, 1)).toBe(text.length);
  });
});
