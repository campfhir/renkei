import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { ANN, BOB, CHAT, SPACE, at, chatWorld, spaceRow, uid } from '../chats/fixtures';

function memo(n: number, spaceId: string, minute: number, kind = 'entry') {
  return {
    id: uid(800 + n),
    space_id: spaceId,
    kind,
    content: `sealed-${n}`,
    author_subject: n % 2 ? ANN : BOB,
    chat_id: n === 1 ? CHAT.annA : null,
    created_at: at(minute),
    updated_at: at(minute),
  };
}

const fixture = {
  ...chatWorld(),
  space_memories: [
    memo(1, SPACE.annChat, 1),
    memo(2, SPACE.annChat, 3),
    memo(3, SPACE.annChat, 3),
    memo(4, SPACE.annChat, 2, 'summary'),
    memo(5, SPACE.bobChat, 4),
  ],
};
const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
const beta = {
  kind: 'code',
  repo_provider: 'github',
  repo_full_name: 'acme/beta',
  repo_branch: 'main',
};

export const spaceScenarios: Scenario<DataStore>[] = [
  {
    method: 'spaces.get',
    name: 'chat and code spaces; missing',
    fixture,
    run: async (store) => [
      await store.spaces.get(SPACE.annChat),
      await store.spaces.get(SPACE.annCode),
      await store.spaces.get(uid(999)),
    ],
  },
  {
    method: 'spaces.listOwned',
    name: 'newest first with id ties',
    fixture,
    run: async (store) => [
      ids(await store.spaces.listOwned(ANN)),
      ids(await store.spaces.listOwned('nobody')),
    ],
  },
  {
    method: 'spaces.listByRepository',
    name: 'every space on the repository whatever the name’s case, oldest first; another host’s is not it',
    fixture: {
      spaces: [
        spaceRow({ id: uid(151), owner_subject: BOB, name: 'bob’s', created_at: at(5), ...beta }),
        spaceRow({ id: uid(152), owner_subject: ANN, name: 'ann’s', created_at: at(2), ...beta }),
        spaceRow({
          id: uid(153),
          owner_subject: ANN,
          name: 'typed in capitals',
          created_at: at(5),
          ...beta,
          repo_full_name: 'Acme/Beta',
        }),
        spaceRow({
          id: uid(154),
          owner_subject: ANN,
          name: 'on bitbucket',
          ...beta,
          repo_provider: 'atlassian-bitbucket',
        }),
        spaceRow({ id: uid(155), owner_subject: ANN, name: 'a chat space' }),
      ],
    },
    run: async (store) => [
      ids(await store.spaces.listByRepository('github', 'acme/beta')),
      ids(await store.spaces.listByRepository('github', 'ACME/beta')),
      ids(await store.spaces.listByRepository('atlassian-bitbucket', 'acme/beta')),
      await store.spaces.listByRepository('github', 'acme/elsewhere'),
    ],
  },
  {
    method: 'spaces.listByIds',
    name: 'by update or by name; unknown ids left out',
    fixture,
    run: async (store) => {
      const all = [SPACE.bobChat, SPACE.annCode, SPACE.annChat, uid(999)];
      return [
        ids(await store.spaces.listByIds(all)),
        (await store.spaces.listByIds(all, { orderBy: 'name' })).map((p) => p.name),
        await store.spaces.listByIds([]),
      ];
    },
  },
  {
    method: 'spaces.withGrantCounts',
    name: 'unexpired grants counted, none is zero',
    fixture,
    run: async (store) => [
      await store.spaces.withGrantCounts([SPACE.annChat, SPACE.annCode, SPACE.bobChat, uid(999)]),
      await store.spaces.withGrantCounts([]),
    ],
  },
  {
    method: 'spaces.create',
    name: 'chat, code and local code spaces',
    run: async (store) => {
      const chat = await store.spaces.create({
        ownerSubject: ANN,
        name: 'n',
        description: null,
        toolConfig: { connectors: [] },
      });
      const code = await store.spaces.create({
        ownerSubject: ANN,
        name: 'c',
        description: 'd',
        toolConfig: null,
        repo: { provider: 'github', fullName: 'a/b', branch: null },
      });
      const local = await store.spaces.create({
        ownerSubject: ANN,
        name: 'l',
        description: null,
        toolConfig: null,
        local: true,
      });
      const shape = (p: Awaited<ReturnType<DataStore['spaces']['get']>>) =>
        p && {
          kind: p.kind,
          name: p.name,
          description: p.description,
          instructions: p.instructions,
          toolConfig: p.toolConfig,
          repo: [p.repoProvider, p.repoFullName, p.repoBranch],
          workspaceId: p.workspaceId,
          local: p.local,
        };
      return [
        shape(await store.spaces.get(chat)),
        shape(await store.spaces.get(code)),
        shape(await store.spaces.get(local)),
      ];
    },
  },
  {
    method: 'spaces.update',
    name: 'fields set, others kept; missing is false',
    fixture,
    run: async (store) => {
      const results = [
        await store.spaces.update(SPACE.annChat, {
          name: 'renamed',
          instructions: null,
          toolConfig: null,
        }),
        await store.spaces.update(SPACE.annCode, {
          repo: { provider: 'github', fullName: 'acme/gamma', branch: null },
          workspaceId: null,
          instructions: 'sealed',
        }),
        await store.spaces.update(uid(999), { name: 'x' }),
      ];
      const [a, b] = await store.spaces.listByIds([SPACE.annChat, SPACE.annCode], {
        orderBy: 'name',
      });
      const strip = (p: typeof a) => p && { ...p, updatedAt: undefined };
      return { results, a: strip(a), b: strip(b) };
    },
  },
  {
    method: 'spaces.update',
    name: 'tool settings for its chats, set and read back, then cleared, updatedAt kept',
    fixture,
    run: async (store) => {
      const before = (
        await store.spaces.listByIds([SPACE.annChat], { orderBy: 'name' })
      )[0]?.updatedAt.toISOString();
      await store.spaces.update(SPACE.annChat, {
        toolPermissions: { allow: ['jira_create_issue'], ask: ['jira_search'] },
        keepUpdatedAt: true,
      });
      const [set] = await store.spaces.listByIds([SPACE.annChat], { orderBy: 'name' });
      await store.spaces.update(SPACE.annChat, {
        toolPermissions: null,
        keepUpdatedAt: true,
      });
      const [cleared] = await store.spaces.listByIds([SPACE.annChat], { orderBy: 'name' });
      return [
        set?.toolPermissions,
        set?.updatedAt.toISOString() === before,
        cleared?.toolPermissions,
      ];
    },
  },
  {
    method: 'spaces.update',
    name: 'a model of its own, set and then cleared',
    fixture: {
      ...fixture,
      llm_model_configs: [
        {
          id: uid(901),
          label: 'opus',
          provider: 'anthropic',
          model: 'model-1',
          base_url: null,
          settings: {},
          encrypted_secrets: 'sealed',
          enabled: true,
          is_default: true,
          created_at: at(0),
          updated_at: at(0),
        },
      ],
    },
    run: async (store) => {
      const before = (await store.spaces.get(SPACE.annCode))?.llmModelId;
      await store.spaces.update(SPACE.annCode, { llmModelId: uid(901) });
      const set = (await store.spaces.get(SPACE.annCode))?.llmModelId;
      await store.spaces.update(SPACE.annCode, { name: 'still set' });
      const kept = (await store.spaces.get(SPACE.annCode))?.llmModelId;
      await store.spaces.update(SPACE.annCode, { llmModelId: null });
      const cleared = (await store.spaces.get(SPACE.annCode))?.llmModelId;
      return { before, set, kept, cleared };
    },
  },
  {
    method: 'spaces.update',
    name: 'keepUpdatedAt leaves the timestamp; a plain update moves it',
    fixture,
    run: async (store) => {
      const before = await store.spaces.get(SPACE.annChat);
      await store.spaces.update(SPACE.annChat, {
        description: 'quiet',
        keepUpdatedAt: true,
      });
      const quiet = await store.spaces.get(SPACE.annChat);
      await store.spaces.update(SPACE.annChat, { description: 'loud' });
      const loud = await store.spaces.get(SPACE.annChat);
      return {
        quietDescription: quiet?.description,
        kept: quiet?.updatedAt.getTime() === before?.updatedAt.getTime(),
        moved: (loud?.updatedAt.getTime() ?? 0) > (before?.updatedAt.getTime() ?? 0),
      };
    },
  },
  {
    method: 'spaces.delete',
    name: 'owner only; memory goes, chats stay outside',
    fixture,
    run: async (store) => [
      await store.spaces.delete(BOB, SPACE.annChat),
      await store.spaces.delete(ANN, SPACE.annChat),
      await store.spaces.get(SPACE.annChat),
      await store.spaces.listMemory(SPACE.annChat, 10),
      (await store.chats.get(CHAT.annA))?.spaceId,
    ],
  },
  {
    method: 'spaces.listMemory',
    name: 'newest first, ties by id, bounded',
    fixture,
    run: async (store) => [
      await store.spaces.listMemory(SPACE.annChat, 10),
      ids(await store.spaces.listMemory(SPACE.annChat, 2)),
      await store.spaces.listMemory(SPACE.annCode, 10),
    ],
  },
  {
    method: 'spaces.appendMemory',
    name: 'appends and trims the oldest entries beyond keep',
    fixture,
    run: async (store) => {
      await store.spaces.appendMemory({
        spaceId: SPACE.annChat,
        content: 'sealed-new',
        authorSubject: ANN,
        chatId: CHAT.annA,
        keep: 2,
      });
      const rows = await store.spaces.listMemory(SPACE.annChat, 10);
      return {
        rows: rows.map((r) => [r.kind, r.content, r.chatId]),
        bob: ids(await store.spaces.listMemory(SPACE.bobChat, 10)),
      };
    },
  },
  {
    method: 'spaces.forgetMemory',
    name: 'by id within the space, or all',
    fixture,
    run: async (store) => [
      await store.spaces.forgetMemory(SPACE.annChat, { kind: 'entries', ids: [] }),
      await store.spaces.forgetMemory(SPACE.annChat, {
        kind: 'entries',
        ids: [uid(801), uid(805)],
      }),
      ids(await store.spaces.listMemory(SPACE.annChat, 10)),
      await store.spaces.forgetMemory(SPACE.annChat, { kind: 'all' }),
      ids(await store.spaces.listMemory(SPACE.bobChat, 10)),
    ],
  },
];
