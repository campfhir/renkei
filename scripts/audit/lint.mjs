#!/usr/bin/env node
/**
 * The audit's type-aware lint pass (eslint.typed.config.js), one package
 * at a time so no one type program holds the whole workspace, and its
 * findings as one table: rule by package, then every finding by rule.
 *
 * Not part of `pnpm lint` or CI. The web app's program wants about 8 GB.
 *
 *   node scripts/audit/lint.mjs [--out <dir>] [--only apps/web,packages/db]
 *   node scripts/audit/lint.mjs --summarize     # rebuild lint.md from the JSON already there
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const flag = (name) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : null;
};
const OUT = path.resolve(flag('--out') ?? path.join(ROOT, 'scripts/audit/out'));
const RAW = path.join(OUT, 'lint');
const only = flag('--only')?.split(',') ?? null;

const units = ['packages', 'apps']
  .flatMap((group) => readdirSync(path.join(ROOT, group)).map((name) => `${group}/${name}`))
  .filter((unit) => existsSync(path.join(ROOT, unit, 'tsconfig.json')))
  .filter((unit) => !only || only.includes(unit))
  .sort();

mkdirSync(RAW, { recursive: true });

if (!process.argv.includes('--summarize')) {
  for (const unit of units) {
    const started = Date.now();
    const run = spawnSync(
      path.join(ROOT, 'node_modules/.bin/eslint'),
      [
        '--no-config-lookup',
        '-c',
        'scripts/audit/eslint.typed.config.js',
        unit,
        '-f',
        'json',
        '-o',
        path.join(RAW, `${unit.replace('/', '_')}.json`),
      ],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=10240' },
      }
    );
    const seconds = Math.round((Date.now() - started) / 1000);
    // 0 is clean and 1 is "findings"; anything else is the linter itself failing.
    const state = run.status === 0 || run.status === 1 ? 'done' : `FAILED (${run.status})`;
    console.log(`${unit}: ${state} in ${seconds}s`);
    if (run.status !== 0 && run.status !== 1) console.error(run.stderr.slice(-2000));
  }
}

const findings = [];
const crashed = [];
for (const unit of units) {
  const file = path.join(RAW, `${unit.replace('/', '_')}.json`);
  if (!existsSync(file)) {
    crashed.push(unit);
    continue;
  }
  for (const result of JSON.parse(readFileSync(file, 'utf8'))) {
    for (const message of result.messages) {
      findings.push({
        unit,
        rule: message.ruleId ?? (message.fatal ? 'parse-error' : 'unknown'),
        file: path.relative(ROOT, result.filePath),
        line: message.line,
        message: message.message.replace(/\s+/g, ' '),
      });
    }
  }
}

findings.sort(
  (a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file) || a.line - b.line
);

const rules = [...new Set(findings.map((finding) => finding.rule))];
const md = ['# Type-aware lint', ''];
if (crashed.length) md.push(`No result for: ${crashed.join(', ')}.`, '');
md.push(`${findings.length} findings in ${units.length - crashed.length} packages.`, '');
md.push('| rule | findings | where most |', '| --- | ---: | --- |');
for (const rule of rules) {
  const mine = findings.filter((finding) => finding.rule === rule);
  const tally = {};
  for (const finding of mine) tally[finding.unit] = (tally[finding.unit] ?? 0) + 1;
  const most = Object.entries(tally)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 4)
    .map(([unit, count]) => `${unit} ${count}`)
    .join(', ');
  md.push(`| ${rule} | ${mine.length} | ${most} |`);
}
md.push('');
const LISTED = 80;
for (const rule of rules) {
  const mine = findings.filter((finding) => finding.rule === rule);
  md.push(`## ${rule} (${mine.length})`, '');
  for (const finding of mine.slice(0, LISTED))
    md.push(`- ${finding.file}:${finding.line} — ${finding.message.slice(0, 200)}`);
  if (mine.length > LISTED) md.push(`- … ${mine.length - LISTED} more in lint.json`);
  md.push('');
}

writeFileSync(path.join(OUT, 'lint.json'), `${JSON.stringify(findings, null, 1)}\n`);
writeFileSync(path.join(OUT, 'lint.md'), `${md.join('\n')}\n`);
console.log(`${findings.length} findings → ${path.relative(ROOT, path.join(OUT, 'lint.md'))}`);
