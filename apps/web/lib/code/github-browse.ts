/**
 * invariant: read with the signed-in person's own grant. Nothing here writes
 * existing content; the one write creates a brand-new repository for the
 * new-space form's "Create new repository" tab. Every call is bounded: a
 * picker and a space page, not a mirror.
 *
 * vendor: GitHub has no grouping above a repository the way Bitbucket has
 * spaces; repositories sit directly under an account. So this module's shape
 * is the Bitbucket browser's minus that one layer.
 */

import { getOrigin } from '@/lib/get-origin';
import type { NextRequest } from 'next/server';
import { oauthGitHubAuth, type GitHubAuth } from '@/lib/mcp-tools/github/github-auth';
import { arr, ghJson, ghRawText, rec, str } from '@/lib/mcp-tools/github/client';
import type { MCPToolContext } from '@/lib/mcp-tools/common';
import type { RepoChoice, SourceEntry } from './bitbucket-browse';

const README_MAX_CHARS = 60_000;
const SOURCE_FILE_MAX_CHARS = 200_000;

function repoBase(owner: string, repo: string): string {
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

async function refOf(auth: GitHubAuth, base: string, branch: string): Promise<string | null> {
  if (branch) return branch;
  const info = await ghJson(auth, ['repository'], base);
  if (!info.ok) return null;
  return str(rec(info.body).default_branch) || null;
}

/** invariant: null when the default branch could not be read. */
export async function branchToRead(
  auth: GitHubAuth,
  fullName: string,
  branch: string
): Promise<string | null> {
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) return branch || null;
  return refOf(auth, repoBase(owner, repo), branch);
}

export interface GitHubAccount {
  slug: string;
  name: string;
}

export async function githubAuthFor(request: NextRequest, subject: string): Promise<GitHubAuth> {
  const origin = await getOrigin(request);
  return githubAuthOf({ subject, origin: origin.ok ? origin.val : '' });
}

export function githubAuthOf(context: { subject: string; origin: string }): GitHubAuth {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return oauthGitHubAuth(context as MCPToolContext);
}

/** invariant: only the accounts Renkei's GitHub App is installed on for this person. */
export async function listAccounts(
  auth: GitHubAuth
): Promise<{ ok: true; accounts: GitHubAccount[] } | { ok: false; error: string }> {
  const listed = await ghJson(auth, ['repository'], '/user/installations?per_page=100');
  if (!listed.ok) return listed;
  const accounts = arr(rec(listed.body).installations)
    .map((installation) => str(rec(installation.account).login))
    .filter(Boolean)
    .map((login) => ({ slug: login, name: login }));
  return { ok: true, accounts };
}

/**
 * invariant: a search by name runs across every account Renkei's App is
 * installed on for this person.
 */
export async function listRepositories(
  auth: GitHubAuth,
  filter: { account?: string; query?: string }
): Promise<{ ok: true; repos: RepoChoice[] } | { ok: false; error: string }> {
  let accountSlugs: string[];
  if (filter.account) accountSlugs = [filter.account];
  else {
    const accounts = await listAccounts(auth);
    if (!accounts.ok) return accounts;
    accountSlugs = accounts.accounts.map((account) => account.slug);
  }
  const installations = await ghJson(auth, ['repository'], '/user/installations?per_page=100');
  if (!installations.ok) return installations;
  const byLogin = new Map(
    arr(rec(installations.body).installations).map((installation) => [
      str(rec(installation.account).login).toLowerCase(),
      Number(installation.id),
    ])
  );
  const query = (filter.query ?? '').toLowerCase();
  const repos: RepoChoice[] = [];
  for (const slug of accountSlugs) {
    const installationId = byLogin.get(slug.toLowerCase());
    if (!installationId) {
      if (filter.account) return { ok: false, error: `No installation covers "${slug}".` };
      continue;
    }
    const listed = await ghJson(
      auth,
      ['repository'],
      `/user/installations/${installationId}/repositories?per_page=100`
    );
    if (!listed.ok) {
      if (filter.account) return listed;
      continue;
    }
    for (const repo of arr(rec(listed.body).repositories)) {
      const fullName = str(repo.full_name);
      if (!fullName) continue;
      if (query && !str(repo.name).toLowerCase().includes(query)) continue;
      repos.push({
        fullName,
        name: str(repo.name) || fullName.split('/').pop() || fullName,
        // vendor: GitHub has no grouping layer above a repository.
        projectKey: null,
        mainBranch: str(repo.default_branch) || null,
        updatedOn: str(repo.updated_at) || null,
      });
    }
  }
  repos.sort((a, b) => (b.updatedOn ?? '').localeCompare(a.updatedOn ?? ''));
  return { ok: true, repos };
}

/**
 * why: the repository starts private with one initial commit (a README) on
 * its default branch, so there is a branch for a pull request to target from
 * the start.
 */
