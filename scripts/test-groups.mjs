#!/usr/bin/env node
/**
 * The unit tests and type checks, in the groups CI runs side by side
 * (.github/workflows/ci.yml, `unit (<group>)`): what broke says which kind
 * of code it was in, and no one job holds all of it.
 *
 *   web       apps/web: the web app, its routes, its tools and its models
 *   db        packages/db: the data store, on the test Postgres
 *   vendors   the connectors to other companies' systems and their workers
 *   cli       apps/cli: the renkei command (Go)
 *   workers   the background workers: queue, agents, delegate, sandbox
 *   platform  every other package: the shared code they all build on
 *
 * A package not named below is platform's, so a new one is always in a
 * group. Every group runs on every change: a vendor's tools import the
 * platform, so a group skipped because "only vendor code changed" could
 * hide a break.
 *
 *   node scripts/test-groups.mjs <group> <script>   # typecheck | test
 *   node scripts/test-groups.mjs --list             # each package's group
 */

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

const NAMED = {
  web: ['apps/web'],
  db: ['packages/db'],
  cli: ['apps/cli'],
  workers: [
    'apps/worker',
    'apps/worker-agents',
    'apps/worker-delegate',
    'apps/worker-orchestrator',
    'apps/worker-sandbox',
  ],
  vendors: [
    'apps/worker-admanager',
    'apps/worker-fileshares',
    'apps/worker-mirth',
    'apps/worker-onbase',
    'packages/connector-admanager',
    'packages/connector-atlassian',
    'packages/connector-fabric',
    'packages/connector-fileshares',
    'packages/connector-microsoft',
    'packages/connector-mirth',
    'packages/connector-mistral-ocr',
    'packages/connector-onbase',
    'packages/connector-powerbi',
    'packages/connector-salesforce',
    'packages/connector-webex',
    'packages/connector-zoom',
    'packages/fileshares-client',
  ],
};

export const GROUPS = [...Object.keys(NAMED), 'platform'];

/** Every workspace package: its folder and its name. */
function workspacePackages() {
  const out = [];
  for (const parent of ['apps', 'packages', 'tools']) {
    for (const dir of readdirSync(path.join(ROOT, parent))) {
      const manifest = path.join(ROOT, parent, dir, 'package.json');
      if (!existsSync(manifest)) continue;
      out.push({ dir: `${parent}/${dir}`, name: JSON.parse(readFileSync(manifest, 'utf8')).name });
    }
  }
  return out;
}

/** The group a package's folder is in. */
export function groupOf(dir) {
  for (const [group, dirs] of Object.entries(NAMED)) if (dirs.includes(dir)) return group;
  return 'platform';
}

/** Folders named above with no package in them: a move that left its group behind. */
export function missingDirs() {
  const present = new Set(workspacePackages().map((pkg) => pkg.dir));
  return Object.values(NAMED)
    .flat()
    .filter((dir) => !present.has(dir));
}

/** The packages of one group. */
export function packagesOf(group) {
  return workspacePackages().filter((pkg) => groupOf(pkg.dir) === group);
}

function main(argv) {
  if (argv[0] === '--list') {
    for (const pkg of workspacePackages()) console.log(`${groupOf(pkg.dir).padEnd(9)} ${pkg.dir}`);
    return 0;
  }
  const [group, script] = argv;
  if (!GROUPS.includes(group) || !script) {
    console.error(`usage: test-groups.mjs <${GROUPS.join('|')}> <script> | --list`);
    return 2;
  }
  const filters = packagesOf(group).flatMap((pkg) => ['--filter', pkg.name]);
  const run = spawnSync('pnpm', ['-r', '--no-sort', '--if-present', ...filters, script], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  return run.status ?? 1;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));
