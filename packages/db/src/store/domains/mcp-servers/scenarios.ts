import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import type { McpServerRecord } from './types';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));

function server(n: number, name: string, extra: Record<string, unknown> = {}) {
  return {
    id: id(n),
    slug: `server-${n}`,
    name,
    url: `https://mcp${n}.example.test/mcp`,
    created_at: at(n),
    updated_at: at(n),
    ...extra,
  };
}

const fixture = {
  mcp_servers: [
    server(1, 'linear', {
      auth_mode: 'none',
      oauth: { issuer: 'https://issuer.test', scopes: ['a'] },
      client_id: 'cid',
      encrypted_client_secret: 'sealed',
      scopes: 'read write',
    }),
    server(2, 'atlas', {
      enabled: false,
      context: 'Docs search',
      auth_mode: 'org',
      org_auth_kind: 'header',
      org_auth_header: 'x-api-key',
      encrypted_org_credential: 'sealed key',
      icon_url: 'https://atlas.example.test/logo.png',
      icon_type: 'image/png',
    }),
    server(4, 'atlas b'),
    server(3, 'atlas b'),
  ],
  mcp_server_icons: [
    { server_id: id(2), content_type: 'image/png', data: 'cGljdHVyZQ==', updated_at: at(2) },
  ],
  mcp_user_tool_lists: [
    {
      server_id: id(3),
      subject: 'ann',
      tools: [{ name: 'search', readOnly: true }],
      fetched_at: at(10),
    },
    { server_id: id(1), subject: 'ann', tools: [], fetched_at: at(11) },
    {
      server_id: id(1),
      subject: 'bob',
      tools: [{ name: 'x' }],
      fetched_at: at(12),
    },
  ],
};

/** why: now() picked the timestamps, so they are left out. */
function stable(record: McpServerRecord | null) {
  if (!record) return null;
  const { createdAt: _c, updatedAt: _u, id: _id, ...rest } = record;
  return rest;
}

const fresh = {
  slug: 'fresh',
  name: 'fresh',
  url: 'https://fresh.test/sse',
  transport: 'sse',
  authMode: 'oauth',
  context: 'ctx',
  scopes: null,
  clientId: null,
  encryptedClientSecret: null,
  enabled: true,
};

const freshOrg = {
  ...fresh,
  slug: 'fresh_org',
  authMode: 'org',
  orgAuthKind: 'header',
  orgAuthHeader: 'x-api-key',
  encryptedOrgCredential: 'sealed',
  iconUrl: 'https://fresh.test/icon.png',
};

