/**
 * The suite's servers' environment: what playwright.config.ts starts
 * each app server with, and what `pnpm e2e:build` (e2e/build.ts) builds
 * the app with, so the build CI makes once and hands to each shard is the
 * one a local `CI=1` run makes.
 */

import { generateKeyPairSync } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  appPort,
  E2E_DELEGATE_API_KEY,
  E2E_LOG_ENCRYPTION_KEY,
  E2E_SEED_TOKEN,
  E2E_SETUP_SECRET,
  E2E_TOKEN_ENCRYPTION_KEY,
  SANDBOX_STUB_URL,
} from './constants';

const WEB = path.join(import.meta.dirname, '..');

/** The key the servers sign their requests to the message service's stand-in with. */
const E2E_MAIL_KEY = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
}).privateKey;

/**
 * Where the suite's server looks for builds of the renkei command to hand
 * out (lib/cli/downloads.ts). Empty until cli.spec.ts builds some into it.
 */
export const E2E_CLI_DIST = path.join(WEB, 'e2e', '.cli-dist');

/** Refuses an app server's requests off this machine (see appServerEnv). */
const OUTBOUND_GUARD = path.join(WEB, 'e2e', 'outbound-guard.mjs');

/** The test Postgres (scripts/test-db.mjs), whose databases the servers use. */
const TEST_SERVER_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://renkei:renkei@127.0.0.1:54329/postgres';

/** Server `index`'s own database: always a renkei_e2e_ one (@renkei/db's E2E_DATABASE_PREFIX). */
export function e2eDatabaseName(index: number): string {
  return `renkei_e2e_w${index}`;
}

export function e2eDatabaseUrl(index: number): string {
  const url = new URL(TEST_SERVER_URL);
  url.pathname = `/${e2eDatabaseName(index)}`;
  return url.toString();
}

/** The environment app server `index` starts with. */
export function appServerEnv(index: number): Record<string, string> {
  const base = `http://127.0.0.1:${appPort(index)}`;
  return {
    ...e2eBuildEnv(),
    DATABASE_URL: e2eDatabaseUrl(index),
    // The server starts its own delegate (lib/embedded-delegate.ts) at
    // this URL: named here, never made up at boot, since `next dev`
    // rebuilds and reloads every page when the environment changes under
    // it.
    DELEGATE_WORKER_URL: `http://127.0.0.1:${appPort(index) + 1}`,
    // The in-process agents worker runs tools through this server's
    // own MCP endpoint (lib/embedded-workers.ts).
    RENKEI_WEB_INTERNAL_URL: base,
    // The server reaches nothing off this machine: the guard refuses it
    // and writes it down for the run to fail on (e2e/outbound-guard.mjs).
    // The server's only, never a build's: e2eBuildEnv leaves it out.
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import ${pathToFileURL(OUTBOUND_GUARD).href}`]
      .filter(Boolean)
      .join(' '),
  };
}

/** What every server shares, and all a build needs. */
export function e2eBuildEnv(): Record<string, string> {
  return {
    // The suite's servers: with DATABASE_URL on a renkei_e2e_ database,
    // this opens the test-only sign-in route and the fake connector
    // grants (@renkei/db's e2eDatabaseActive).
    RENKEI_E2E: '1',
    RENKEI_E2E_SEED_TOKEN: E2E_SEED_TOKEN,
    // The org's settings and connector configs are read fresh on every
    // request (production caches them for a minute in each server
    // bundle), so a switch a spec flips shows at once.
    RENKEI_CONFIG_CACHE_TTL_MS: '0',
    // An upload is cut into megabyte parts here (8 MiB and up in
    // production), so a spec sends a file of a few parts without sending
    // a file of tens of megabytes (lib/uploads/plan.ts).
    RENKEI_UPLOAD_PART_BYTES: '1048576',
    // The key the app presents to its delegate, and the suite's fixed
    // secrets key, which specs seal with too.
    DELEGATE_WORKER_API_KEY: E2E_DELEGATE_API_KEY,
    TOKEN_ENCRYPTION_KEY: E2E_TOKEN_ENCRYPTION_KEY,
    LOG_ENCRYPTION_KEY: E2E_LOG_ENCRYPTION_KEY,
    // The sandbox stub stands in for the sandbox worker and the hosts' APIs.
    SANDBOX_WORKER_URL: SANDBOX_STUB_URL,
    SANDBOX_WORKER_API_KEY: 'e2e-sandbox-key',
    SETUP_SECRET: E2E_SETUP_SECRET,
    RENKEI_CLI_DIST: E2E_CLI_DIST,
    // Every vendor API the server calls is pointed at the stub, which
    // answers what the suite asks of it: the servers may not reach the
    // internet (e2e/outbound-guard.mjs refuses it).
    ATLASSIAN_API_BASE_URL: `${SANDBOX_STUB_URL}/atlassian`,
    // The mail the app sends itself (verification codes, invites) goes to
    // the stub, which keeps it for a spec to read. The stub checks no
    // signature, so the key is any key.
    MESSAGE_SERVICE_URL: `${SANDBOX_STUB_URL}/messages`,
    MESSAGE_SERVICE_CLIENT_ID: 'client_e2e',
    MESSAGE_SERVICE_PRIVATE_KEY: E2E_MAIL_KEY,
    MICROSOFT_GRAPH_BASE_URL: `${SANDBOX_STUB_URL}/graph/v1.0`,
    AZURE_SPEECH_API_BASE_URL: `${SANDBOX_STUB_URL}/azure-speech`,
    BITBUCKET_API_BASE_URL: `${SANDBOX_STUB_URL}/bitbucket/2.0`,
    BITBUCKET_OAUTH_TOKEN_URL: `${SANDBOX_STUB_URL}/bitbucket/site/oauth2/access_token`,
    GITHUB_API_BASE_URL: `${SANDBOX_STUB_URL}/github`,
    JIRA_ADMIN_API_BASE_URL: `${SANDBOX_STUB_URL}/jira`,
    JIRA_AUTOMATION_API_BASE_URL: `${SANDBOX_STUB_URL}/automation`,
    FABRIC_API_BASE_URL: `${SANDBOX_STUB_URL}/fabric`,
    POWERBI_API_BASE_URL: `${SANDBOX_STUB_URL}/powerbi`,
    BLOB_STORE_PROVIDER: process.env.BLOB_STORE_PROVIDER ?? 'local',
    BLOB_STORE_LOCAL_DIR:
      process.env.BLOB_STORE_LOCAL_DIR ?? path.join(WEB, 'test-results', 'blobs'),
    ...(process.env.AZURE_BLOB_ACCOUNT
      ? { AZURE_BLOB_ACCOUNT: process.env.AZURE_BLOB_ACCOUNT }
      : {}),
    ...(process.env.AZURE_BLOB_KEY ? { AZURE_BLOB_KEY: process.env.AZURE_BLOB_KEY } : {}),
    ...(process.env.AZURE_BLOB_CONTAINER
      ? { AZURE_BLOB_CONTAINER: process.env.AZURE_BLOB_CONTAINER }
      : {}),
    ...(process.env.AZURE_BLOB_ENDPOINT
      ? { AZURE_BLOB_ENDPOINT: process.env.AZURE_BLOB_ENDPOINT }
      : {}),
  };
}
