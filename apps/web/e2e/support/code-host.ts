/**
 * invariant: the sandbox features and the code hosts' OAuth apps are
 * organization-wide, so they are switched on and left on, never off.
 *
 * why: the person's connection goes through the real connect flow. The
 * suite's app consents at once (fake OAuth,
 * packages/provider-grants/src/fake-oauth.ts) and lands on
 * /api/oauth/callback, where the grant is stored as production stores it.
 * The repository APIs the token is then used on are the sandbox stub's
 * (BITBUCKET_API_BASE_URL, GITHUB_API_BASE_URL).
 *
 * invariant: `setUpCode` needs the page's person to be an operator; remove
 * its model with `removeModel` afterwards.
 */

import type { APIRequestContext, Page } from '@playwright/test';
import { APP_BASE_URL } from '../constants';
import { createPerson } from './person';
import { addStubModel } from './stub-model';

async function ok(
  response: Awaited<ReturnType<APIRequestContext['get']>>,
  what: string
): Promise<unknown> {
  if (!response.ok()) {
    throw new Error(`${what} answered ${response.status()}: ${await response.text()}`);
  }
  return response.json().catch(() => null);
}

function field(body: unknown, name: string): unknown {
  return typeof body === 'object' && body !== null && name in body
    ? Reflect.get(body, name)
    : undefined;
}

const HOSTS = {
  bitbucket: {
    admin: '/api/admin/connectors/atlassian-bitbucket',
    registration: {
      clientId: 'e2e-bitbucket-client',
      clientSecret: 'e2e-bitbucket-secret',
      // why: every scope the catalog offers, the admin bundle included (the
      // Pipelines switch stands on it): a connect without narrowing gets them all.
      scopes:
        'account repository space repository:write pullrequest pullrequest:write ' +
        'project:admin repository:admin pipeline pipeline:write pipeline:variable',
    },
    authorize: '/api/atlassian-bitbucket/authorize',
  },
  github: {
    admin: '/api/admin/connectors/github',
    registration: {
      clientId: 'e2e-github-client',
      clientSecret: 'e2e-github-secret',
      // why: the catalog's non-default bundle too, Configure Actions, which
      // the Actions page's switch and variables stand on.
      scopes:
        'repository repository:write pullrequest pullrequest:write actions actions:write ' +
        'actions:configure',
    },
    authorize: '/api/github/authorize',
  },
} as const;

export type CodeHost = keyof typeof HOSTS;

/**
 * why: an operator of the helper's own does this, so the spec's person
 * keeps the roles it asked for.
 */
export async function prepareCodeHost(request: APIRequestContext): Promise<void> {
  const operator = await createPerson(request, {
    roles: ['renkei-user', 'renkei-operator'],
    displayName: 'Code host operator',
  });
  const headers = operator.headers;
  await ok(
    await request.put(`${APP_BASE_URL}/api/admin/org-settings`, {
      headers,
      data: {
        sandboxBrowserEnabled: true,
        sandboxChartsEnabled: true,
        sandboxWorkspacesEnabled: true,
        sandboxServicesEnabled: true,
      },
    }),
    'PUT /api/admin/org-settings'
  );
  for (const host of Object.values(HOSTS)) {
    const current = await ok(
      await request.get(`${APP_BASE_URL}${host.admin}`, { headers }),
      `GET ${host.admin}`
    );
    const scopes = field(current, 'scopes');
    const wantsScopes = 'scopes' in host.registration ? host.registration.scopes : null;
    // why: a registration written before it named scopes (or an older list) is
    // written again: the same values, from every spec.
    if (
      field(current, 'enabled') !== true ||
      field(current, 'hasClientSecret') !== true ||
      (wantsScopes !== null && host.admin.endsWith('/github') && scopes !== wantsScopes)
    ) {
      await ok(
        await request.put(`${APP_BASE_URL}${host.admin}`, {
          headers,
          data: host.registration,
        }),
        `PUT ${host.admin}`
      );
    }
  }
}

/**
 * invariant: ends on /connectors.
 *
 * why: the suite's fake consent sends the browser straight back to the
 * callback, and every person is their own fake account.
 */
export async function connectCodeHost(page: Page, which: CodeHost): Promise<void> {
  await page.goto(HOSTS[which].authorize);
  await page.waitForURL(/\/connectors(\?|$)/, { timeout: 30_000 });
}

export async function connectBitbucket(page: Page): Promise<void> {
  await connectCodeHost(page, 'bitbucket');
}

export interface CodeSpaceInput {
  /** invariant: Bitbucket unless named. */
  provider?: 'atlassian-bitbucket' | 'github';
  name: string;
  repository: string;
  branch?: string;
  description?: string;
  instructions?: string;
  env?: string;
}

