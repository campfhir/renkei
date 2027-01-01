#!/usr/bin/env node
/**
 * The code scanning gate: fails a change that adds a CodeQL finding, and
 * keeps the alerts on GitHub in step with the `codeql[…]` comments in the
 * source.
 *
 * The `codeql` job (.github/workflows/ci.yml) passes whatever it finds:
 * its work is the scan and the upload. GitHub's own "CodeQL" check is what
 * turns red on a new alert, and it is not a check the merge queue waits
 * for. So the job ends here: once the scan is uploaded, the open alerts on
 * the change's ref are held against the open alerts on its base branch,
 * and one that is only on the change, of a severity that blocks, fails
 * the job, which `checks` requires.
 *
 *   node scripts/code-scanning-gate.mjs check <ref> <base ref> [sarif dir]
 *     e.g. check refs/pull/12/merge refs/heads/main sarif-results
 *
 * A finding the code accepts is marked where it is, on the line before it,
 * with the reason above the marker:
 *
 *   // codeql[js/command-line-injection]
 *
 * The scan writes such a finding into its results as suppressed (the
 * job's queries include CodeQL's AlertSuppression). With the results'
 * directory given, `check` does not count a suppressed finding against the
 * change: the comment is in the diff, for its reviewer to accept or not.
 *
 *   node scripts/code-scanning-gate.mjs dismiss <ref> <sarif dir>
 *     e.g. dismiss refs/heads/main sarif-results
 *
 * Run on main, once the change has been reviewed and merged: an open
 * alert whose finding is suppressed in the source is dismissed, with a
 * comment saying so, and an alert this dismissed before whose comment has
 * since been taken out of the source is opened again. An alert a person
 * dismissed is never touched.
 *
 * Reads GITHUB_REPOSITORY and GITHUB_TOKEN (security-events: read for
 * `check`, write for `dismiss`). An alert dismissed on GitHub is not open
 * and does not block; one already open on the base is that branch's to
 * fix, not this change's. An answer that cannot be read fails: closed,
 * never open.
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = 'CodeQL';
/** A security finding at these levels blocks; so does any rule that is an error. */
const BLOCKING_SECURITY = new Set(['critical', 'high']);
/** What a dismissal made here says, and how it is told from a person's. */
export const DISMISSAL_COMMENT = 'Suppressed in the source by a codeql[…] comment.';

/** Whether an alert is one a change may not add. */
export function blocks(alert) {
  const rule = alert?.rule ?? {};
  return BLOCKING_SECURITY.has(rule.security_severity_level) || rule.severity === 'error';
}

/** A finding's place as one string: its rule, its file and its line. */
function placeKey(rule, file, line) {
  return `${rule}\n${file}\n${line}`;
}

/**
 * A file as the scan's results name it, as a plain path. The results give
 * a URI, so a route's `[param]` folder arrives as `%5Bparam%5D`, where an
 * alert gives the path as it is on disk.
 */
function pathOfUri(uri) {
  try {
    return decodeURIComponent(uri);
  } catch {
    return uri;
  }
}

/**
 * The findings a scan's results mark as suppressed in the source, as a set
 * of places. `sarif` is one parsed SARIF file.
 */
export function suppressedIn(sarif) {
  const places = new Set();
  for (const run of sarif?.runs ?? []) {
    for (const result of run.results ?? []) {
      if (!(result.suppressions ?? []).some((entry) => entry.kind === 'inSource')) continue;
      const where = result.locations?.[0]?.physicalLocation;
      const file = where?.artifactLocation?.uri;
      const line = where?.region?.startLine;
      if (result.ruleId && file && line) {
        places.add(placeKey(result.ruleId, pathOfUri(file), line));
      }
    }
  }
  return places;
}

/** Whether an alert, where it was last seen on the ref asked about, is suppressed. */
export function isSuppressed(alert, suppressed) {
  const where = alert?.most_recent_instance?.location;
  if (!alert?.rule?.id || !where?.path || !where.start_line) return false;
  return suppressed.has(placeKey(alert.rule.id, where.path, where.start_line));
}

/**
 * The blocking alerts open on the change and not on its base, by number,
 * less the ones suppressed in the change's source. An alert keeps its
 * number across refs, so the same finding on both is one alert.
 */
export function addedAlerts(onChange, onBase, suppressed = new Set()) {
  const known = new Set(onBase.map((alert) => alert.number));
  return onChange
    .filter(
      (alert) => blocks(alert) && !known.has(alert.number) && !isSuppressed(alert, suppressed)
    )
    .sort((a, b) => a.number - b.number);
}