export async function createRepository(
  auth: GitHubAuth,
  input: { account: string; name: string }
): Promise<{ ok: true; repo: RepoChoice } | { ok: false; error: string }> {
  const account = input.account.trim();
  const name = input.name.trim();
  if (!account) return { ok: false, error: 'Pick an account.' };
  if (!name) return { ok: false, error: 'Give the repository a name.' };
  const installations = await ghJson(auth, ['repository'], '/user/installations?per_page=100');
  if (!installations.ok) return installations;
  const match = arr(rec(installations.body).installations).find(
    (installation) => str(rec(installation.account).login).toLowerCase() === account.toLowerCase()
  );
  if (!match) return { ok: false, error: `No installation covers "${account}".` };
  const isOrg = str(rec(match.account).type).toLowerCase() === 'organization';
  const created = await ghJson(
    auth,
    ['repository:admin'],
    isOrg ? `/orgs/${encodeURIComponent(account)}/repos` : '/user/repos',
    { method: 'POST', json: { name, private: true, auto_init: true } }
  );
  if (!created.ok) return created;
  const repo = rec(created.body);
  return {
    ok: true,
    repo: {
      fullName: str(repo.full_name) || `${account}/${name}`,
      name: str(repo.name) || name,
      projectKey: null,
      mainBranch: str(repo.default_branch) || null,
      updatedOn: str(repo.updated_at) || null,
    },
  };
}

/**
 * invariant: null when there is no README, the branch is unknown, or GitHub
 * cannot be read. Best effort: a space page never fails for want of a README.
 *
 * why: one call. GitHub's own README endpoint finds the file whatever it is
 * named (README.md, readme, README.rst…), where probing the contents endpoint
 * name by name cost up to six round trips, each through the delegate, on
 * every space page open, and all six for a repository without one.
 *
 * vendor: the JSON answer carries the path and the content in base64. A
 * README over a megabyte comes back with empty content and is read raw in a
 * second call.
 */
export async function readReadme(
  auth: GitHubAuth,
  fullName: string,
  branch: string
): Promise<{ path: string; text: string } | null> {
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) return null;
  const base = repoBase(owner, repo);
  const query = branch ? `?ref=${encodeURIComponent(branch)}` : '';
  const readme = await ghJson(auth, ['repository'], `${base}/readme${query}`);
  if (!readme.ok) return null;
  const record = rec(readme.body);
  const path = str(record.path) || str(record.name) || 'README.md';
  if (str(record.encoding) === 'base64' && str(record.content)) {
    const text = Buffer.from(str(record.content), 'base64').toString('utf8');
    return text.trim() ? { path, text: text.slice(0, README_MAX_CHARS) } : null;
  }
  const raw = await ghRawText(
    auth,
    ['repository'],
    `${base}/readme${query}`,
    'application/vnd.github.raw+json'
  );
  if (!raw.ok || !raw.text.trim()) return null;
  return { path, text: raw.text.slice(0, README_MAX_CHARS) };
}

/** invariant: directories first, then files with sizes. */
export async function listSource(
  auth: GitHubAuth,
  fullName: string,
  branch: string,
  path: string
): Promise<{ ok: true; entries: SourceEntry[]; ref: string } | { ok: false; error: string }> {
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) return { ok: false, error: 'The repository name is not usable.' };
  const base = repoBase(owner, repo);
  const ref = await refOf(auth, base, branch);
  if (!ref) return { ok: false, error: 'The repository’s branch could not be read.' };
  const clean = path.replace(/^\/+|\/+$/g, '');
  const encoded = clean
    ? clean
        .split('/')
        .map((part) => encodeURIComponent(part))
        .join('/')
    : '';
  const listed = await ghJson(
    auth,
    ['repository'],
    `${base}/contents/${encoded}?ref=${encodeURIComponent(ref)}`
  );
  if (!listed.ok) return listed;
  const body = listed.body;
  // vendor: a single-file path answers one object, not an array, and is not a
  // directory this tree can list.
  if (!Array.isArray(body)) return { ok: false, error: 'That path is a file, not a directory.' };
  const entries: SourceEntry[] = arr(body)
    .map((entry) => ({
      path: str(entry.path),
      kind: str(entry.type) === 'dir' ? ('dir' as const) : ('file' as const),
      sizeBytes: typeof entry.size === 'number' ? entry.size : null,
    }))
    .filter((entry) => entry.path);
  entries.sort((a, b) => {
    const rank = (kind: string) => (kind === 'dir' ? 0 : 1);
    return rank(a.kind) - rank(b.kind) || a.path.localeCompare(b.path);
  });
  return { ok: true, entries, ref };
}

/**
 * vendor: binary files answer `binary: true` with no text. GitHub's raw media
 * type serves them as-is, and a null byte is the same signal Bitbucket's
 * reader uses.
 */
export async function readSourceFile(
  auth: GitHubAuth,
  fullName: string,
  branch: string,
  path: string
): Promise<
  | { ok: true; text: string; ref: string; truncated: boolean; binary: boolean }
  | { ok: false; error: string }
> {
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) return { ok: false, error: 'The repository name is not usable.' };
  const base = repoBase(owner, repo);
  const ref = await refOf(auth, base, branch);
  if (!ref) return { ok: false, error: 'The repository’s branch could not be read.' };
  const encoded = path
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  const file = await ghRawText(
    auth,
    ['repository'],
    `${base}/contents/${encoded}?ref=${encodeURIComponent(ref)}`,
    'application/vnd.github.raw+json'
  );
  if (!file.ok) return file;
  if (file.text.includes('\0')) return { ok: true, text: '', ref, truncated: false, binary: true };
  const truncated = file.text.length > SOURCE_FILE_MAX_CHARS;
  return {
    ok: true,
    text: truncated ? file.text.slice(0, SOURCE_FILE_MAX_CHARS) : file.text,
    ref,
    truncated,
    binary: false,
  };
}