export async function createCodeSpace(
  request: APIRequestContext,
  input: CodeSpaceInput
): Promise<string> {
  const body = await ok(
    await request.post('/api/code/spaces', {
      data: { provider: 'atlassian-bitbucket', ...input },
    }),
    'POST /api/code/spaces'
  );
  const id = field(body, 'spaceId');
  if (typeof id !== 'string') throw new Error(`no spaceId in ${JSON.stringify(body)}`);
  return id;
}

export async function createChat(
  request: APIRequestContext,
  input: { spaceId?: string; title?: string; llmModelId?: string }
): Promise<string> {
  const { title, ...create } = input;
  const body = await ok(
    await request.post('/api/chat/chats', { data: create }),
    'POST /api/chat/chats'
  );
  const id = field(body, 'chatId');
  if (typeof id !== 'string') throw new Error(`no chatId in ${JSON.stringify(body)}`);
  if (title) {
    await ok(
      await request.patch(`/api/chat/chats/${id}`, { data: { title } }),
      'PATCH /api/chat/chats/:id'
    );
  }
  return id;
}

/**
 * invariant: in a code space the first turn clones the repository and gives
 * the chat its worktree (lib/code/turn.ts) before the model answers. A call
 * the turn parks behind a permission ask is allowed once, as the person's
 * "Allow" does.
 */
export async function askAndWait(
  request: APIRequestContext,
  chatId: string,
  input: { text: string; llmModelId: string },
  timeoutMs = 60_000
): Promise<void> {
  await ok(
    await request.post(`/api/chat/chats/${chatId}/turns`, { data: input }),
    'POST /api/chat/chats/:id/turns'
  );
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const body = await ok(
      await request.get(`/api/chat/chats/${chatId}`),
      'GET /api/chat/chats/:id'
    );
    const chat = field(body, 'chat');
    const messages = field(body, 'messages');
    const active = field(chat, 'activeTurn');
    if (active === null && Array.isArray(messages) && messages.length > 1) return;
    const parked = field(active, 'pendingPermission');
    const toolUseId = field(parked, 'toolUseId');
    if (typeof toolUseId === 'string') {
      await ok(
        await request.post(`/api/chat/chats/${chatId}/turns/${field(active, 'id')}/permission`, {
          data: { toolUseId, decision: 'once' },
        }),
        'POST …/permission'
      );
      continue;
    }
    // why: the server answers in a few milliseconds, so ask again soon.
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`the turn in chat ${chatId} did not finish in ${timeoutMs}ms`);
}

/** invariant: the page's person must be an operator. */
export async function setUpCode(
  page: Page,
  request: APIRequestContext,
  tag: string
): Promise<string> {
  await prepareCodeHost(request);
  await connectBitbucket(page);
  return addStubModel(page.request, tag);
}

export interface StagedCodeSpace {
  spaceId: string;
  /** invariant: in the order their titles were given. */
  chatIds: string[];
}

/**
 * why: with `clone`, a turn is asked in each chat first, so the space has
 * its checkout and every chat its own worktree, as a first chat leaves them.
 */
export async function stageCodeSpace(
  request: APIRequestContext,
  input: CodeSpaceInput & { chats?: string[]; clone?: boolean; llmModelId: string }
): Promise<StagedCodeSpace> {
  const { chats = [], clone = false, llmModelId, ...space } = input;
  const spaceId = await createCodeSpace(request, space);
  const chatIds: string[] = [];
  for (const title of chats) {
    const chatId = await createChat(request, { spaceId, title, llmModelId });
    if (clone) await askAndWait(request, chatId, { text: 'Clone it, please.', llmModelId });
    chatIds.push(chatId);
  }
  return { spaceId, chatIds };
}

export interface StagedEnvironment {
  name: string;
  production?: boolean;
  branches: string[];
}

export async function assignEnvironments(
  request: APIRequestContext,
  spaceId: string,
  environments: StagedEnvironment[] = [{ name: 'production', production: true, branches: ['main'] }]
): Promise<void> {
  await ok(
    await request.put(`/api/code/spaces/${spaceId}/environments`, {
      data: {
        environments: environments.map((environment) => ({
          production: false,
          ...environment,
        })),
      },
    }),
    'PUT /api/code/spaces/:id/environments'
  );
}

export function pipelineTab(spaceId: string, environment = 'production', branch = 'main'): string {
  return `/code/${spaceId}/environments?env=${encodeURIComponent(environment)}&branch=${encodeURIComponent(branch)}`;
}
