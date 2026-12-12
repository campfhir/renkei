#!/usr/bin/env node
/**
 * The Postgres the tests run on: one server, its data on a RAM disk and
 * every durability setting off (fsync, synchronous_commit,
 * full_page_writes), because a test database is thrown away and nothing it
 * holds is worth a write to disk.
 *
 *   node scripts/test-db.mjs up      start it (or say it is already up)
 *   node scripts/test-db.mjs down    stop it and drop its data
 *   node scripts/test-db.mjs url     print the admin URL the tests use
 *
 * It runs the pgvector image with its data directory on a tmpfs where
 * Docker answers, and otherwise the Postgres 16 binaries on this machine
 * (pgvector installed beside them) with the data directory in /dev/shm.
 * CI and a laptop use the same script.
 *
 * The tests reach it at TEST_DATABASE_URL (default below). Each Jest run
 * migrates one template database (packages/db/src/testing/template.ts),
 * and each test file gets its own copy of it: see packages/db/src/testing/.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import net from 'node:net';

export const TEST_DATABASE_PORT = Number(process.env.TEST_DATABASE_PORT ?? 54329);
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  `postgres://renkei:renkei@127.0.0.1:${TEST_DATABASE_PORT}/postgres`;

const IMAGE =
  'pgvector/pgvector:pg16@sha256:7b822b0aac60967beb1ea5e576b8602c94c300a157d187f385ae3e0da199b90a';
const CONTAINER = 'renkei-test-db';
const SHM_DIR = '/dev/shm/renkei-test-db';
const PG_BIN = process.env.PG_BIN ?? '/usr/lib/postgresql/16/bin';

// Durability off, and room for every worker's pool at once.
const SETTINGS = [
  'fsync=off',
  'synchronous_commit=off',
  'full_page_writes=off',
  'max_connections=500',
  'shared_buffers=256MB',
];

function listening(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

function dockerAnswers() {
  return spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;
}

function ready() {
  // pg_isready is in the client package wherever psql is; inside the
  // container otherwise.
  const local = spawnSync(
    'pg_isready',
    ['-h', '127.0.0.1', '-p', String(TEST_DATABASE_PORT), '-U', 'renkei'],
    { stdio: 'ignore' }
  );
  if (!local.error) return local.status === 0;
  // No client here: ask inside the container, over TCP, so the image's
  // first-boot server (socket only) does not count as up.
  const inside = spawnSync(
    'docker',
    ['exec', CONTAINER, 'pg_isready', '-h', '127.0.0.1', '-U', 'renkei'],
    { stdio: 'ignore' }
  );
  return inside.status === 0;
}

async function waitReady() {
  for (let i = 0; i < 120; i++) {
    if (ready()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the test database did not answer on port ${TEST_DATABASE_PORT} in 30s`);
}

function startDocker() {
  spawnSync('docker', ['rm', '-f', CONTAINER], { stdio: 'ignore' });
  execFileSync(
    'docker',
    [
      'run',
      '-d',
      '--name',
      CONTAINER,
      '--tmpfs',
      '/var/lib/postgresql/data:rw',
      '--shm-size',
      '512m',
      '-p',
      `${TEST_DATABASE_PORT}:5432`,
      '-e',
      'POSTGRES_USER=renkei',
      '-e',
      'POSTGRES_PASSWORD=renkei',
      '-e',
      'POSTGRES_DB=postgres',
      IMAGE,
      ...SETTINGS.flatMap((s) => ['-c', s]),
    ],
    { stdio: 'inherit' }
  );
}

function startLocal() {
  if (!existsSync(`${PG_BIN}/initdb`)) {
    throw new Error(
      `neither Docker nor Postgres binaries (${PG_BIN}) are available to run the test database`
    );
  }
  rmSync(SHM_DIR, { recursive: true, force: true });
  mkdirSync(SHM_DIR, { recursive: true });
  // initdb and the server refuse to run as root; run them as postgres then.
  const asUser = process.getuid?.() === 0 ? ['runuser', '-u', 'postgres', '--'] : [];
  if (asUser.length) execFileSync('chown', ['postgres', SHM_DIR]);
  const run = (cmd, args) => {
    const [bin, ...rest] = asUser.length ? [...asUser, cmd, ...args] : [cmd, ...args];
    execFileSync(bin, rest, { stdio: ['ignore', 'ignore', 'inherit'] });
  };
  run(`${PG_BIN}/initdb`, [
    '-D',
    `${SHM_DIR}/data`,
    '-U',
    'renkei',
    '--auth=trust',
    '--locale-provider=icu',
    '--icu-locale=en-US',
    '--locale=C.UTF-8',
  ]);
  const options = [
    `-p ${TEST_DATABASE_PORT}`,
    `-k ${SHM_DIR}`,
    '-h 127.0.0.1',
    ...SETTINGS.map((s) => `-c ${s}`),
  ].join(' ');
  run(`${PG_BIN}/pg_ctl`, [
    '-D',
    `${SHM_DIR}/data`,
    '-l',
    `${SHM_DIR}/log`,
    '-o',
    options,
    'start',
  ]);
}

async function up() {
  if (await listening(TEST_DATABASE_PORT)) {
    await waitReady();
    console.log(`test database already up at ${TEST_DATABASE_URL}`);
    return;
  }
  if (dockerAnswers() && !process.env.TEST_DATABASE_LOCAL) {
    try {
      startDocker();
    } catch {
      // A registry that refuses the pull (rate limits) is not worth failing on
      // where the binaries are here.
      console.warn('docker could not start the test database; trying local binaries');
      startLocal();
    }
  } else {
    startLocal();
  }
  await waitReady();
  console.log(`test database up at ${TEST_DATABASE_URL}`);
}

function down() {
  if (dockerAnswers()) spawnSync('docker', ['rm', '-f', CONTAINER], { stdio: 'ignore' });
  if (existsSync(`${SHM_DIR}/data`)) {
    const asUser = process.getuid?.() === 0 ? ['runuser', '-u', 'postgres', '--'] : [];
    const [bin, ...rest] = [
      ...asUser,
      `${PG_BIN}/pg_ctl`,
      '-D',
      `${SHM_DIR}/data`,
      '-m',
      'immediate',
      'stop',
    ];
    spawnSync(bin, rest, { stdio: 'ignore' });
  }
  rmSync(SHM_DIR, { recursive: true, force: true });
  console.log('test database down');
}

const command = process.argv[2];
if (command === 'up') await up();
else if (command === 'down') down();
else if (command === 'url') console.log(TEST_DATABASE_URL);
else {
  console.error('usage: node scripts/test-db.mjs up|down|url');
  process.exit(2);
}
