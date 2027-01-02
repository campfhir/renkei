import type { Kysely, Selectable } from 'kysely';
import type { DB, ProjectInvites } from '../../../db.types';
import type { ProjectInviteRecord, ProjectInviteStore } from './types';

function inviteOf(row: Selectable<ProjectInvites>): ProjectInviteRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    email: row.email,
    role: row.role,
    roleIds: row.role_ids,
    invitedBy: row.invited_by,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    acceptedBy: row.accepted_by,
    acceptedAt: row.accepted_at,
    revokedBy: row.revoked_by,
    revokedAt: row.revoked_at,
  };
}

export function postgresProjectInvites(db: () => Kysely<DB>): ProjectInviteStore {
  /** An invite nobody has accepted or revoked. */
  const open = (id: string) =>
    db()
      .updateTable('project_invites')
      .where('id', '=', id)
      .where('accepted_at', 'is', null)
      .where('revoked_at', 'is', null);

  return {
    async create(invite) {
      const row = await db()
        .insertInto('project_invites')
        .values({
          id: invite.id,
          project_id: invite.projectId,
          email: invite.email,
          role: invite.role,
          role_ids: invite.roleIds,
          token_hash: invite.tokenHash,
          invited_by: invite.invitedBy,
          expires_at: invite.expiresAt,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return inviteOf(row);
    },
    async get(id) {
      const row = await db()
        .selectFrom('project_invites')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? inviteOf(row) : null;
    },
    async findByTokenHash(tokenHash) {
      const row = await db()
        .selectFrom('project_invites')
        .selectAll()
        .where('token_hash', '=', tokenHash)
        .executeTakeFirst();
      return row ? inviteOf(row) : null;
    },
    async listOpenForProject(projectId) {
      const rows = await db()
        .selectFrom('project_invites')
        .selectAll()
        .where('project_id', '=', projectId)
        .where('accepted_at', 'is', null)
        .where('revoked_at', 'is', null)
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .execute();
      return rows.map(inviteOf);
    },
    async listOpen() {
      const rows = await db()
        .selectFrom('project_invites')
        .innerJoin('projects', 'projects.id', 'project_invites.project_id')
        .selectAll('project_invites')
        .select('projects.name as project_name')
        .where('project_invites.accepted_at', 'is', null)
        .where('project_invites.revoked_at', 'is', null)
        .orderBy('project_invites.created_at', 'desc')
        .orderBy('project_invites.id')
        .execute();
      return rows.map((row) => ({ ...inviteOf(row), projectName: row.project_name }));
    },
    async accept(id, subject, at) {
      const result = await open(id)
        .where('expires_at', '>', at)
        .set({ accepted_by: subject, accepted_at: at })
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async revoke(id, by, at) {
      const result = await open(id).set({ revoked_by: by, revoked_at: at }).executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async renew(id, tokenHash, expiresAt) {
      const result = await open(id)
        .set({ token_hash: tokenHash, expires_at: expiresAt })
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
  };
}
