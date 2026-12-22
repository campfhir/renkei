/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The bitbucket_ tools against a stubbed BitbucketAuth — the same seam the
 * JSM suite uses. What earns a pin here: the wire bodies Bitbucket is
 * strict about (branch targets, reviewer uuids, inline comments, pipeline
 * selectors, the form-encoded src commit), the preview tools never
 * performing the act they preview, the partial-update merge on PRs (the
 * PUT demands a title even for a description-only edit), and the scope
 * gate registering exactly the families the connection carries.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));
// pullrequests.ts imports helpers from ../common, which transitively pulls
// in @renkei/db (ESM-only kysely) for exports this suite never touches.
jest.mock('../common', () => ({
  withPresentationHint: (text: string) => text,
}));

import type { McpServer } from '@modelcontextprotocol/server';
import { registerBitbucketTools } from './index';
import type { BitbucketAuth } from './bitbucket-auth';
import { bitbucketScopeFor } from './scopes';
import type { MCPToolContext } from '../common';

type Handler = (args: Record<string, unknown>) => Promise<{
  content: { text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}>;

interface Route {
  match: string;
  method?: string;
  status?: number;
  body?: unknown;
  /** Raw text response (diffs, file reads, logs). */
  text?: string;
}

let routes: Route[] = [];
let requests: { path: string; method: string; json: unknown; form: string | null }[] = [];

const stubAuth: BitbucketAuth = {
  kind: 'pat',
  async fetch(_scopes, path, init) {
    const method = init?.method ?? 'GET';
    requests.push({
      path,
      method,
      json: init?.json,
      form: init?.form ? init.form.toString() : null,
    });
    const route = routes.find(
      (candidate) => path.includes(candidate.match) && (candidate.method ?? method) === method
    );
    if (!route) return new Response(JSON.stringify({}), { status: 404 });
    if (route.text !== undefined) return new Response(route.text, { status: route.status ?? 200 });
    return new Response(JSON.stringify(route.body ?? {}), { status: route.status ?? 200 });
  },
};

async function toolsOf(scopes?: string[]): Promise<Map<string, Handler>> {
  const registered = new Map<string, Handler>();
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => {
      registered.set(name, handler);
    },
  } as unknown as McpServer;
  const context = {
    accountId: 'acct-1',
    siteUrl: '',
    apiBaseUrl: '',
    jiraAuth: null,
    maxJqlResults: 100,
    bitbucketScopes: scopes,
  } as unknown as MCPToolContext;
  await registerBitbucketTools(server, context, stubAuth);
  return registered;
}

beforeEach(() => {
  routes = [];
  requests = [];
});

describe('scope-gated registration', () => {
  it('registers every tool when no scopes are recorded (legacy grants)', async () => {
    const tools = await toolsOf(undefined);
    expect(tools.has('bitbucket_list_repositories')).toBe(true);
    expect(tools.has('bitbucket_merge_pull_request')).toBe(true);
    expect(tools.has('bitbucket_trigger_pipeline')).toBe(true);
  });

  it('a repository-read connection gets no writes and no other families', async () => {
    const tools = await toolsOf(['repository', 'project', 'account']);
    expect(tools.has('bitbucket_list_repositories')).toBe(true);
    expect(tools.has('bitbucket_read_file')).toBe(true);
    expect(tools.has('bitbucket_list_workspaces')).toBe(true);
    expect(tools.has('bitbucket_create_branch')).toBe(false);
    expect(tools.has('bitbucket_list_pull_requests')).toBe(false);
    expect(tools.has('bitbucket_trigger_pipeline')).toBe(false);
  });

  it('PR comment/task acts stand on pullrequest:write, stricter than the API', async () => {
    // Bitbucket itself would take these with `pullrequest` — a read-narrowed
    // connection must stay read-only here regardless.
    const tools = await toolsOf(['pullrequest']);
    expect(tools.has('bitbucket_list_pr_comments')).toBe(true);
    expect(tools.has('bitbucket_add_pr_comment')).toBe(false);
    expect(tools.has('bitbucket_add_pr_task')).toBe(false);
    expect(tools.has('bitbucket_resolve_pr_comment')).toBe(false);
  });

  it('every registered tool has a real scope mapping', async () => {
    const tools = await toolsOf(undefined);
    const unmapped = [...tools.keys()].filter((name) =>
      bitbucketScopeFor(name).includes('__unmapped__')
    );
    expect(unmapped).toEqual([]);
  });
});

