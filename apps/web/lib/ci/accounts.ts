/**
 * The service accounts Renkei reads each host's CI with — runners today,
 * deployment environments and pipeline runs as the CI pages grow — kept
 * as connector configs with their secrets sealed (@renkei/connector-config):
 *
 * - Bitbucket (`ci-bitbucket`): one account for each workspace, each with
 *   credentials of its own — an OAuth consumer swapping its key and
 *   secret for a token (the client credentials grant), a workspace access
 *   token (Bearer), or a bot account's email and API token (Basic) — and,
 *   once its pull request webhook is registered, the secret Bitbucket
 *   signs that workspace's deliveries with. They are kept in the one
 *   config: the accounts in its settings, and each workspace's secrets
 *   under `token:<workspace>` and `webhook:<workspace>`. An account saved
 *   when there was only one (a `workspace` in the settings, a `token`
 *   secret) reads as the first of the list, and one that signed in with
 *   the Bitbucket connector's consumer (`connector`) still does until it
 *   is given credentials of its own; no new account can choose that;
 * - GitHub (`ci-github`): an organization, and a GitHub App installed on
 *   it with read access to its self-hosted runners: the App's ID and its
 *   private key.
 *
 * Secrets are write-only: the page sees whether one is stored, a blank
 * field on save keeps it, and they never leave this module except into
 * the requests that use them (runners.ts).
 */

import { loadKeyring } from '@renkei/crypto';
import {
  getConnectorConfig,
  invalidateConnectorConfigCache,
  readConnectorConfigCached,
  setConnectorConfig,
} from '@renkei/connector-config';
import { getDataStore } from '@renkei/db';
import { isRecord } from '@renkei/guards';
import { ATLASSIAN_BITBUCKET_CONNECTOR } from '@/lib/atlassian-app';

export const CI_BITBUCKET = 'ci-bitbucket';
export const CI_GITHUB = 'ci-github';

/**
 * How Renkei signs in to read a workspace: an OAuth consumer of the
 * account's own, a workspace access token, or a bot account's API token.
 * `connector` — the Bitbucket connector's OAuth consumer — is only ever
 * read, from an account saved before each had to bring its own.
 */
export type BitbucketAuth = 'connector' | 'oauth' | 'bearer' | 'basic';
export const BITBUCKET_AUTHS: readonly BitbucketAuth[] = ['connector', 'oauth', 'bearer', 'basic'];

export interface BitbucketAccount {
  workspace: string;
  auth: BitbucketAuth;
  /** The bot account's email, for Basic. */
  email: string;
  /** The OAuth consumer's key, for `connector` and `oauth`. */
  clientId: string;
  /** The token, or the OAuth consumer's secret; empty when the connector has no consumer. */
  token: string;
  /** What Bitbucket signs this workspace's webhook deliveries with; empty until it is registered here. */
  webhookSecret: string;
}

export interface GithubAccount {
  org: string;
  appId: string;
  privateKey: string;
}

export interface AccountsView {
  /** One for each workspace, in the order they were added. */
  bitbucket: {
    workspace: string;
    auth: BitbucketAuth;
    email: string;
    /** The OAuth consumer's key: the account's own (`oauth`), or the connector's (`connector`). */
    clientId: string;
    hasToken: boolean;
  }[];
  github: { org: string; appId: string; hasKey: boolean } | null;
}

type Read<T> = { ok: true; value: T } | { ok: false; error: string };

