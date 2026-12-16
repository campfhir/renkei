import {
  CODE_ALIASES,
  canonicalLanguage,
  codeExtensions,
  fenceLanguage,
  grammarWord,
  guessPaneLanguage,
  languageFromClassName,
  languageExtensions,
  languageLabel,
  HIGHLIGHT_LIMIT,
} from './code-languages';

describe('fenceLanguage', () => {
  it('lower-cases the word and drops attribute or title suffixes', () => {
    expect(fenceLanguage('TypeScript')).toBe('typescript');
    expect(fenceLanguage('ts {1,3}')).toBe('ts');
    expect(fenceLanguage('js:src/app.js')).toBe('js');
    expect(fenceLanguage('  ')).toBeUndefined();
    expect(fenceLanguage(undefined)).toBeUndefined();
  });
});

describe('CODE_ALIASES', () => {
  it('names each alias once, for one grammar', () => {
    const seen = new Set<string>();
    for (const aliases of Object.values(CODE_ALIASES)) {
      for (const alias of aliases) {
        expect(seen.has(alias)).toBe(false);
        seen.add(alias);
      }
    }
  });

  it('sends the SQL dialects people type to the SQL grammar', () => {
    for (const word of ['postgres', 'psql', 'pgsql', 'mysql', 'tsql', 'sqlite']) {
      expect(canonicalLanguage(word)).toBe('sql');
    }
    expect(canonicalLanguage('env')).toBe('ini');
    expect(canonicalLanguage('ps1')).toBe('powershell');
    expect(canonicalLanguage('typescript')).toBe('typescript');
  });
});

describe('languageLabel', () => {
  it('gives the common languages their proper names', () => {
    expect(languageLabel('ts')).toBe('TypeScript');
    expect(languageLabel('typescript')).toBe('TypeScript');
    expect(languageLabel('js')).toBe('JavaScript');
    expect(languageLabel('yml')).toBe('YAML');
    expect(languageLabel('json')).toBe('JSON');
    expect(languageLabel('sql')).toBe('SQL');
    expect(languageLabel('sh')).toBe('Shell');
  });

  it('keeps a dialect’s own name where it has one', () => {
    expect(languageLabel('postgres')).toBe('PostgreSQL');
    expect(languageLabel('tsx')).toBe('TSX');
    expect(languageLabel('env')).toBe('.env');
    // why: `cfg` is an alias with no name of its own, so it reads as its
    // grammar.
    expect(languageLabel('cfg')).toBe('Config');
    expect(languageLabel('ndjson')).toBe('JSON Lines');
  });

  it('shows an unknown word as written, and nothing for an untagged fence', () => {
    expect(languageLabel('mumps')).toBe('mumps');
    expect(languageLabel(undefined)).toBeUndefined();
    expect(languageLabel('')).toBeUndefined();
  });
});

describe('languageFromClassName', () => {
  it('reads the language class the Markdown pipeline attaches', () => {
    expect(languageFromClassName('code language-sql')).toBe('sql');
    expect(languageFromClassName('language-ts')).toBe('ts');
    expect(languageFromClassName('code')).toBeUndefined();
    expect(languageFromClassName('language-')).toBeUndefined();
    expect(languageFromClassName(undefined)).toBeUndefined();
  });
});

describe('guessPaneLanguage', () => {
  it('calls a document JSON only when it parses as one', () => {
    expect(guessPaneLanguage('{"issues": []}')).toBe('json');
    expect(guessPaneLanguage('  [1, 2, 3]')).toBe('json');
    expect(guessPaneLanguage('{"issues": [')).toBeUndefined();
    expect(guessPaneLanguage('Found 2 issues:\n- OPS-41')).toBeUndefined();
    expect(guessPaneLanguage('')).toBeUndefined();
  });

  it('leaves a huge document plain', () => {
    const big = `[${'1,'.repeat(HIGHLIGHT_LIMIT / 2)}1]`;
    expect(guessPaneLanguage(big)).toBeUndefined();
  });
});

describe('languageExtensions', () => {
  it('draws a language named in full as its plain kind of file', () => {
    expect(languageExtensions('typescript')).toEqual(['ts', 'mts', 'cts']);
    expect(languageExtensions('python')).toEqual(['py', 'pyi', 'pyw']);
    expect(languageExtensions('yaml')).toEqual(['yaml', 'yml']);
  });

  it('takes a fence that names a kind of file as that kind alone', () => {
    expect(languageExtensions('tsx')).toEqual(['tsx']);
    expect(languageExtensions('ts')).toEqual(['ts', 'mts', 'cts']);
    expect(languageExtensions('yml')).toEqual(['yaml', 'yml']);
    expect(languageExtensions('html')).toEqual(['html', 'htm', 'xhtml']);
    expect(languageExtensions('py')).toEqual(['py', 'pyi', 'pyw']);
  });

  it('follows an alias to its language', () => {
    expect(languageExtensions('postgres')).toEqual(['sql']);
    expect(languageExtensions('PS1 {1,3}')).toEqual(['ps1', 'psm1']);
    expect(languageExtensions('env')).toEqual(['env']);
  });

  it('takes a word no language knows as an extension itself', () => {
    expect(languageExtensions('hl7')).toEqual(['hl7']);
  });

  it('has nothing for an untagged fence', () => {
    expect(languageExtensions(undefined)).toEqual([]);
    expect(languageExtensions('  ')).toEqual([]);
  });
});

describe('codeExtensions', () => {
  it('is a file’s own extension', () => {
    expect(codeExtensions({ path: 'src/db/Schema.SQL' })).toEqual(['sql']);
    expect(codeExtensions({ path: 'Dockerfile' })).toEqual(['dockerfile']);
  });

  it('is a language’s extensions', () => {
    expect(codeExtensions({ language: 'python' })).toEqual(['py', 'pyi', 'pyw']);
    expect(codeExtensions({ language: 'tsx' })).toEqual(['tsx']);
  });

  it('is nothing when there is no extension to name', () => {
    expect(codeExtensions({ language: undefined })).toEqual([]);
    expect(codeExtensions({ path: 'weird name.' })).toEqual([]);
  });
});

describe('grammarWord', () => {
  it('sends the words the highlighter does not know to the grammar that fits', () => {
    for (const word of ['postgres', 'psql', 'mysql', 'tsql', 'sqlite']) {
      expect(grammarWord(word)).toBe('sql');
    }
    expect(grammarWord('env')).toBe('dotenv');
    expect(grammarWord('containerfile')).toBe('docker');
    expect(grammarWord('Postgres {1,3}')).toBe('sql');
  });

  it('sends Monaco’s language ids that are spelled differently', () => {
    expect(grammarWord('pgsql')).toBe('sql');
    expect(grammarWord('protobuf')).toBe('proto');
    expect(grammarWord('restructuredtext')).toBe('rst');
  });

  it('leaves a word the highlighter knows, or nobody does, as it is', () => {
    expect(grammarWord('ts')).toBe('ts');
    expect(grammarWord('typescript')).toBe('typescript');
    expect(grammarWord('mumps')).toBe('mumps');
  });
});
