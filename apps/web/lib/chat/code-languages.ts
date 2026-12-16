/**
 * why: pure data, so the chat's Markdown renderer, the tool-call panes and a
 * unit test can all share it without pulling the highlighter in.
 * lib/code-highlight/highlighter.ts is the half that loads grammars.
 *
 * why: the highlighter already knows the common short forms (`ts`, `js`, `yml`,
 * `sh`, `jsonc`, `html`). What people type at a fence goes further (`postgres`,
 * `psql`, `mysql` for a query, `env` for a dotenv file), and a word the
 * highlighter has never heard of leaves the block plain.
 */

import { codeExtensionOf } from '@renkei/user-prefs/prefs';

/**
 * invariant: keyed by language. The values are the other words a fence may use
 * for it, for its label and its extensions.
 */
export const CODE_ALIASES: Readonly<Record<string, readonly string[]>> = {
  sql: [
    'postgres',
    'postgresql',
    'pgsql',
    'psql',
    'plpgsql',
    'mysql',
    'mariadb',
    'sqlite',
    'tsql',
    'mssql',
    'plsql',
    'oracle',
  ],
  javascript: ['node', 'es6', 'rhino'],
  json: ['jsonl', 'ndjson'],
  yaml: ['yml'],
  ini: ['env', 'dotenv', 'cfg'],
  xml: ['htm', 'xsl', 'xslt', 'xsd', 'wsdl'],
  plaintext: ['plain', 'log', 'logs', 'output'],
  markdown: ['mdx'],
  dockerfile: ['containerfile'],
  powershell: ['ps1', 'pwsh', 'ps'],
  makefile: ['mk'],
};

/**
 * invariant: keyed by the word in the fence first (so `postgres` reads
 * PostgreSQL, `tsx` reads TSX), then by the grammar it resolves to. A word in
 * neither table is shown as written.
 */
const LABELS: Readonly<Record<string, string>> = {
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  json: 'JSON',
  yaml: 'YAML',
  sql: 'SQL',
  bash: 'Bash',
  shell: 'Shell',
  xml: 'XML',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  markdown: 'Markdown',
  diff: 'Diff',
  ini: 'INI',
  dockerfile: 'Dockerfile',
  powershell: 'PowerShell',
  http: 'HTTP',
  properties: 'Properties',
  protobuf: 'Protobuf',
  nginx: 'nginx',
  groovy: 'Groovy',
  python: 'Python',
  'python-repl': 'Python',
  go: 'Go',
  rust: 'Rust',
  java: 'Java',
  kotlin: 'Kotlin',
  csharp: 'C#',
  c: 'C',
  cpp: 'C++',
  ruby: 'Ruby',
  php: 'PHP',
  'php-template': 'PHP',
  swift: 'Swift',
  graphql: 'GraphQL',
  makefile: 'Makefile',
  lua: 'Lua',
  perl: 'Perl',
  r: 'R',
  objectivec: 'Objective-C',
  vbnet: 'VB.NET',
  wasm: 'WebAssembly',
  arduino: 'Arduino',
  plaintext: 'Text',

  ts: 'TypeScript',
  tsx: 'TSX',
  mts: 'TypeScript',
  cts: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JSX',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  node: 'Node.js',
  jsonc: 'JSONC',
  json5: 'JSON5',
  jsonl: 'JSON Lines',
  ndjson: 'JSON Lines',
  yml: 'YAML',
  postgres: 'PostgreSQL',
  postgresql: 'PostgreSQL',
  pgsql: 'PostgreSQL',
  psql: 'PostgreSQL',
  plpgsql: 'PL/pgSQL',
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  sqlite: 'SQLite',
  tsql: 'T-SQL',
  mssql: 'T-SQL',
  plsql: 'PL/SQL',
  oracle: 'PL/SQL',
  sh: 'Shell',
  zsh: 'zsh',
  console: 'Console',
  shellsession: 'Console',
  html: 'HTML',
  htm: 'HTML',
  svg: 'SVG',
  xhtml: 'XHTML',
  xsl: 'XSLT',
  xslt: 'XSLT',
  xsd: 'XSD',
  wsdl: 'WSDL',
  env: '.env',
  dotenv: '.env',
  toml: 'TOML',
  cfg: 'Config',
  ps1: 'PowerShell',
  pwsh: 'PowerShell',
  ps: 'PowerShell',
  py: 'Python',
  gql: 'GraphQL',
  cs: 'C#',
  rs: 'Rust',
  rb: 'Ruby',
  kt: 'Kotlin',
  golang: 'Go',
  md: 'Markdown',
  mdx: 'MDX',
  patch: 'Patch',
  txt: 'Text',
  text: 'Text',
  plain: 'Text',
  log: 'Log',
  logs: 'Log',
  output: 'Output',
  docker: 'Dockerfile',
  containerfile: 'Containerfile',
  proto: 'Protobuf',
  hl7: 'HL7',
  jql: 'JQL',
  csv: 'CSV',
};