describe('pull requests', () => {
  it('creates a PR with branch objects and brace-wrapped reviewer uuids', async () => {
    routes = [
      {
        match: '/pullrequests',
        method: 'POST',
        body: {
          id: 7,
          title: 'Add rate limiting',
          source: { branch: { name: 'feature/rl' } },
          destination: { branch: { name: 'main' } },
        },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_create_pull_request')!({
      workspace: 'acme',
      repoSlug: 'api',
      title: 'Add rate limiting',
      sourceBranch: 'feature/rl',
      destinationBranch: 'main',
      closeSourceBranch: true,
      reviewers: ['1111-2222', '{3333-4444}'],
    });

    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.text).toContain('#7');
    expect(result.content[0]?.text).toContain('https://bitbucket.org/acme/api/pull-requests/7');
    const post = requests.find((request) => request.method === 'POST');
    expect(post?.json).toMatchObject({
      title: 'Add rate limiting',
      source: { branch: { name: 'feature/rl' } },
      destination: { branch: { name: 'main' } },
      close_source_branch: true,
      reviewers: [{ uuid: '{1111-2222}' }, { uuid: '{3333-4444}' }],
    });
  });

  it('the create preview never creates — the card does', async () => {
    routes = [{ match: '/repositories/acme/api', body: { mainbranch: { name: 'main' } } }];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_create_pull_request_preview')!({
      workspace: 'acme',
      repoSlug: 'api',
      title: 'Add rate limiting',
      sourceBranch: 'feature/rl',
    });

    expect(result.isError).not.toBe(true);
    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      kind: 'issue',
      confirmTool: 'bitbucket_create_pull_request_confirm',
    });
    // The real destination the merge would use, read from the repository.
    const fields = result.structuredContent?.fields as { label: string; value: string }[];
    expect(fields).toContainEqual({ label: 'Destination', value: 'main' });
  });

  it('a description-only update keeps the current title (the PUT demands one)', async () => {
    routes = [
      {
        match: '/pullrequests/7',
        method: 'GET',
        body: { id: 7, title: 'Original title', description: 'old' },
      },
      { match: '/pullrequests/7', method: 'PUT', body: { id: 7 } },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_update_pull_request')!({
      workspace: 'acme',
      repoSlug: 'api',
      id: 7,
      description: 'New description',
    });

    expect(result.isError).not.toBe(true);
    const put = requests.find((request) => request.method === 'PUT');
    expect(put?.json).toMatchObject({ title: 'Original title', description: 'New description' });
  });

  it('the merge preview never merges — the card does', async () => {
    routes = [
      {
        match: '/pullrequests/7',
        method: 'GET',
        body: {
          id: 7,
          title: 'Add rate limiting',
          source: { branch: { name: 'feature/rl' } },
          destination: { branch: { name: 'main' } },
          participants: [{ role: 'REVIEWER', approved: true, user: { display_name: 'Evan' } }],
        },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_merge_pull_request_preview')!({
      workspace: 'acme',
      repoSlug: 'api',
      id: 7,
    });

    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      confirmTool: 'bitbucket_merge_pull_request_confirm',
    });
    const fields = result.structuredContent?.fields as { label: string; value: string }[];
    expect(fields).toContainEqual({ label: 'Approvals', value: '1' });
  });

  it('merges with the chosen strategy', async () => {
    routes = [{ match: '/merge', method: 'POST', body: { id: 7, state: 'MERGED' } }];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_merge_pull_request')!({
      workspace: 'acme',
      repoSlug: 'api',
      id: 7,
      strategy: 'squash',
    });

    expect(result.isError).not.toBe(true);
    const post = requests.find((request) => request.method === 'POST');
    expect(post?.json).toMatchObject({ merge_strategy: 'squash' });
    expect(result.content[0]?.text).toContain('Merged pull request #7');
  });

  it('an inline comment carries its file and line', async () => {
    routes = [{ match: '/comments', method: 'POST', body: { id: 99 } }];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_add_pr_comment')!({
      workspace: 'acme',
      repoSlug: 'api',
      id: 7,
      comment: 'Off-by-one here.',
      path: 'src/limiter.ts',
      line: 42,
    });

    expect(result.isError).not.toBe(true);
    const post = requests.find((request) => request.method === 'POST');
    expect(post?.json).toMatchObject({
      content: { raw: 'Off-by-one here.' },
      inline: { path: 'src/limiter.ts', to: 42 },
    });
  });

  it('workspace listing reads /user/workspaces, never the deprecated bare listing', async () => {
    routes = [
      {
        match: '/user/workspaces',
        body: {
          values: [
            {
              administrator: true,
              workspace: { slug: 'north-east-medical-services', name: 'NEMS' },
            },
          ],
        },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_list_workspaces')!({});

    expect(result.isError).not.toBe(true);
    expect(requests[0]?.path).toBe('/user/workspaces?pagelen=50');
    expect(result.content[0]?.text).toContain('NEMS — slug: north-east-medical-services');
    expect(result.content[0]?.text).toContain('administrator');
  });

  it('workspace listing falls back to the permissions listing per token type', async () => {
    // Observed in the field: a token every workspace-scoped endpoint
    // accepted still got the anonymous-style 404 on a workspace listing —
    // Bitbucket masks endpoints that do not support a token's TYPE as
    // not-found. The permissions listing answers the same question.
    // Longer paths first: the stub matches by substring in order.
    routes = [
      {
        match: '/user/permissions/workspaces',
        body: {
          values: [
            {
              permission: 'member',
              workspace: { slug: 'north-east-medical-services', name: 'NEMS' },
            },
          ],
        },
      },
      {
        match: '/user/workspaces',
        status: 404,
        body: { type: 'error', error: { message: 'Resource not found' } },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_list_workspaces')!({});

    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.text).toContain('NEMS — slug: north-east-medical-services');
    expect(result.content[0]?.text).toContain('your permission: member');
  });

  it('the anonymous 404 names both readings, not just "wrong URL"', async () => {
    // Bitbucket hides auth-gated endpoints from requests it treats as
    // anonymous: a missing or EMPTY Authorization header gets this exact
    // "Resource not found" 404 on endpoints that exist (a bad token gets
    // 401). Rendered as-is it reads like a wrong URL and sends the
    // debugging in exactly the wrong direction — the regression this pins.
    routes = [
      {
        match: '/workspaces',
        status: 404,
        body: {
          type: 'error',
          error: {
            message: 'Resource not found',
            detail: 'There is no API hosted at this URL.',
          },
        },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_list_workspaces')!({});

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('without usable credentials');
  });

  it('an API rejection surfaces Bitbucket’s own message', async () => {
    routes = [
      {
        match: '/pullrequests',
        method: 'POST',
        status: 400,
        body: { error: { message: 'source branch not found' } },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_create_pull_request')!({
      workspace: 'acme',
      repoSlug: 'api',
      title: 'x',
      sourceBranch: 'missing',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('source branch not found');
  });
});

describe('repositories and source', () => {
  it('creates a branch at a target hash', async () => {
    routes = [
      {
        match: '/refs/branches',
        method: 'POST',
        body: { name: 'fix/timeout', target: { hash: 'abc123def456' } },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_create_branch')!({
      workspace: 'acme',
      repoSlug: 'api',
      name: 'fix/timeout',
      target: 'main',
    });

    expect(result.isError).not.toBe(true);
    const post = requests.find((request) => request.method === 'POST');
    expect(post?.json).toEqual({ name: 'fix/timeout', target: { hash: 'main' } });
    expect(result.content[0]?.text).toContain('Created branch fix/timeout');
  });

  it('commits a file through the form-encoded src endpoint', async () => {
    routes = [{ match: '/src', method: 'POST', status: 201, text: '' }];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_commit_file')!({
      workspace: 'acme',
      repoSlug: 'api',
      branch: 'main',
      path: 'docs/README.md',
      content: '# Hello',
      message: 'Add readme',
    });

    expect(result.isError).not.toBe(true);
    const post = requests.find((request) => request.method === 'POST');
    const form = new URLSearchParams(post?.form ?? '');
    expect(form.get('docs/README.md')).toBe('# Hello');
    expect(form.get('message')).toBe('Add readme');
    expect(form.get('branch')).toBe('main');
  });

  it('renders a diff as raw text and says when it was truncated', async () => {
    routes = [{ match: '/diff/', text: 'x'.repeat(60_001) }];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_get_diff')!({
      workspace: 'acme',
      repoSlug: 'api',
      spec: 'feature..main',
    });

    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.text).toContain('diff truncated');
  });

  it('says when a listing has further pages', async () => {
    routes = [
      {
        match: '/pullrequests',
        body: {
          next: 'https://api.bitbucket.org/2.0/…page=2',
          values: [
            {
              id: 1,
              title: 'One',
              state: 'OPEN',
              source: { branch: { name: 'a' } },
              destination: { branch: { name: 'main' } },
              author: { display_name: 'Scott' },
            },
          ],
        },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_list_pull_requests')!({
      workspace: 'acme',
      repoSlug: 'api',
    });

    expect(result.content[0]?.text).toContain('#1 One [OPEN]');
    expect(result.content[0]?.text).toContain('More exist');
  });

  it('lists a whole subtree in one call when maxDepth is set', async () => {
    routes = [
      {
        match: '/src/main/',
        body: {
          values: [
            { type: 'commit_file', path: 'src/index.ts', size: 120 },
            { type: 'commit_file', path: 'src/lib/util.ts', size: 45 },
            { type: 'commit_directory', path: 'src/lib' },
          ],
        },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_browse_source')!({
      workspace: 'acme',
      repoSlug: 'api',
      ref: 'main',
      maxDepth: 25,
    });

    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.text).toContain('src/lib/util.ts');
    const request = requests.find((entry) => entry.path.includes('/src/main/'));
    expect(request?.path).toContain('max_depth=25');
  });

  it('does not pass max_depth when it is left unset', async () => {
    routes = [{ match: '/src/main/', body: { values: [] } }];
    const tools = await toolsOf();
    await tools.get('bitbucket_browse_source')!({
      workspace: 'acme',
      repoSlug: 'api',
      ref: 'main',
    });

    const request = requests.find((entry) => entry.path.includes('/src/main/'));
    expect(request?.path).not.toContain('max_depth');
  });

  it('reads multiple files concurrently, reporting a failed one inline', async () => {
    routes = [
      { match: '/src/main/src/index.ts', text: 'export const x = 1;' },
      {
        match: '/src/main/src/missing.ts',
        status: 404,
        body: { error: { message: 'Resource not found' } },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_read_files')!({
      workspace: 'acme',
      repoSlug: 'api',
      ref: 'main',
      paths: ['src/index.ts', 'src/missing.ts'],
    });

    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.text).toContain('=== src/index.ts ===\nexport const x = 1;');
    expect(result.content[0]?.text).toContain('=== src/missing.ts ===\nERROR:');
  });

  it('commits multiple file writes and deletions in a single request', async () => {
    routes = [{ match: '/src', method: 'POST', status: 201, text: '' }];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_commit_files')!({
      workspace: 'acme',
      repoSlug: 'api',
      branch: 'main',
      files: [
        { path: 'docs/a.md', content: '# A' },
        { path: 'docs/b.md', content: '# B' },
      ],
      delete: ['docs/old.md'],
      message: 'Batch update docs',
    });

    expect(result.isError).not.toBe(true);
    const post = requests.find((request) => request.method === 'POST');
    const form = new URLSearchParams(post?.form ?? '');
    expect(form.get('docs/a.md')).toBe('# A');
    expect(form.get('docs/b.md')).toBe('# B');
    expect(form.getAll('files')).toEqual(['docs/old.md']);
    expect(form.get('message')).toBe('Batch update docs');
    expect(form.get('branch')).toBe('main');
  });

  it('says how many more code search matches exist across further pages', async () => {
    routes = [
      {
        match: '/search/code',
        body: {
          size: 45,
          page: 1,
          pagelen: 10,
          values: [
            {
              file: { path: 'src/foo.py', commit: { repository: { full_name: 'acme/api' } } },
              content_matches: [],
            },
          ],
        },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_search_code')!({ workspace: 'acme', query: 'foo' });

    expect(result.content[0]?.text).toContain('35 more matches across further pages');
  });

  it('says nothing more once the last page of code search results is reached', async () => {
    routes = [
      {
        match: '/search/code',
        body: { size: 1, page: 1, pagelen: 10, values: [{ file: { path: 'a.py' } }] },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_search_code')!({ workspace: 'acme', query: 'foo' });

    expect(result.content[0]?.text).not.toContain('more match');
  });

  it('passes page through to the code search request', async () => {
    routes = [{ match: '/search/code', body: { size: 1, page: 2, pagelen: 10, values: [] } }];
    const tools = await toolsOf();
    await tools.get('bitbucket_search_code')!({ workspace: 'acme', query: 'foo', page: 2 });

    const request = requests.find((entry) => entry.path.includes('/search/code'));
    expect(request?.path).toContain('page=2');
  });
});

describe('projects and access', () => {
  it('admin tools register only on the admin scopes, never by default bundles', async () => {
    const tools = await toolsOf(['account', 'repository', 'project', 'pullrequest']);
    expect(tools.has('bitbucket_get_project')).toBe(true);
    expect(tools.has('bitbucket_create_project')).toBe(false);
    expect(tools.has('bitbucket_grant_repository_permission')).toBe(false);
    // Permission LISTINGS are access configuration — admin's business too.
    expect(tools.has('bitbucket_list_project_permissions')).toBe(false);

    const adminTools = await toolsOf(['project:admin', 'repository:admin']);
    expect(adminTools.has('bitbucket_create_project')).toBe(true);
    expect(adminTools.has('bitbucket_delete_project')).toBe(true);
    expect(adminTools.has('bitbucket_grant_repository_permission')).toBe(true);
    expect(adminTools.has('bitbucket_revoke_repository_permission')).toBe(true);
  });

  it('creates a project private by default', async () => {
    routes = [{ match: '/projects', method: 'POST', body: { name: 'Mars', key: 'MARS' } }];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_create_project')!({
      workspace: 'acme',
      name: 'Mars',
      key: 'MARS',
    });

    expect(result.isError).not.toBe(true);
    const post = requests.find((request) => request.method === 'POST');
    expect(post?.json).toEqual({ name: 'Mars', key: 'MARS', is_private: true });
    expect(result.content[0]?.text).toContain('Created project Mars (MARS)');
  });

  it('a rename keeps the fields it was not asked to change (the PUT is an upsert)', async () => {
    routes = [
      {
        match: '/projects/MARS',
        method: 'GET',
        body: { name: 'Mars', key: 'MARS', description: 'red planet', is_private: true },
      },
      { match: '/projects/MARS', method: 'PUT', body: { name: 'Mars Rover', key: 'MARS' } },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_update_project')!({
      workspace: 'acme',
      projectKey: 'MARS',
      name: 'Mars Rover',
    });

    expect(result.isError).not.toBe(true);
    const put = requests.find((request) => request.method === 'PUT');
    expect(put?.json).toEqual({
      name: 'Mars Rover',
      key: 'MARS',
      description: 'red planet',
      is_private: true,
    });
  });

  it('grants repository access to a user by id', async () => {
    routes = [
      {
        match: '/permissions-config/users/',
        method: 'PUT',
        body: { permission: 'write' },
      },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_grant_repository_permission')!({
      workspace: 'acme',
      repoSlug: 'api',
      userId: '{u-42}',
      permission: 'write',
    });

    expect(result.isError).not.toBe(true);
    const put = requests.find((request) => request.method === 'PUT');
    expect(put?.path).toBe(
      `/repositories/acme/api/permissions-config/users/${encodeURIComponent('{u-42}')}`
    );
    expect(put?.json).toEqual({ permission: 'write' });
  });

  it('refuses a grant that names both a user and a group, or neither', async () => {
    const tools = await toolsOf();
    const both = await tools.get('bitbucket_grant_repository_permission')!({
      workspace: 'acme',
      repoSlug: 'api',
      userId: '{u-42}',
      group: 'developers',
      permission: 'read',
    });
    const neither = await tools.get('bitbucket_grant_repository_permission')!({
      workspace: 'acme',
      repoSlug: 'api',
      permission: 'read',
    });

    expect(both.isError).toBe(true);
    expect(neither.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it('the project permission listing says where the write actually lives', async () => {
    // Bitbucket refuses PROJECT-permission writes from OAuth integrations
    // outright — the listing must say so, or an agent reads it as an
    // invitation to try.
    routes = [
      {
        match: '/permissions-config/users',
        body: {
          values: [{ permission: 'admin', user: { display_name: 'Scott', uuid: '{u-1}' } }],
        },
      },
      { match: '/permissions-config/groups', body: { values: [] } },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_list_project_permissions')!({
      workspace: 'acme',
      projectKey: 'MARS',
    });

    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.text).toContain('Scott — admin');
    expect(result.content[0]?.text).toContain('bitbucket_grant_repository_permission');
  });
});

