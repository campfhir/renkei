/**
 * Concurrent chats in a code space, on a test database: every chat works
 * in a worktree of its own on the sandbox worker. Reached through a chat,
 * the tree route reads THAT chat's worktree — never the space's base
 * clone or another chat's — and a chat that is not the space's is not
 * reachable through it; deleting a chat (DELETE /api/chat/chats/:id) takes
 * its worktree with it and only its own. code-concurrent-chats.spec.ts
 * checked these through the sandbox stub before. The worktrees' isolation
 * itself (git) is the worker's (apps/worker-sandbox); the stub the browser
 * suite runs only imitates it, so nothing here or there needs real git.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));
jest.mock('@renkei/sandbox-client', () => ({
  ...jest.requireActual<object>('@renkei/sandbox-client'),
  sandboxWorkspacesEnabled: jest.fn(async () => true),
  sbWorkspaceGet: jest.fn(),
  sbWorkspaceLs: jest.fn(),
  sbWorkspaceDelete: jest.fn(async () => ({ ok: true, val: undefined })),
}));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { GET } from './route';
import { GET as spaceTree } from '../../../tree/route';
import { DELETE as deleteChat } from '@/app/api/chat/chats/[chatId]/route';

const { getSessionFromRequest: mockSession } = jest.requireMock<{
  getSessionFromRequest: jest.Mock;
}>('@/lib/session');
const sandbox = jest.requireMock<{
  sbWorkspaceGet: jest.Mock;
  sbWorkspaceLs: jest.Mock;
  sbWorkspaceDelete: jest.Mock;
}>('@renkei/sandbox-client');

const ME = 'coder@example.com';

/** The sandbox worker's workspaces: the space's base clone and each chat's worktree. */
const BASE = '00000000-0000-4000-8000-00000000ba5e';
const FIRST = '00000000-0000-4000-8000-000000000001';
const SECOND = '00000000-0000-4000-8000-000000000002';

/** What each checkout holds: the base clone, and a file only the first chat made. */
const FILES: Record<string, string[]> = {
  [BASE]: ['README.md'],
  [FIRST]: ['README.md', 'only-in-first.txt'],
  [SECOND]: ['README.md'],
};

function workspace(id: string) {
  return {
    id,
    provider: 'bitbucket',
    repoFullName: 'acme/ledger-service',
    parentId: id === BASE ? null : BASE,
    branch: id === BASE ? 'main' : `renkei/${id}`,
    status: 'ready',
    error: null,
    sizeBytes: 0,
    createdAt: '2026-11-01T00:00:00.000Z',
    lastUsedAt: '2026-11-01T00:00:00.000Z',
    expiresAt: '2026-12-01T00:00:00.000Z',
    worker: null,
  };
}

let spaceId: string;
let firstChatId: string;
let secondChatId: string;

useTestDataStore();

beforeEach(async () => {
  jest.clearAllMocks();
  mockSession.mockResolvedValue({ subject: ME, roles: ['renkei-user'] });
  sandbox.sbWorkspaceGet.mockImplementation(async (_target: unknown, id: string) => ({
    ok: true,
    val: workspace(id),
  }));
  sandbox.sbWorkspaceLs.mockImplementation(
    async (_target: unknown, { id, path }: { id: string; path: string }) => ({
      ok: true,
      val: {
        path,
        entries: (FILES[id] ?? []).map((name) => ({ path: name, kind: 'file', size: 1 })),
      },
    })
  );

  const store = getDataStore();
  spaceId = await store.spaces.create({
    ownerSubject: ME,
    name: 'Ledger service',
    description: null,
    toolConfig: null,
    repo: { provider: 'bitbucket', fullName: 'acme/ledger-service', branch: 'main' },
  });
  await store.spaces.update(spaceId, { workspaceId: BASE });
  const chat = () =>
    store.chats.create({
      ownerSubject: ME,
      spaceId,
      llmModelId: null,
      toolConfig: null,
      thinkingEnabled: false,
      autoMode: true,
    });
  firstChatId = await chat();
  secondChatId = await chat();
  await store.chats.setWorkspace(firstChatId, FIRST);
  await store.chats.setWorkspace(secondChatId, SECOND);
});

async function treeOf(chatId?: string): Promise<{ status: number; paths: string[] }> {
  const url = chatId
    ? `http://test.local/api/code/spaces/${spaceId}/chats/${chatId}/tree?path=`
    : `http://test.local/api/code/spaces/${spaceId}/tree?path=`;
  const response = chatId
    ? await GET(new NextRequest(url), { params: Promise.resolve({ spaceId, chatId }) })
    : await spaceTree(new NextRequest(url), { params: Promise.resolve({ spaceId }) });
  if (!response.ok) return { status: response.status, paths: [] };
  const body: { entries: { path: string }[] } = await response.json();
  return { status: response.status, paths: body.entries.map((entry) => entry.path) };
}

describe('two chats in one code space', () => {
  it('a file made in one chat’s worktree is in that chat’s tree and not the other’s', async () => {
    expect((await treeOf(firstChatId)).paths).toContain('only-in-first.txt');
    expect((await treeOf(secondChatId)).paths).not.toContain('only-in-first.txt');
    // Each chat's tree is read from its own worktree.
    expect(sandbox.sbWorkspaceLs.mock.calls.map(([, { id }]) => id)).toEqual([FIRST, SECOND]);
  });

  it('the space’s own tree is the base clone, which no chat edits', async () => {
    const base = await treeOf();
    expect(base.paths).toEqual(['README.md']);
    expect(sandbox.sbWorkspaceLs).toHaveBeenCalledWith(
      { subject: `code-project:${spaceId}` },
      { id: BASE, path: '' }
    );
  });

  it('a chat that is not this space’s is not reachable through it', async () => {
    const stranger = await treeOf('00000000-0000-4000-8000-000000000000');
    expect(stranger.status).toBe(404);
    const elsewhere = await getDataStore().chats.create({
      ownerSubject: ME,
      spaceId: null,
      llmModelId: null,
      toolConfig: null,
      thinkingEnabled: false,
      autoMode: true,
    });
    expect((await treeOf(elsewhere)).status).toBe(404);
    expect(sandbox.sbWorkspaceLs).not.toHaveBeenCalled();
  });

  it('deleting a chat takes its worktree with it, and only its own', async () => {
    const response = await deleteChat(
      new NextRequest(`http://test.local/api/chat/chats/${firstChatId}`, { method: 'DELETE' }),
      { params: Promise.resolve({ chatId: firstChatId }) }
    );
    expect(response.status).toBe(200);
    expect(sandbox.sbWorkspaceDelete).toHaveBeenCalledTimes(1);
    expect(sandbox.sbWorkspaceDelete).toHaveBeenCalledWith(
      { subject: `code-project:${spaceId}` },
      FIRST
    );
    // The other chat still reads its worktree.
    expect((await treeOf(secondChatId)).status).toBe(200);
  });
});