/**
 * why: a fenced block has a language word and no file, so it is drawn as a file
 * of these extensions would be, for the code themes' rules by extension
 * (@renkei/user-prefs' code-themes.ts).
 *
 * invariant: keyed by grammar. Each inner list is one kind of file under
 * several spellings (`yaml` and `yml`). A language with more than one kind
 * lists the plain one first, and a fence that names a kind (`tsx`) is that kind
 * alone.
 */
const LANGUAGE_EXTENSIONS: Readonly<Record<string, readonly (readonly string[])[]>> = {
  typescript: [['ts', 'mts', 'cts'], ['tsx']],
  javascript: [['js', 'mjs', 'cjs'], ['jsx']],
  json: [['json'], ['jsonc'], ['json5'], ['jsonl', 'ndjson']],
  yaml: [['yaml', 'yml']],
  sql: [['sql']],
  bash: [['sh', 'bash'], ['zsh']],
  shell: [['sh']],
  xml: [['xml'], ['html', 'htm', 'xhtml'], ['svg'], ['xsl', 'xslt'], ['xsd'], ['wsdl']],
  css: [['css']],
  scss: [['scss']],
  less: [['less']],
  markdown: [['md', 'markdown'], ['mdx']],
  diff: [['diff', 'patch']],
  ini: [['ini'], ['env'], ['cfg'], ['toml']],
  dockerfile: [['dockerfile']],
  powershell: [['ps1', 'psm1']],
  properties: [['properties']],
  protobuf: [['proto']],
  groovy: [['groovy', 'gradle']],
  python: [['py', 'pyi', 'pyw']],
  go: [['go']],
  rust: [['rs']],
  java: [['java']],
  kotlin: [['kt', 'kts']],
  csharp: [['cs']],
  c: [['c', 'h']],
  cpp: [['cpp', 'cc', 'cxx', 'hpp']],
  ruby: [['rb']],
  php: [['php']],
  swift: [['swift']],
  graphql: [['graphql', 'gql']],
  makefile: [['makefile', 'mk']],
  lua: [['lua']],
  perl: [['pl', 'pm']],
  r: [['r']],
  objectivec: [['m', 'mm']],
  vbnet: [['vb']],
};

/** invariant: only the short fence words the highlighter knows and CODE_ALIASES does not. */
const SHORT_FORMS: Readonly<Record<string, string>> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsonc: 'json',
  json5: 'json',
  sh: 'bash',
  zsh: 'bash',
  html: 'xml',
  xhtml: 'xml',
  svg: 'xml',
  toml: 'ini',
  md: 'markdown',
  py: 'python',
  golang: 'go',
  rs: 'rust',
  kt: 'kotlin',
  cs: 'csharp',
  rb: 'ruby',
  gql: 'graphql',
  'c++': 'cpp',
  h: 'c',
  hpp: 'cpp',
  pl: 'perl',
  vb: 'vbnet',
  'objective-c': 'objectivec',
  objc: 'objectivec',
  proto: 'protobuf',
  patch: 'diff',
};

/**
 * example: a word that names a kind of file (`tsx`, `yml`) gives that kind;
 * `typescript` gives its plain kind, `ts mts cts`.
 *
 * invariant: a word no language here knows is taken as an extension itself, so
 * a rule for `.hl7` still reaches a block fenced `hl7`. An untagged fence has
 * none.
 */