function keyring(): Read<Buffer> {
  const loaded = loadKeyring('TOKEN_ENCRYPTION_KEY');
  return loaded.ok
    ? { ok: true, value: loaded.val }
    : { ok: false, error: 'The server cannot open stored secrets right now.' };
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function bitbucketAuthOf(value: unknown): BitbucketAuth {
  return BITBUCKET_AUTHS.find((auth) => auth === value) ?? 'bearer';
}

interface Consumer {
  clientId: string;
  clientSecret: string;
}

/** An account as its settings keep it: everything but its secrets. */
interface StoredBitbucketAccount {
  workspace: string;
  auth: BitbucketAuth;
  email: string;
  clientId: string;
}

const tokenKey = (workspace: string) => `token:${workspace}`;
const webhookKey = (workspace: string) => `webhook:${workspace}`;
/** Workspaces are told apart whatever their case: Bitbucket's slugs have none. */
const sameWorkspace = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The accounts a stored config holds, the one from before there was a list included. */
function storedBitbucketAccounts(
  settings: Record<string, unknown>,
  secrets: Record<string, string>
): { accounts: StoredBitbucketAccount[]; secrets: Record<string, string> } {
  const stored = (entry: Record<string, unknown>): StoredBitbucketAccount => ({
    workspace: text(entry.workspace),
    auth: bitbucketAuthOf(entry.auth),
    email: text(entry.email),
    clientId: text(entry.clientId),
  });
  if (Array.isArray(settings.accounts)) {
    return {
      accounts: settings.accounts
        .filter(isRecord)
        .map(stored)
        .filter((account) => account.workspace),
      secrets,
    };
  }
  const only = stored(settings);
  if (!only.workspace) return { accounts: [], secrets: {} };
  return {
    accounts: [only],
    secrets: secrets.token ? { [tokenKey(only.workspace)]: secrets.token } : {},
  };
}

export async function readAccounts(): Promise<
  Read<{
    /** One for each workspace, in the order they were added. */
    bitbucket: BitbucketAccount[];
    github: GithubAccount | null;
  }>
> {
  const key = keyring();
  if (!key.ok) return key;
  const [bitbucket, github, connector] = await Promise.all([
    getConnectorConfig(CI_BITBUCKET, key.value),
    getConnectorConfig(CI_GITHUB, key.value),
    getConnectorConfig(ATLASSIAN_BITBUCKET_CONNECTOR, key.value),
  ]);
  if (!bitbucket.ok || !github.ok || !connector.ok)
    return { ok: false, error: 'The service accounts could not be read.' };
  const gh = github.val;
  // The consumer people connect Bitbucket through: what an account saved
  // as `connector` still signs in with. Its switch is for people's
  // connects, so a consumer kept while it is off still reads the runners.
  const registered = connector.val;
  const consumer: Consumer | null =
    registered && text(registered.settings.clientId) && registered.secrets.clientSecret
      ? {
          clientId: text(registered.settings.clientId),
          clientSecret: registered.secrets.clientSecret,
        }
      : null;
  const stored = storedBitbucketAccounts(
    bitbucket.val?.settings ?? {},
    bitbucket.val?.secrets ?? {}
  );
  return {
    ok: true,
    value: {
      bitbucket: stored.accounts.map((account) => ({
        ...account,
        clientId: account.auth === 'connector' ? (consumer?.clientId ?? '') : account.clientId,
        token:
          account.auth === 'connector'
            ? (consumer?.clientSecret ?? '')
            : (stored.secrets[tokenKey(account.workspace)] ?? ''),
        webhookSecret: stored.secrets[webhookKey(account.workspace)] ?? '',
      })),
      github:
        gh && text(gh.settings.org)
          ? {
              org: text(gh.settings.org),
              appId: text(gh.settings.appId),
              privateKey: gh.secrets.privateKey ?? '',
            }
          : null,
    },
  };
}

/** The account of a workspace, whatever case it is named in. */
export function bitbucketAccountFor(
  accounts: readonly BitbucketAccount[],
  workspace: string
): BitbucketAccount | null {
  return accounts.find((account) => sameWorkspace(account.workspace, workspace)) ?? null;
}

/**
 * What Bitbucket signs a workspace's webhook deliveries with, for the
 * receiving route: read on every delivery, so from the config cache.
 * Null when the workspace has no account here, or its webhook was never
 * registered through one.
 */
export async function bitbucketWebhookSecretFor(workspace: string): Promise<Read<string | null>> {
  const key = keyring();
  if (!key.ok) return key;
  const config = await readConnectorConfigCached(CI_BITBUCKET, key.value);
  if (!config.ok) return { ok: false, error: 'The service accounts could not be read.' };
  const stored = storedBitbucketAccounts(config.val?.settings ?? {}, config.val?.secrets ?? {});
  const account = stored.accounts.find((entry) => sameWorkspace(entry.workspace, workspace));
  return {
    ok: true,
    value: (account && stored.secrets[webhookKey(account.workspace)]) || null,
  };
}

/** What the page shows of the accounts: everything but the secrets, which it sees only as stored or not. */
export async function accountsView(): Promise<Read<AccountsView>> {
  const accounts = await readAccounts();
  if (!accounts.ok) return accounts;
  const { bitbucket, github } = accounts.value;
  return {
    ok: true,
    value: {
      bitbucket: bitbucket.map((account) => ({
        workspace: account.workspace,
        auth: account.auth,
        email: account.email,
        clientId: account.clientId,
        hasToken: Boolean(account.token),
      })),
      github: github
        ? { org: github.org, appId: github.appId, hasKey: Boolean(github.privateKey) }
        : null,
    },
  };
}

/** What reading says when an account still signs in with the connector's consumer and there is none. */
export const NO_CONSUMER =
  'The Bitbucket connector has no OAuth consumer registered any more: give this account a key and secret of its own.';

/** What saving says to an account that asks for the connector's consumer. */
export const OWN_CREDENTIALS_ONLY =
  'Each workspace’s account brings its own credentials: an OAuth consumer’s key and secret, a workspace access token, or a bot account’s API token.';

const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** Rewrite the Bitbucket accounts as the list they are now, each workspace's secrets beside it. */
async function writeBitbucketAccounts(accounts: readonly BitbucketAccount[]): Promise<Read<true>> {
  const secrets: Record<string, string> = {};
  for (const account of accounts) {
    // The connector's consumer is read from its registration, never kept here.
    if (account.auth !== 'connector' && account.token)
      secrets[tokenKey(account.workspace)] = account.token;
    if (account.webhookSecret) secrets[webhookKey(account.workspace)] = account.webhookSecret;
  }
  return write(
    CI_BITBUCKET,
    {
      accounts: accounts.map(({ workspace, auth, email, clientId }) => ({
        workspace,
        auth,
        email: auth === 'basic' ? email : '',
        clientId: auth === 'oauth' ? clientId : '',
      })),
    },
    secrets,
    accounts.length > 0
  );
}

/**
 * Save a workspace's Bitbucket account: a new workspace is added to the
 * list, one already there is changed. A blank token or consumer secret
 * keeps the stored one while the account signs in the same way, and the
 * secret its webhook is signed with stays as it is.
 */
export async function saveBitbucketAccount(body: unknown): Promise<Read<true>> {
  if (!isRecord(body)) return { ok: false, error: 'Send the account as JSON.' };
  const workspace = text(body.workspace).trim();
  const auth = bitbucketAuthOf(body.auth);
  const email = text(body.email).trim();
  const clientId = text(body.clientId).trim();
  if (!SLUG.test(workspace))
    return { ok: false, error: 'The workspace is its slug, as in bitbucket.org/<workspace>.' };
  if (auth === 'connector') return { ok: false, error: OWN_CREDENTIALS_ONLY };
  if (auth === 'basic' && !/^[^@\s]+@[^@\s]+$/.test(email))
    return { ok: false, error: 'A bot account signs in with its email.' };
  if (auth === 'oauth' && !/^[A-Za-z0-9_-]{1,100}$/.test(clientId))
    return { ok: false, error: 'The key is the one on the OAuth consumer’s settings.' };
  const current = await readAccounts();
  if (!current.ok) return current;
  const accounts = current.value.bitbucket;
  const stored = bitbucketAccountFor(accounts, workspace);
  const token = text(body.token).trim() || (stored?.auth === auth ? stored.token : '') || '';
  if (!token)
    return {
      ok: false,
      error: auth === 'oauth' ? 'Paste the consumer’s secret.' : 'Paste the token.',
    };
  const saved: BitbucketAccount = {
    // A workspace already listed keeps the spelling it was added under.
    workspace: stored?.workspace ?? workspace,
    auth,
    email,
    clientId,
    token,
    webhookSecret: stored?.webhookSecret ?? '',
  };
  return writeBitbucketAccounts(
    stored
      ? accounts.map((account) => (account === stored ? saved : account))
      : [...accounts, saved]
  );
}

/** Keep what Bitbucket now signs a workspace's webhook deliveries with. */
export async function saveBitbucketWebhookSecret(
  workspace: string,
  webhookSecret: string
): Promise<Read<true>> {
  const current = await readAccounts();
  if (!current.ok) return current;
  const accounts = current.value.bitbucket;
  const stored = bitbucketAccountFor(accounts, workspace);
  if (!stored) return { ok: false, error: `There is no account for workspace ${workspace}.` };
  return writeBitbucketAccounts(
    accounts.map((account) => (account === stored ? { ...stored, webhookSecret } : account))
  );
}

/** Forget one workspace's Bitbucket account; the others stay as they are. */
export async function removeBitbucketAccount(workspace: string): Promise<Read<true>> {
  const current = await readAccounts();
  if (!current.ok) return current;
  const accounts = current.value.bitbucket;
  const stored = bitbucketAccountFor(accounts, workspace);
  if (!stored) return { ok: true, value: true };
  return writeBitbucketAccounts(accounts.filter((account) => account !== stored));
}

/** Save the GitHub account; a blank private key keeps the stored one. */
export async function saveGithubAccount(body: unknown): Promise<Read<true>> {
  if (!isRecord(body)) return { ok: false, error: 'Send the account as JSON.' };
  const org = text(body.org).trim();
  const appId = text(body.appId).trim();
  if (!SLUG.test(org))
    return { ok: false, error: 'The organization is its name, as in github.com/<organization>.' };
  if (!/^\d{1,12}$/.test(appId))
    return { ok: false, error: 'The App ID is the number on the App’s settings page.' };
  const current = await readAccounts();
  if (!current.ok) return current;
  const pasted = text(body.privateKey).trim();
  if (
    pasted &&
    !/^-----BEGIN (RSA )?PRIVATE KEY-----[\s\S]+-----END (RSA )?PRIVATE KEY-----$/.test(pasted)
  ) {
    return { ok: false, error: 'Paste the whole private key file, from -----BEGIN to -----END.' };
  }
  const privateKey = pasted || current.value.github?.privateKey || '';
  if (!privateKey) return { ok: false, error: 'Paste the App’s private key.' };
  return write(CI_GITHUB, { org, appId }, { privateKey });
}

async function write(
  connector: string,
  settings: Record<string, unknown>,
  secrets: Record<string, string>,
  enabled = true
): Promise<Read<true>> {
  const key = keyring();
  if (!key.ok) return key;
  const saved = await setConnectorConfig(connector, { enabled, settings, secrets }, key.value);
  invalidateConnectorConfigCache(connector);
  return saved.ok ? { ok: true, value: true } : { ok: false, error: 'The account was not saved.' };
}

/** Forget the GitHub account: its row is kept, emptied, and switched off. */
export async function removeGithubAccount(): Promise<Read<true>> {
  const existing = await getDataStore().connectorConfigs.get(CI_GITHUB);
  if (!existing) return { ok: true, value: true };
  const saved = await write(CI_GITHUB, {}, {}, false);
  return saved.ok ? saved : { ok: false, error: 'The account was not removed.' };
}
