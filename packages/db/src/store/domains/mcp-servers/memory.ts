import { orderBy } from '../../memory/order';
import { toJson, uniqueViolation, type MemoryTables } from '../../memory/tables';
import { mcpServerFromRow, newServerValues, patchValues } from './record';
import type { McpServerStore } from './types';

export function memoryMcpServers(tables: MemoryTables): McpServerStore {
  const byId = (id: string) => {
    const wanted = id;
    return (r: { id: string }) => r.id === wanted;
  };
  return {
    async list() {
      return orderBy(tables.select('mcp_servers'), [(r) => r.name], [(r) => r.id]).map(
        mcpServerFromRow
      );
    },
    async get(id) {
      const row = tables.first('mcp_servers', byId(id));
      return row ? mcpServerFromRow(row) : null;
    },
    async getBySlug(slug) {
      const row = tables.first('mcp_servers', (r) => r.slug === slug);
      return row ? mcpServerFromRow(row) : null;
    },
    async create(server) {
      // The connector's store answers a taken slug with SLUG_TAKEN (23505).
      if (tables.first('mcp_servers', (r) => r.slug === server.slug)) {
        throw uniqueViolation('mcp_servers', 'mcp_servers_slug_key');
      }
      const now = new Date();
      return mcpServerFromRow(
        tables.insert('mcp_servers', {
          ...newServerValues(server),
          id: globalThis.crypto.randomUUID(),
          oauth: null,
          icon_type: null,
          created_at: now,
          updated_at: now,
        })
      );
    },
    async update(id, patch) {
      const [row] = tables.update('mcp_servers', byId(id), {
        ...patchValues(patch),
        ...(patch.oauth !== undefined
          ? { oauth: patch.oauth === null ? null : toJson(patch.oauth) }
          : {}),
      });
      return row ? mcpServerFromRow(row) : null;
    },
    async delete(id) {
      tables.delete('mcp_user_tool_lists', (r) => r.server_id === id);
      tables.delete('mcp_server_icons', (r) => r.server_id === id);
      return tables.delete('mcp_servers', byId(id)).length;
    },
    async setIcon(id, icon) {
      const now = new Date();
      const [row] = tables.update('mcp_servers', byId(id), {
        icon_type: icon?.contentType ?? null,
        updated_at: now,
      });
      if (!row) return null;
      if (icon === null) {
        tables.delete('mcp_server_icons', (r) => r.server_id === id);
      } else {
        const values = { content_type: icon.contentType, data: icon.data, updated_at: now };
        tables.upsert('mcp_server_icons', { server_id: id, ...values }, ['server_id'], values);
      }
      return mcpServerFromRow(row);
    },
    async getIcon(id) {
      const row = tables.first('mcp_server_icons', (r) => r.server_id === id);
      return row ? { contentType: row.content_type, data: row.data } : null;
    },
    async saveToolList(serverId, subject, tools) {
      const json = toJson(tools);
      const now = new Date();
      tables.upsert(
        'mcp_user_tool_lists',
        { server_id: serverId, subject, tools: json, fetched_at: now },
        ['server_id', 'subject'],
        { tools: json, fetched_at: now }
      );
    },
    async listToolLists(subject) {
      return orderBy(
        tables.select('mcp_user_tool_lists', (r) => r.subject === subject),
        [(r) => r.server_id]
      ).map((row) => ({
        serverId: row.server_id,
        tools: row.tools ?? null,
        fetchedAt: new Date(row.fetched_at),
      }));
    },
    async clearToolListsForServer(serverId) {
      const wanted = serverId;
      return tables.delete('mcp_user_tool_lists', (r) => r.server_id === wanted).length;
    },
    async clearToolList(serverId, subject) {
      const wanted = serverId;
      return tables.delete(
        'mcp_user_tool_lists',
        (r) => r.server_id === wanted && r.subject === subject
      ).length;
    },
  };
}
