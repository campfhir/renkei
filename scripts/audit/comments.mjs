#!/usr/bin/env node
/**
 * Comments, counted and taken out.
 *
 *   node scripts/audit/comments.mjs                    # comments.md: how much, and where
 *   node scripts/audit/comments.mjs --strip <dir>      # rewrite a checkout at <dir> with none
 *   node scripts/audit/comments.mjs --sample <n>       # documented.json: n documented functions
 *   node scripts/audit/comments.mjs --prune            # delete what says nothing, in place
 *
 * `--strip` is for reading the code as code: point it at a git worktree,
 * never at the checkout you work in. It removes every comment from the
 * TypeScript there (tests included) and deletes the prose beside it
 * (Markdown, docs/, the changelog), so what is left says only what the
 * code says.
 *
 * `--prune` rewrites this checkout, and only where no judgement is needed:
 * a comment that repeats the line under it, a divider drawn in dashes, and
 * a path to a file that has moved (rewritten to where the file is now).
 * Migrations and the cleaner library's pasteable scripts are left alone.
 *
 * `--sample` picks documented functions the same way every run, spread
 * across packages, and writes each with its comment: the list to hold a
 * reading of the stripped code against.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '../..');
const flag = (name) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : null;
};
const OUT = path.resolve(flag('--out') ?? path.join(ROOT, 'scripts/audit/out'));
const stripInto = flag('--strip');
const sampleSize = Number(flag('--sample') ?? 0);
const prune = process.argv.includes('--prune');
const NEVER_PRUNED = /(^|\/)migrations\/|cleaner-library\//;
const base = stripInto ? path.resolve(stripInto) : ROOT;

if (stripInto && base === ROOT) {
  console.error('--strip rewrites files: give it a worktree, not this checkout');
  process.exit(2);
}

const tracked = execFileSync('git', ['ls-files'], {
  cwd: base,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
})
  .split('\n')
  .filter(Boolean)
  .sort();

const isSource = (file) => /^(apps|packages)\/.*\.tsx?$/.test(file) && !/\.d\.ts$/.test(file);
const isTest = (file) => /\.test\.tsx?$|(^|\/)e2e\//.test(file);
const unitOf = (file) => file.split('/').slice(0, 2).join('/');

function parse(file) {
  const text = readFileSync(path.join(base, file), 'utf8');
  const sf = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  return { text, sf };
}

/**
 * Every comment in a file, as ranges of its text. Found from the tokens
 * the parser made, so `//` inside a string, a regular expression or a
 * line of JSX text is never taken for one.
 */
function commentRanges(sf, text) {
  const found = new Map();
  const take = (ranges) => {
    for (const range of ranges ?? []) found.set(range.pos, range);
  };
  (function visit(node) {
    const children = node.getChildren(sf);
    if (children.length === 0) {
      if (node.kind === ts.SyntaxKind.JsxText) return;
      take(ts.getLeadingCommentRanges(text, node.getFullStart()));
      take(ts.getTrailingCommentRanges(text, node.getEnd()));
      return;
    }
    for (const child of children) visit(child);
  })(sf);
  return [...found.values()].sort((a, b) => a.pos - b.pos);
}

// ----------------------------------------------------------------- strip

if (stripInto) {
  let files = 0;
  let removed = 0;
  for (const file of tracked.filter(isSource)) {
    const { text, sf } = parse(file);
    const ranges = commentRanges(sf, text);
    if (ranges.length === 0) continue;
    let out = '';
    let at = 0;
    for (const range of ranges) {
      // A comment alone on its lines takes the lines with it.
      let start = range.pos;
      while (start > at && /[ \t]/.test(text[start - 1])) start -= 1;
      const ownLine = start === 0 || text[start - 1] === '\n';
      let end = range.end;
      if (ownLine) {
        while (end < text.length && /[ \t]/.test(text[end])) end += 1;
        if (text[end] === '\n') end += 1;
      } else ({ pos: start, end } = range);
      out += text.slice(at, start);
      at = end;
      removed += 1;
    }
    out += text.slice(at);
    // `{/* note */}` leaves `{}`: an empty JSX expression, which is nothing.
    out = out.replace(/\n{3,}/g, '\n\n');
    writeFileSync(path.join(base, file), out);
    files += 1;
  }
  const prose = tracked.filter(
    (file) =>
      /\.(md|mdx)$/i.test(file) ||
      file.startsWith('docs/') ||
      /(^|\/)changelog\.ts$/.test(file) ||
      /(^|\/)CHANGELOG/i.test(file)
  );
  for (const file of prose) rmSync(path.join(base, file), { force: true });
  console.log(
    `${removed} comments out of ${files} files; ${prose.length} prose files deleted, in ${base}`
  );
  process.exit(0);
}