/**
 * What `dismiss` does: the open alerts to dismiss (suppressed in the
 * source) and, of the alerts dismissed here before, the ones to open
 * again (their comment is gone from the source).
 */
export function dismissals(open, dismissed, suppressed) {
  return {
    dismiss: open.filter((alert) => isSuppressed(alert, suppressed)),
    reopen: dismissed.filter(
      (alert) => alert.dismissed_comment === DISMISSAL_COMMENT && !isSuppressed(alert, suppressed)
    ),
  };
}

/** One alert as a line a person can act on. */
export function describe(alert) {
  const rule = alert.rule ?? {};
  const where = alert.most_recent_instance?.location;
  const place = where?.path ? ` at ${where.path}:${where.start_line ?? '?'}` : '';
  const level = rule.security_severity_level ?? rule.severity ?? 'unrated';
  return `#${alert.number} [${level}] ${rule.description ?? rule.id ?? 'unnamed rule'}${place}`;
}

/** The suppressed places of every SARIF file in a directory. */
function suppressedUnder(directory) {
  const files = readdirSync(directory).filter((name) => name.endsWith('.sarif'));
  if (files.length === 0) throw new Error(`no scan results in ${directory}`);
  const places = new Set();
  for (const name of files) {
    const sarif = JSON.parse(readFileSync(path.join(directory, name), 'utf8'));
    for (const place of suppressedIn(sarif)) places.add(place);
  }
  return places;
}

function github(repository, token) {
  const call = async (method, route, body) => {
    const response = await fetch(`https://api.github.com/repos/${repository}/${route}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      throw new Error(`${method} ${route} answered ${response.status}: ${await response.text()}`);
    }
    return response.json();
  };
  return {
    /** Every alert of the tool on a ref in one state, a page at a time. */
    async alerts(ref, state) {
      const alerts = [];
      for (let page = 1; ; page += 1) {
        const query = new URLSearchParams({
          ref,
          state,
          tool_name: TOOL,
          per_page: '100',
          page: String(page),
        });
        const batch = await call('GET', `code-scanning/alerts?${query}`);
        if (!Array.isArray(batch)) throw new Error(`the alerts on ${ref} were not a list`);
        alerts.push(...batch);
        if (batch.length < 100) return alerts;
      }
    },
    update: (number, body) => call('PATCH', `code-scanning/alerts/${number}`, body),
  };
}

async function check(api, [ref, base, directory]) {
  if (!ref || !base) return usage();
  const suppressed = directory ? suppressedUnder(directory) : new Set();
  const [onChange, onBase] = await Promise.all([api.alerts(ref, 'open'), api.alerts(base, 'open')]);
  const added = addedAlerts(onChange, onBase, suppressed);
  console.log(
    `${onChange.length} open on ${ref}, ${onBase.length} open on ${base}, ${suppressed.size} suppressed in the source.`
  );
  if (added.length === 0) {
    console.log('This change adds no blocking code scanning alert.');
    return;
  }
  console.error(`This change adds ${added.length} code scanning alert(s) that block a merge:`);
  for (const alert of added) console.error(`  ${describe(alert)}`);
  console.error(
    'Fix them; or, for one the code accepts, say why above it and mark it `// codeql[<rule id>]` on the line before.'
  );
  process.exit(1);
}

async function dismiss(api, [ref, directory]) {
  if (!ref || !directory) return usage();
  const suppressed = suppressedUnder(directory);
  const [open, dismissed] = await Promise.all([
    api.alerts(ref, 'open'),
    api.alerts(ref, 'dismissed'),
  ]);
  const plan = dismissals(open, dismissed, suppressed);
  for (const alert of plan.dismiss) {
    await api.update(alert.number, {
      state: 'dismissed',
      dismissed_reason: "won't fix",
      dismissed_comment: DISMISSAL_COMMENT,
    });
    console.log(`Dismissed ${describe(alert)}: suppressed in the source.`);
  }
  for (const alert of plan.reopen) {
    await api.update(alert.number, { state: 'open' });
    console.log(`Opened ${describe(alert)} again: its comment is gone from the source.`);
  }
  console.log(`${plan.dismiss.length} dismissed, ${plan.reopen.length} opened again.`);
}

function usage() {
  console.error(
    'usage: GITHUB_REPOSITORY=… GITHUB_TOKEN=… code-scanning-gate.mjs check <ref> <base ref> [sarif dir] | dismiss <ref> <sarif dir>'
  );
  process.exit(2);
}

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repository || !token || (mode !== 'check' && mode !== 'dismiss')) return usage();
  const api = github(repository, token);
  await (mode === 'check' ? check(api, rest) : dismiss(api, rest));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`The code scanning gate could not decide: ${error.message}`);
    process.exit(1);
  });
}
