#!/usr/bin/env node
/**
 * Writes comment-tags-baseline.json: for every linted file, how many of its
 * comments have no tag today. The comment-tags rule lets a file keep that
 * many and no more.
 *
 *   node scripts/eslint-rules/comment-tags-baseline.mjs
 *
 * Run it after tagging or deleting comments, to lower the numbers; a run
 * that would raise a file's number, or add a file, is refused unless
 * `--allow-more` says the new comments are meant to stay untagged.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const target = path.join(root, 'scripts/eslint-rules/comment-tags-baseline.json');
const before = existsSync(target) ? JSON.parse(readFileSync(target, 'utf8')) : null;

process.env.COMMENT_TAGS_BASELINE = 'none';
const eslint = new ESLint({
  cwd: root,
  ruleFilter: ({ ruleId }) => ruleId === 'renkei/comment-tags',
});
const results = await eslint.lintFiles(['.']);

const counts = {};
for (const result of results) {
  const count = result.messages.filter(
    (message) => message.ruleId === 'renkei/comment-tags'
  ).length;
  if (count > 0) counts[path.relative(root, result.filePath).replaceAll('\\', '/')] = count;
}
const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)));

if (before && !process.argv.includes('--allow-more')) {
  const grew = Object.entries(sorted).filter(([file, count]) => count > (before[file] ?? 0));
  if (grew.length > 0) {
    for (const [file, count] of grew)
      console.error(`${file}: ${count} untagged comments, ${before[file] ?? 0} allowed`);
    console.error('The baseline only goes down; nothing was written.');
    process.exit(1);
  }
}

writeFileSync(target, `${JSON.stringify(sorted, null, 2)}\n`);
const total = Object.values(sorted).reduce((sum, count) => sum + count, 0);
console.log(`${total} untagged comments in ${Object.keys(sorted).length} files`);