export const mcpServerScenarios: Scenario<DataStore>[] = [
  {
    method: 'mcpServers.list',
    name: 'by name under collation, ties by id',
    fixture,
    run: async (store) => store.mcpServers.list(),
  },
  {
    method: 'mcpServers.list',
    name: 'empty',
    run: async (store) => store.mcpServers.list(),
  },
  {
    method: 'mcpServers.get',
    name: 'by id, unknown is null',
    fixture,
    run: async (store) => [await store.mcpServers.get(id(1)), await store.mcpServers.get(id(9))],
  },
  {
    method: 'mcpServers.getBySlug',
    name: 'exact slug only',
    fixture,
    run: async (store) => [
      (await store.mcpServers.getBySlug('server-2'))?.id,
      await store.mcpServers.getBySlug('SERVER-2'),
    ],
  },
  {
    method: 'mcpServers.create',
    name: 'defaults filled, a taken slug refused with 23505',
    fixture,
    run: async (store) => {
      const created = await store.mcpServers.create(fresh);
      const again = await store.mcpServers.create({ ...fresh, slug: 'server-1' }).then(
        () => 'accepted',
        (e: { code?: string }) => e.code
      );
      return {
        created: stable(created),
        read: stable(await store.mcpServers.get(created.id)),
        again,
        org: stable(await store.mcpServers.create(freshOrg)),
        count: (await store.mcpServers.list()).length,
      };
    },
  },
  {
    method: 'mcpServers.update',
    name: 'patches given fields, clears to null, unknown id is null',
    fixture,
    run: async (store) => [
      stable(
        await store.mcpServers.update(id(1), {
          name: 'linear 2',
          encryptedClientSecret: null,
          oauth: null,
          enabled: false,
        })
      ),
      stable(await store.mcpServers.update(id(2), { oauth: { issuer: 'x' }, scopes: 's' })),
      stable(await store.mcpServers.update(id(3), {})),
      stable(
        await store.mcpServers.update(id(4), {
          authMode: 'org',
          orgAuthKind: 'bearer',
          encryptedOrgCredential: 'sealed token',
          iconUrl: 'https://b.example.test/mark.svg',
        })
      ),
      stable(
        await store.mcpServers.update(id(2), {
          orgAuthKind: null,
          orgAuthHeader: null,
          encryptedOrgCredential: null,
          iconUrl: null,
        })
      ),
      await store.mcpServers.update(id(9), { name: 'x' }),
      (await store.mcpServers.list()).map((s) => s.name),
    ],
  },
  {
    method: 'mcpServers.delete',
    name: 'takes the tool lists with it',
    fixture,
    run: async (store) => [
      await store.mcpServers.delete(id(1)),
      await store.mcpServers.delete(id(1)),
      (await store.mcpServers.listToolLists('ann')).map((l) => l.serverId),
      await store.mcpServers.listToolLists('bob'),
      await store.mcpServers.delete(id(2)),
      await store.mcpServers.getIcon(id(2)),
    ],
  },
  {
    method: 'mcpServers.setIcon',
    name: 'stores, replaces and removes the picture, and says so on the server',
    fixture,
    run: async (store) => {
      const stored = await store.mcpServers.setIcon(id(1), {
        contentType: 'image/svg+xml',
        data: 'PHN2Zy8+',
      });
      const replaced = await store.mcpServers.setIcon(id(2), {
        contentType: 'image/webp',
        data: 'd2VicA==',
      });
      const removed = await store.mcpServers.setIcon(id(2), null);
      return {
        stored: stable(stored),
        storedIcon: await store.mcpServers.getIcon(id(1)),
        replaced: replaced?.iconType,
        removed: stable(removed),
        removedIcon: await store.mcpServers.getIcon(id(2)),
        unknown: await store.mcpServers.setIcon(id(9), null),
      };
    },
  },
  {
    method: 'mcpServers.getIcon',
    name: 'the uploaded picture, null without one',
    fixture,
    run: async (store) => [
      await store.mcpServers.getIcon(id(2)),
      await store.mcpServers.getIcon(id(1)),
      await store.mcpServers.getIcon(id(9)),
    ],
  },
  {
    method: 'mcpServers.saveToolList',
    name: 'inserts and replaces',
    fixture,
    run: async (store) => {
      await store.mcpServers.saveToolList(id(2), 'ann', [{ name: 'new' }]);
      await store.mcpServers.saveToolList(id(3), 'ann', [{ name: 'replaced' }]);
      const lists = await store.mcpServers.listToolLists('ann');
      return { lists: lists.map((l) => [l.serverId, l.tools]) };
    },
  },
  {
    method: 'mcpServers.listToolLists',
    name: 'own lists by server id',
    fixture,
    run: async (store) => [
      await store.mcpServers.listToolLists('ann'),
      await store.mcpServers.listToolLists('nobody'),
    ],
  },
  {
    method: 'mcpServers.clearToolListsForServer',
    name: 'everyone’s list for that server only',
    fixture,
    run: async (store) => [
      await store.mcpServers.clearToolListsForServer(id(1)),
      await store.mcpServers.clearToolListsForServer(id(1)),
      (await store.mcpServers.listToolLists('ann')).map((l) => l.serverId),
      await store.mcpServers.listToolLists('bob'),
    ],
  },
  {
    method: 'mcpServers.clearToolList',
    name: 'own list only',
    fixture,
    run: async (store) => [
      await store.mcpServers.clearToolList(id(1), 'ann'),
      await store.mcpServers.clearToolList(id(1), 'ann'),
      (await store.mcpServers.listToolLists('ann')).map((l) => l.serverId),
      (await store.mcpServers.listToolLists('bob')).map((l) => l.serverId),
    ],
  },
];
