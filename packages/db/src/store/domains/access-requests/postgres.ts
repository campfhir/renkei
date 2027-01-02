import type { Kysely, Selectable } from 'kysely';
import type { AccessRequests, DB } from '../../../db.types';
import type { AccessRequestRecord, AccessRequestStore } from './types';

function requestOf(row: Selectable<AccessRequests>): AccessRequestRecord {
  return {
    id: row.id,
    subject: row.subject,
    requestedBy: row.requested_by,
    kind: row.kind === 'space' ? 'space' : 'project',
    resourceId: row.resource_id,
    resourceName: row.resource_name,
    permissions: row.permissions,
    note: row.note,
    createdAt: row.created_at,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    decision: row.decision === 'granted' || row.decision === 'declined' ? row.decision : null,
  };
}

export function postgresAccessRequests(db: () => Kysely<DB>): AccessRequestStore {
  const open = () =>
    db()
      .selectFrom('access_requests')
      .selectAll()
      .where('decided_at', 'is', null)
      .orderBy('created_at')
      .orderBy('id');

  return {
    async create(request) {
      const row = await db()
        .insertInto('access_requests')
        .values({
          id: request.id,
          subject: request.subject,
          requested_by: request.requestedBy,
          kind: request.kind,
          resource_id: request.resourceId,
          resource_name: request.resourceName,
          permissions: request.permissions,
          note: request.note,
          created_at: request.at,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return requestOf(row);
    },
    async get(id) {
      const row = await db()
        .selectFrom('access_requests')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? requestOf(row) : null;
    },
    async listOpen() {
      return (await open().execute()).map(requestOf);
    },
    async listOpenFor(kind, resourceId) {
      const rows = await open()
        .where('kind', '=', kind)
        .where('resource_id', '=', resourceId)
        .execute();
      return rows.map(requestOf);
    },
    async decide(id, by, decision, at) {
      const result = await db()
        .updateTable('access_requests')
        .set({ decided_by: by, decided_at: at, decision })
        .where('id', '=', id)
        .where('decided_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
  };
}