describe('pipelines', () => {
  it('triggers the default pipeline on a branch', async () => {
    routes = [{ match: '/pipelines', method: 'POST', body: { build_number: 12, uuid: '{p-1}' } }];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_trigger_pipeline')!({
      workspace: 'acme',
      repoSlug: 'api',
      ref: 'main',
    });

    expect(result.isError).not.toBe(true);
    const post = requests.find((request) => request.method === 'POST');
    expect(post?.json).toEqual({
      target: { type: 'pipeline_ref_target', ref_type: 'branch', ref_name: 'main' },
    });
    expect(result.content[0]?.text).toContain('#12');
  });

  it('a custom pipeline travels as a selector', async () => {
    routes = [{ match: '/pipelines', method: 'POST', body: { build_number: 13, uuid: '{p-2}' } }];
    const tools = await toolsOf();
    await tools.get('bitbucket_trigger_pipeline')!({
      workspace: 'acme',
      repoSlug: 'api',
      ref: 'main',
      pattern: 'deploy-staging',
    });

    const post = requests.find((request) => request.method === 'POST');
    expect(post?.json).toMatchObject({
      target: { selector: { type: 'custom', pattern: 'deploy-staging' } },
    });
  });

  it('the trigger preview never triggers — the card does', async () => {
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_trigger_pipeline_preview')!({
      workspace: 'acme',
      repoSlug: 'api',
      ref: 'main',
    });

    expect(requests).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      confirmTool: 'bitbucket_trigger_pipeline_confirm',
    });
  });

  it('re-runs an earlier run on its own commit and custom pipeline', async () => {
    routes = [
      {
        match: '/pipelines/',
        body: {
          build_number: 12,
          target: {
            type: 'pipeline_ref_target',
            ref_type: 'branch',
            ref_name: 'main',
            commit: { hash: 'abc123def456' },
            selector: { type: 'custom', pattern: 'deploy-staging' },
          },
        },
      },
      { match: '/pipelines', method: 'POST', body: { build_number: 14, uuid: '{p-3}' } },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_rerun_pipeline')!({
      workspace: 'acme',
      repoSlug: 'api',
      pipelineUuid: 'p-1',
    });

    expect(result.isError).not.toBe(true);
    const post = requests.find((request) => request.method === 'POST');
    expect(post?.json).toEqual({
      target: {
        type: 'pipeline_commit_target',
        commit: { type: 'commit', hash: 'abc123def456' },
        ref_type: 'branch',
        ref_name: 'main',
        selector: { type: 'custom', pattern: 'deploy-staging' },
      },
    });
    expect(result.content[0]?.text).toContain('#14');
  });

  it('re-runs on the ref’s newest commit when asked for the latest', async () => {
    routes = [
      {
        match: '/pipelines/',
        body: {
          build_number: 12,
          target: { ref_type: 'tag', ref_name: 'v1', commit: { hash: 'abc' } },
        },
      },
      { match: '/pipelines', method: 'POST', body: { build_number: 15, uuid: '{p-4}' } },
    ];
    const tools = await toolsOf();
    await tools.get('bitbucket_rerun_pipeline')!({
      workspace: 'acme',
      repoSlug: 'api',
      pipelineUuid: 'p-1',
      latest: true,
    });

    const post = requests.find((request) => request.method === 'POST');
    expect(post?.json).toEqual({
      target: { type: 'pipeline_ref_target', ref_type: 'tag', ref_name: 'v1' },
    });
  });

  const pullRequestRun = {
    build_number: 7,
    target: {
      type: 'pipeline_pullrequest_target',
      source: 'fix-descriptions',
      destination: 'sandbox',
      commit: { type: 'commit', hash: 'f948103aaaaaaaa' },
      destination_commit: { hash: '6d2573fbbbbbbbb' },
      pullrequest: { id: 4, title: 'Shorten the descriptions' },
      selector: { type: 'pull-requests', pattern: '**' },
    },
  };

  it('re-runs a pull request’s run as the pull request, on the commits it had', async () => {
    routes = [
      { match: '/pipelines/', body: pullRequestRun },
      { match: '/pipelines', method: 'POST', body: { build_number: 8, uuid: '{p-5}' } },
    ];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_rerun_pipeline')!({
      workspace: 'acme',
      repoSlug: 'api',
      pipelineUuid: 'p-1',
    });

    expect(result.isError).not.toBe(true);
    const post = requests.find((request) => request.method === 'POST');
    expect(post?.json).toEqual({
      target: {
        type: 'pipeline_pullrequest_target',
        source: 'fix-descriptions',
        destination: 'sandbox',
        destination_commit: { hash: '6d2573fbbbbbbbb' },
        commit: { hash: 'f948103aaaaaaaa' },
        pullrequest: { id: '4' },
        selector: { type: 'pull-requests', pattern: '**' },
      },
    });
    expect(result.content[0]?.text).toContain('#8 on pull request #4 at f948103aaaaa');
  });

  it('re-runs a pull request on its commits of now when asked for the latest', async () => {
    routes = [
      { match: '/pipelines/', body: pullRequestRun },
      {
        match: '/pullrequests/4',
        body: {
          id: 4,
          source: { branch: { name: 'fix-descriptions' }, commit: { hash: '39c89e8' } },
          destination: { branch: { name: 'main' }, commit: { hash: 'aaa1111' } },
        },
      },
      { match: '/pipelines', method: 'POST', body: { build_number: 9, uuid: '{p-6}' } },
    ];
    const tools = await toolsOf();
    await tools.get('bitbucket_rerun_pipeline')!({
      workspace: 'acme',
      repoSlug: 'api',
      pipelineUuid: 'p-1',
      latest: true,
    });

    const post = requests.find((request) => request.method === 'POST');
    expect(post?.json).toMatchObject({
      target: {
        source: 'fix-descriptions',
        destination: 'main',
        commit: { hash: '39c89e8' },
        destination_commit: { hash: 'aaa1111' },
      },
    });
  });

  it('starts nothing when the pull request cannot be read for its latest commit', async () => {
    routes = [{ match: '/pipelines/', body: pullRequestRun }];
    const tools = await toolsOf();
    const result = await tools.get('bitbucket_rerun_pipeline')!({
      workspace: 'acme',
      repoSlug: 'api',
      pipelineUuid: 'p-1',
      latest: true,
    });

    expect(result.isError).toBe(true);
    expect(requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('starts nothing when the run does not say what it ran on', async () => {
    const tools = await toolsOf();
    for (const target of [{ type: 'pipeline_pullrequest_target' }, {}]) {
      routes = [{ match: '/pipelines/', body: { target } }];
      const result = await tools.get('bitbucket_rerun_pipeline')!({
        workspace: 'acme',
        repoSlug: 'api',
        pipelineUuid: 'p-1',
      });
      expect(result.isError).toBe(true);
    }
    expect(requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('normalizes bare uuids into brace form for pipeline paths', async () => {
    routes = [
      { match: '/steps', body: { values: [] } },
      { match: '/pipelines/', body: {} },
    ];
    const tools = await toolsOf();
    await tools.get('bitbucket_get_pipeline')!({
      workspace: 'acme',
      repoSlug: 'api',
      pipelineUuid: 'abc-123',
    });

    expect(requests[0]?.path).toContain(encodeURIComponent('{abc-123}'));
  });
});