export function languageExtensions(word: string | null | undefined): string[] {
  const name = fenceLanguage(word);
  if (!name) return [];
  const aliased = canonicalLanguage(name);
  const kinds = LANGUAGE_EXTENSIONS[SHORT_FORMS[name] ?? SHORT_FORMS[aliased] ?? aliased];
  if (!kinds) return /^[a-z0-9][a-z0-9_+-]{0,15}$/.test(name) ? [name] : [];
  return [...(kinds.find((kind) => kind.includes(name)) ?? kinds[0])];
}

export function codeExtensions(
  source: { path: string } | { language: string | null | undefined }
): string[] {
  if (!('path' in source)) return languageExtensions(source.language);
  const extension = codeExtensionOf(source.path);
  return extension === null ? [] : [extension];
}

/**
 * invariant: only words the highlighter does not know by itself: what people
 * type at a fence (`postgres`, `env`, `containerfile`) and the Monaco language
 * ids that are spelled differently there. The highlighter's own names and short
 * forms (`ts`, `py`, `yml`, `sh`, `dockerfile`) need no entry.
 */
const GRAMMAR_WORDS: Readonly<Record<string, string>> = {
  postgres: 'sql',
  postgresql: 'sql',
  pgsql: 'sql',
  psql: 'sql',
  plpgsql: 'sql',
  mysql: 'sql',
  mariadb: 'sql',
  sqlite: 'sql',
  tsql: 'sql',
  mssql: 'sql',
  oracle: 'plsql',
  node: 'javascript',
  es6: 'javascript',
  rhino: 'javascript',
  ndjson: 'jsonl',
  env: 'dotenv',
  cfg: 'ini',
  properties: 'ini',
  htm: 'html',
  xhtml: 'html',
  svg: 'xml',
  xslt: 'xsl',
  xsd: 'xml',
  wsdl: 'xml',
  logs: 'log',
  containerfile: 'docker',
  pwsh: 'powershell',
  mk: 'make',
  golang: 'go',
  objectivec: 'objective-c',
  vbnet: 'vb',
  dos: 'bat',
  protobuf: 'proto',
  'python-repl': 'python',
  restructuredtext: 'rst',
};

export function grammarWord(word: string): string {
  const name = fenceLanguage(word) ?? '';
  return GRAMMAR_WORDS[name] ?? name;
}

export function fenceLanguage(word: string | null | undefined): string | undefined {
  if (!word) return undefined;
  const bare = word
    .trim()
    .toLowerCase()
    .split(/[\s{:,]/)[0];
  return bare ? bare : undefined;
}

export function languageLabel(word: string | null | undefined): string | undefined {
  const name = fenceLanguage(word);
  if (!name) return undefined;
  return LABELS[name] ?? LABELS[canonicalLanguage(name)] ?? name;
}

export function canonicalLanguage(name: string): string {
  for (const [grammar, aliases] of Object.entries(CODE_ALIASES)) {
    if (aliases.includes(name)) return grammar;
  }
  return name;
}

export function languageFromClassName(className: string | null | undefined): string | undefined {
  if (!className) return undefined;
  for (const token of className.split(/\s+/)) {
    if (token.startsWith('language-') && token.length > 'language-'.length) {
      return token.slice('language-'.length);
    }
  }
  return undefined;
}

/**
 * why: past this many characters a pane is shown plain; colouring it would cost
 * more than it shows.
 */
export const HIGHLIGHT_LIMIT = 100_000;

/**
 * why: a tool result is coloured only when it plainly is JSON. Most tools
 * answer with it, and a document that parses is safe to call one. Anything else
 * (prose, a log, a table of text) stays as it is: a guess that colours the
 * wrong thing is worse than none.
 */
export function guessPaneLanguage(text: string): 'json' | undefined {
  if (text.length > HIGHLIGHT_LIMIT) return undefined;
  const first = text.trimStart()[0];
  if (first !== '{' && first !== '[') return undefined;
  try {
    JSON.parse(text);
    return 'json';
  } catch {
    return undefined;
  }
}