// --------------------------------------------------------------- measure

function isFunctionLike(node) {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node)
  );
}

// A path a comment names is looked for as written, beside the file, in its
// package, and as the tail of any tracked path.
const tails = new Set();
const basenames = new Set();
for (const file of tracked) {
  const parts = file.split('/');
  basenames.add(parts[parts.length - 1]);
  for (let at = 0; at < parts.length; at += 1) tails.add(parts.slice(at).join('/'));
}
const PATH_IN_COMMENT =
  /(?<![\w@/.-])((?:[\w@()[\].-]+\/)*[\w@()[\].-]+\.(?:tsx?|mjs|cjs|jsx?|md|ya?ml|sh|sql|css))(?![\w/])/g;
const GENERATED =
  /^(next-env\.d\.ts|index\.html|package\.json|tsconfig\.json|sw\.js)$|\.next\/|node_modules|dist\//;

const count = (textIn, char) => textIn.split(char).length - 1;
const unwrapped = (named) =>
  named.startsWith('(') && count(named, '(') > count(named, ')') ? named.slice(1) : named;

function pathExists(file, named) {
  // `(see lib/x.ts)` is a parenthesis, `app/(app)/x.tsx` is a route group.
  const clean = unwrapped(named).replace(/^\.\//, '');
  if (GENERATED.test(clean) || /[*<>{}]|^\.[a-z]+$/.test(clean)) return true;
  if (!clean.includes('/')) return basenames.has(clean);
  if (clean.startsWith('../'))
    return tails.has(path.posix.normalize(path.posix.join(path.posix.dirname(file), clean)));
  return (
    tails.has(clean) ||
    tails.has(clean.replace(/^@\//, '')) ||
    tails.has(path.posix.normalize(path.posix.join(path.posix.dirname(file), clean)))
  );
}

const STOP = new Set(
  'a an the of for to in on by with and or is are be as at it its this that these those from into when which what whether if then each every any all one per not no'.split(
    ' '
  )
);
const stem = (word) =>
  word
    .toLowerCase()
    .replace(/(ies)$/, 'y')
    .replace(/(es|s|ed|ing)$/, '');
const wordsOf = (text) => (text.match(/[A-Za-z][a-z]+|[A-Z]+(?![a-z])/g) ?? []).map(stem);
const HISTORY =
  /\b(used to|previously|formerly|originally|before this change|the old (way|code|version|behaviou?r)|we now|until now|was (once|renamed|moved|removed)|has been (renamed|moved|removed)|got (renamed|moved|removed))\b/i;

const dividers = [];
const pruned = { files: 0, comments: 0, paths: 0 };

/** Where the one tracked file of that name is now, written the way the comment wrote paths. */
function movedTo(file, named) {
  const name = named.slice(named.lastIndexOf('/') + 1);
  const homes = tracked.filter((candidate) => candidate.endsWith(`/${name}`));
  if (homes.length !== 1) return null;
  const unit = `${unitOf(file)}/`;
  if (!named.includes('/')) return null;
  // `worker-agents/maintenance.ts` is a file that moved; `openai.ts/anthropic.ts` is two files.
  const at = homes[0].split('/');
  if (
    !named
      .split('/')
      .slice(0, -1)
      .every((folder) => at.includes(folder))
  )
    return null;
  return homes[0].startsWith(unit) && !/^(apps|packages)\//.test(named)
    ? homes[0].slice(unit.length)
    : homes[0];
}

const stale = [];
const restating = [];
const history = [];
const repeated = new Map();

const perFile = [];
const documented = [];
const blocks = [];

for (const file of tracked.filter(isSource)) {
  const { text, sf } = parse(file);
  const ranges = commentRanges(sf, text);
  const lineAt = (pos) => sf.getLineAndCharacterOfPosition(pos).line;
  const commentLines = new Set();
  const cuts = [];
  const moves = [];
  const ownLines = (range) =>
    /(^|\n)[ \t]*$/.test(text.slice(Math.max(0, range.pos - 200), range.pos)) &&
    /^[ \t]*(\n|$)/.test(text.slice(range.end, range.end + 200));
  // Not one line of a longer `//` comment: the lines beside it are code or blank.
  const standsAlone = (range) => {
    if (!ownLines(range)) return false;
    const beside = text.slice(0, range.pos).split('\n').slice(-2, -1)[0] ?? '';
    const below = text.slice(range.end).split('\n')[1] ?? '';
    return !beside.trim().startsWith('//') && !below.trim().startsWith('//');
  };
  let chars = 0;
  let directives = 0;
  for (const range of ranges) {
    const body = text.slice(range.pos, range.end);
    if (/eslint-|@ts-|prettier-ignore|istanbul|webpack[A-Z]|@vitest|@jest/.test(body))
      directives += 1;
    chars += body.length;
    if (!isTest(file)) {
      const line = lineAt(range.pos) + 1;
      const said = body
        .replace(/^\/\*+|\*\/$|^\/\/+/g, '')
        .replace(/^\s*\*+ ?|^\s*\/\/+ ?/gm, '')
        .replace(/\s+/g, ' ')
        .trim();
      for (const match of body.matchAll(PATH_IN_COMMENT)) {
        if (pathExists(file, match[1])) continue;
        const named = unwrapped(match[1]);
        const now = movedTo(file, named);
        stale.push({ file, line, named, now });
        if (now)
          moves.push({
            at: range.pos + match.index + (match[1].length - named.length),
            named,
            now,
          });
      }
      // A rule drawn across the file: dashes, with or without a word in it.
      const drawn = (said.match(/[─━—=\-]/g) ?? []).length;
      if (drawn >= 6 && drawn >= said.replace(/\s/g, '').length / 2 && !said.includes('eslint')) {
        dividers.push({ file, line, said: said.slice(0, 60) });
        if (ownLines(range)) cuts.push(range);
      }
      if (HISTORY.test(said)) history.push({ file, line, said: said.slice(0, 160) });
      if (said.length >= 90) {
        const places = repeated.get(said) ?? [];
        places.push({ file, line });
        repeated.set(said, places);
      }
      // A short comment whose every word is already in the line under it.
      const under =
        text
          .slice(range.end)
          .split('\n')
          .find((next) => next.trim() !== '') ?? '';
      const mine = wordsOf(said).filter((word) => !STOP.has(word));
      const theirs = new Set(wordsOf(under));
      if (
        mine.length >= 1 &&
        mine.length <= 7 &&
        !/eslint-|@ts-|prettier/.test(body) &&
        !/["'`\d]/.test(said) &&
        standsAlone(range) &&
        mine.every((word) => theirs.has(word))
      ) {
        restating.push({ file, line, said, under: under.trim().slice(0, 90) });
        if (!cuts.includes(range)) cuts.push(range);
      }
    }
    for (let line = lineAt(range.pos); line <= lineAt(range.end); line += 1) commentLines.add(line);
  }
  // Runs of comment lines with nothing between them read as one block.
  const sorted = [...commentLines].sort((a, b) => a - b);
  for (let at = 0; at < sorted.length;) {
    let end = at;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end += 1;
    if (end - at + 1 >= 12) blocks.push({ file, line: sorted[at] + 1, lines: end - at + 1 });
    at = end + 1;
  }
  const lines = text.split('\n');
  const blank = lines.filter((line) => line.trim() === '').length;
  let codeLines = 0;
  const codeText = (() => {
    let out = '';
    let at = 0;
    for (const range of ranges) {
      out += text.slice(at, range.pos);
      at = range.end;
    }
    return out + text.slice(at);
  })();
  codeLines = codeText.split('\n').filter((line) => line.trim() !== '').length;
  perFile.push({
    file,
    test: isTest(file),
    lines: lines.length,
    blank,
    code: codeLines,
    comment: commentLines.size,
    comments: ranges.length,
    chars,
    directives,
  });

  if (prune && !isTest(file) && !NEVER_PRUNED.test(file) && cuts.length + moves.length > 0) {
    const edits = [
      ...cuts.map((range) => {
        // A comment alone on its lines takes the lines with it.
        let start = range.pos;
        let end = range.end;
        // In JSX a comment sits in braces of its own, which go with it.
        if (text[start - 1] === '{' && text[end] === '}') {
          start -= 1;
          end += 1;
        }
        while (start > 0 && /[ \t]/.test(text[start - 1])) start -= 1;
        const ownLine = start === 0 || text[start - 1] === '\n';
        if (ownLine) {
          while (end < text.length && /[ \t]/.test(text[end])) end += 1;
          if (text[end] === '\n') end += 1;
        } else ({ pos: start, end } = range);
        return { start, end, put: '' };
      }),
      ...moves
        .filter((move) => !cuts.some((range) => move.at >= range.pos && move.at < range.end))
        .map((move) => ({ start: move.at, end: move.at + move.named.length, put: move.now })),
    ].sort((a, b) => b.start - a.start);
    let out = text;
    for (const edit of edits) out = out.slice(0, edit.start) + edit.put + out.slice(edit.end);
    writeFileSync(path.join(base, file), out);
    pruned.files += 1;
    pruned.comments += cuts.length;
    pruned.paths += edits.length - cuts.length;
  }

  if (isTest(file)) continue;
  (function visit(node) {
    if (isFunctionLike(node) && node.body) {
      // The comment sits on the statement that holds the function.
      let holder = node;
      while (
        holder.parent &&
        (ts.isVariableDeclaration(holder.parent) ||
          ts.isVariableDeclarationList(holder.parent) ||
          ts.isVariableStatement(holder.parent) ||
          ts.isExportAssignment(holder.parent))
      )
        holder = holder.parent;
      const leading = ts.getLeadingCommentRanges(text, holder.getFullStart()) ?? [];
      const doc = leading
        .map((range) => text.slice(range.pos, range.end))
        .filter((body) => !/eslint-|@ts-|prettier-ignore/.test(body))
        .join('\n');
      const name =
        node.name && ts.isIdentifier(node.name)
          ? node.name.text
          : ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)
            ? node.parent.name.text
            : null;
      const exported =
        ts.canHaveModifiers(holder) &&
        ts.getModifiers(holder)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (name && doc) {
        const bodyLines = lineAt(node.getEnd()) - lineAt(node.getStart(sf)) + 1;
        documented.push({
          file,
          name,
          line: lineAt(node.getStart(sf)) + 1,
          exported: Boolean(exported),
          bodyLines,
          docLines: doc.split('\n').length,
          doc,
        });
      }
    }
    ts.forEachChild(node, visit);
  })(sf);
}

const source = perFile.filter((entry) => !entry.test);
const sum = (list, key) => list.reduce((total, entry) => total + entry[key], 0);
const pct = (part, whole) => (whole ? `${Math.round((100 * part) / whole)}%` : '—');

const units = new Map();
for (const entry of source) {
  const unit = units.get(unitOf(entry.file)) ?? { code: 0, comment: 0, files: 0 };
  unit.code += entry.code;
  unit.comment += entry.comment;
  unit.files += 1;
  units.set(unitOf(entry.file), unit);
}

const longerDoc = documented
  .filter((entry) => entry.docLines > entry.bodyLines && entry.docLines >= 6)
  .sort(
    (a, b) =>
      b.docLines - b.bodyLines - (a.docLines - a.bodyLines) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line
  );

const md = [];
md.push('# Comments', '');
md.push(
  `Source (tests aside): ${sum(source, 'code')} lines of code, ${sum(source, 'comment')} lines of comment in ${sum(source, 'comments')} comments: ${pct(sum(source, 'comment'), sum(source, 'code') + sum(source, 'comment'))} of what is written.`,
  '',
  `Tests and e2e: ${sum(
    perFile.filter((e) => e.test),
    'code'
  )} lines of code, ${sum(
    perFile.filter((e) => e.test),
    'comment'
  )} of comment.`,
  '',
  `Directives among the source comments (eslint, @ts-, prettier): ${sum(source, 'directives')}.`,
  '',
  `Functions with a comment above them: ${documented.length}; with a comment longer than the function: ${longerDoc.length}.`,
  ''
);
md.push(
  '## By package',
  '',
  '| package | code | comment | share |',
  '| --- | ---: | ---: | ---: |'
);
for (const [unit, tally] of [...units.entries()].sort(
  (a, b) => b[1].comment - a[1].comment || a[0].localeCompare(b[0])
))
  md.push(
    `| ${unit} | ${tally.code} | ${tally.comment} | ${pct(tally.comment, tally.code + tally.comment)} |`
  );
md.push('', '## Files with more comment than code (40 lines of comment or more)', '');
for (const entry of source
  .filter((item) => item.comment > item.code && item.comment >= 40)
  .sort((a, b) => b.comment - a.comment || a.file.localeCompare(b.file))
  .slice(0, 60))
  md.push(`- ${entry.file} — ${entry.comment} comment, ${entry.code} code`);
md.push('', '## Longest comment blocks', '');
for (const block of blocks
  .filter((item) => !isTest(item.file))
  .sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file) || a.line - b.line)
  .slice(0, 60))
  md.push(`- ${block.file}:${block.line} — ${block.lines} lines`);
md.push('', '## Comments longer than the function under them', '');
for (const entry of longerDoc.slice(0, 80))
  md.push(
    `- ${entry.file}:${entry.line} — \`${entry.name}\`: ${entry.docLines} lines of comment over ${entry.bodyLines} of function`
  );
md.push('');

const sameText = [...repeated.entries()]
  .filter(([, places]) => new Set(places.map((place) => place.file)).size >= 3)
  .sort(
    (a, b) => b[1].length * b[0].length - a[1].length * a[0].length || a[0].localeCompare(b[0])
  );
md.push(`## Comments that name a file that is not there (${stale.length})`, '');
for (const entry of stale.slice(0, 150))
  md.push(`- ${entry.file}:${entry.line} — \`${entry.named}\``);
md.push('', `## Dividers drawn in dashes (${dividers.length})`, '');
for (const entry of dividers.slice(0, 40))
  md.push(`- ${entry.file}:${entry.line} — "${entry.said}"`);
md.push('', `## Comments that say what the next line already says (${restating.length})`, '');
for (const entry of restating.slice(0, 80))
  md.push(`- ${entry.file}:${entry.line} — "${entry.said}" over \`${entry.under}\``);
md.push('', `## The same comment in three or more files (${sameText.length})`, '');
for (const [said, places] of sameText.slice(0, 40))
  md.push(
    `- ×${places.length}: "${said.slice(0, 150)}" — ${places
      .slice(0, 4)
      .map((place) => `${place.file}:${place.line}`)
      .join(', ')}`
  );
md.push('', `## Comments that tell the code's history (${history.length})`, '');
for (const entry of history.slice(0, 80)) md.push(`- ${entry.file}:${entry.line} — ${entry.said}`);
md.push('');
writeFileSync(
  path.join(OUT, 'comments.json'),
  `${JSON.stringify({ stale, restating, history, repeated: sameText.map(([said, places]) => ({ said, places })) }, null, 1)}\n`
);

mkdirSync(OUT, { recursive: true });
writeFileSync(path.join(OUT, 'comments.md'), `${md.join('\n')}\n`);
console.log(
  `${sum(source, 'comment')} comment lines to ${sum(source, 'code')} of code → ${path.relative(ROOT, path.join(OUT, 'comments.md'))}`
);

if (prune)
  console.log(
    `pruned ${pruned.comments} comments and rewrote ${pruned.paths} paths in ${pruned.files} files`
  );

if (sampleSize > 0) {
  // Exported, documented in a few lines or more, with a body worth reading;
  // ordered by a hash of where each is, and no more than a few per package.
  const order = (entry) => createHash('sha1').update(`${entry.file}#${entry.name}`).digest('hex');
  const taken = new Map();
  const sample = [];
  for (const entry of documented
    .filter(
      (item) => item.exported && item.docLines >= 4 && item.bodyLines >= 12 && item.bodyLines <= 150
    )
    .sort((a, b) => order(a).localeCompare(order(b)))) {
    const unit = unitOf(entry.file);
    const limit = unit === 'apps/web' ? Math.ceil(sampleSize / 2) : 3;
    if ((taken.get(unit) ?? 0) >= limit) continue;
    taken.set(unit, (taken.get(unit) ?? 0) + 1);
    sample.push(entry);
    if (sample.length >= sampleSize) break;
  }
  sample.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  writeFileSync(path.join(OUT, 'documented.json'), `${JSON.stringify(sample, null, 1)}\n`);
  writeFileSync(
    path.join(OUT, 'documented-names.md'),
    `${sample.map((entry) => `- \`${entry.name}\` in ${entry.file}`).join('\n')}\n`
  );
  console.log(`${sample.length} documented functions → documented.json, documented-names.md`);
}
