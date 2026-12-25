#!/usr/bin/env node
/**
 * The code scanning gate: fails a change that adds a CodeQL finding.
 *
 * The `codeql` job (.github/workflows/ci.yml) passes whatever it finds:
 * its work is the scan and the upload. GitHub's own "CodeQL" check is what
 * turns red on a new alert, and it is not a check the merge queue waits
 * for. So the job ends here: once the scan is uploaded, the open alerts on
 * the change's ref are held against the open alerts on its base branch,
 * and one that is only on the change, of a severity that blocks, fails
 * the job, which `checks` requires.
 *
 *   node scripts/code-scanning-gate.mjs <ref> <base ref>
 *     e.g. refs/pull/12/merge refs/heads/main
 *
 * Reads GITHUB_REPOSITORY and GITHUB_TOKEN (security-events: read). An
 * alert dismissed on GitHub is not open and does not block; one already
 * open on the base is that branch's to fix, not this change's. An answer
 * that cannot be read fails the gate: closed, never open.
 */

import { fileURLToPath } from 'node:url';

const TOOL = 'CodeQL';
/** A security finding at these levels blocks; so does any rule that is an error. */
const BLOCKING_SECURITY = new Set(['critical', 'high']);

/** Whether an alert is one a change may not add. */
export function blocks(alert) {
  const rule = alert?.rule ?? {};
  return BLOCKING_SECURITY.has(rule.security_severity_level) || rule.severity === 'error';
}

/**
 * The blocking alerts open on the change and not on its base, by number.
 * An alert keeps its number across refs, so the same finding on both is
 * one alert.
 */
export function addedAlerts(onChange, onBase) {
  const known = new Set(onBase.map((alert) => alert.number));
  return onChange
    .filter((alert) => blocks(alert) && !known.has(alert.number))
    .sort((a, b) => a.number - b.number);
}

/** One alert as a line a person can act on. */
export function describe(alert) {
  const rule = alert.rule ?? {};
  const where = alert.most_recent_instance?.location;
  const place = where?.path ? ` at ${where.path}:${where.start_line ?? '?'}` : '';
  const level = rule.security_severity_level ?? rule.severity ?? 'unrated';
  return `#${alert.number} [${level}] ${rule.description ?? rule.id ?? 'unnamed rule'}${place}`;
}

/** Every open alert of the tool on a ref, a page at a time. */
async function openAlerts(repository, token, ref) {
  const alerts = [];
  for (let page = 1; ; page += 1) {
    const url = new URL(`https://api.github.com/repos/${repository}/code-scanning/alerts`);
    url.search = new URLSearchParams({
      ref,
      state: 'open',
      tool_name: TOOL,
      per_page: '100',
      page: String(page),
    }).toString();
    const response = await fetch(url, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
      },
    });
    if (!response.ok) {
      throw new Error(`the alerts on ${ref} answered ${response.status}: ${await response.text()}`);
    }
    const batch = await response.json();
    if (!Array.isArray(batch)) throw new Error(`the alerts on ${ref} were not a list`);
    alerts.push(...batch);
    if (batch.length < 100) return alerts;
  }
}

async function main() {
  const [ref, base] = process.argv.slice(2);
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!ref || !base || !repository || !token) {
    console.error(
      'usage: GITHUB_REPOSITORY=… GITHUB_TOKEN=… code-scanning-gate.mjs <ref> <base ref>'
    );
    process.exit(2);
  }
  const [onChange, onBase] = await Promise.all([
    openAlerts(repository, token, ref),
    openAlerts(repository, token, base),
  ]);
  const added = addedAlerts(onChange, onBase);
  console.log(`${onChange.length} open on ${ref}, ${onBase.length} open on ${base}.`);
  if (added.length === 0) {
    console.log('This change adds no blocking code scanning alert.');
    return;
  }
  console.error(`This change adds ${added.length} code scanning alert(s) that block a merge:`);
  for (const alert of added) console.error(`  ${describe(alert)}`);
  console.error(
    'Fix them, or dismiss on GitHub the ones that are not real, and run the job again.'
  );
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`The code scanning gate could not decide: ${error.message}`);
    process.exit(1);
  });
}
