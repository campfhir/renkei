import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import {
  charterFromRow,
  charterPatchValues,
  deliverableFromRow,
  deliverablePatchValues,
  memberFromRow,
  milestoneFromRow,
  milestonePatchValues,
  projectFromRow,
  projectPatchValues,
  riskPatchValues,
} from './record';
import type { ProjectStore, RiskTies } from './types';

/** A change to a project's people or plan is a change to the project: it moves up its lists. */
async function touch(db: Kysely<DB>, projectId: string): Promise<void> {
  await db
    .updateTable('projects')
    .set({ updated_at: sql<Date>`NOW()` })
    .where('id', '=', projectId)
    .execute();
}

/**
 * Tie a risk to these milestones and deliverables, in place of what it
 * touched. Only the project's own are tied: an id from elsewhere finds
 * no row to copy.
 */
async function tieRisk(
  trx: Kysely<DB>,
  projectId: string,
  riskId: string,
  ties: RiskTies
): Promise<void> {
  await trx.deleteFrom('project_risk_milestones').where('risk_id', '=', riskId).execute();
  await trx.deleteFrom('project_risk_deliverables').where('risk_id', '=', riskId).execute();
  if (ties.milestoneIds.length > 0)
    await trx
      .insertInto('project_risk_milestones')
      .columns(['risk_id', 'milestone_id'])
      .expression((eb) =>
        eb
          .selectFrom('project_milestones')
          .select([sql<string>`${riskId}::uuid`.as('risk_id'), 'id'])
          .where('project_id', '=', projectId)
          .where('id', 'in', ties.milestoneIds)
      )
      .execute();
  if (ties.deliverableIds.length > 0)
    await trx
      .insertInto('project_risk_deliverables')
      .columns(['risk_id', 'deliverable_id'])
      .expression((eb) =>
        eb
          .selectFrom('project_deliverables')
          .select([sql<string>`${riskId}::uuid`.as('risk_id'), 'id'])
          .where('project_id', '=', projectId)
          .where('id', 'in', ties.deliverableIds)
      )
      .execute();
}

export function postgresProjects(db: () => Kysely<DB>): ProjectStore {
  return {
    async get(projectId) {
      const row = await db()
        .selectFrom('projects')
        .selectAll()
        .where('id', '=', projectId)
        .executeTakeFirst();
      return row ? projectFromRow(row) : null;
    },
    async listForMember(subject) {
      const rows = await db()
        .selectFrom('projects as p')
        .innerJoin('project_members as m', 'm.project_id', 'p.id')
        .selectAll('p')
        .where('m.subject', '=', subject)
        .orderBy('p.updated_at', 'desc')
        .orderBy('p.id')
        .execute();
      return rows.map(projectFromRow);
    },
    async listPublic(limit) {
      const rows = await db()
        .selectFrom('projects')
        .selectAll()
        .where('visibility', '=', 'public')
        .where('closed_as', 'is', null)
        .orderBy('updated_at', 'desc')
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map(projectFromRow);
    },
    async listRunningNames() {
      return db()
        .selectFrom('projects')
        .select(['id', 'name'])
        .where('closed_as', 'is', null)
        .orderBy('name')
        .orderBy('id')
        .execute();
    },
    async create(project) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const { id } = await trx
            .insertInto('projects')
            .values({
              owner_subject: project.ownerSubject,
              name: project.name,
              goal: project.goal,
              target_date: project.targetDate,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          if (project.members.length > 0) {
            await trx
              .insertInto('project_members')
              .values(
                project.members.map((member) => ({
                  project_id: id,
                  subject: member.subject,
                  role: member.role,
                  note: member.note,
                  added_by: project.ownerSubject,
                }))
              )
              .execute();
          }
          for (const [position, milestone] of project.milestones.entries()) {
            const inserted = await trx
              .insertInto('project_milestones')
              .values({
                project_id: id,
                name: milestone.name,
                due_date: milestone.dueDate,
                position,
              })
              .returning('id')
              .executeTakeFirstOrThrow();
            if (milestone.deliverables.length === 0) continue;
            await trx
              .insertInto('project_deliverables')
              .values(
                milestone.deliverables.map((deliverable, index) => ({
                  project_id: id,
                  milestone_id: inserted.id,
                  name: deliverable.name,
                  owner_subject: deliverable.ownerSubject,
                  due_date: deliverable.dueDate,
                  position: index,
                }))
              )
              .execute();
          }
          return id;
        });
    },
    async update(projectId, patch) {
      const result = await db()
        .updateTable('projects')
        .set({ ...projectPatchValues(patch), updated_at: sql<Date>`NOW()` })
        .where('id', '=', projectId)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async delete(projectId) {
      const result = await db()
        .deleteFrom('projects')
        .where('id', '=', projectId)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },

    async member(projectId, subject) {
      const row = await db()
        .selectFrom('project_members')
        .selectAll()
        .where('project_id', '=', projectId)
        .where('subject', '=', subject)
        .executeTakeFirst();
      return row ? memberFromRow(row) : null;
    },
    async listMembers(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db()
        .selectFrom('project_members')
        .selectAll()
        .where('project_id', 'in', projectIds)
        .orderBy('project_id')
        .orderBy('created_at')
        .orderBy('subject')
        .execute();
      return rows.map(memberFromRow);
    },
    async putMember(projectId, member) {
      await db()
        .insertInto('project_members')
        .values({
          project_id: projectId,
          subject: member.subject,
          role: member.role,
          note: member.note,
          added_by: member.addedBy,
        })
        .onConflict((conflict) =>
          conflict
            .columns(['project_id', 'subject'])
            .doUpdateSet({ role: member.role, note: member.note })
        )
        .execute();
      await touch(db(), projectId);
    },
    async removeMember(projectId, subject) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const result = await trx
            .deleteFrom('project_members')
            .where('project_id', '=', projectId)
            .where('subject', '=', subject)
            .executeTakeFirst();
          if (Number(result.numDeletedRows) === 0) return false;
          await trx
            .updateTable('project_deliverables')
            .set({ owner_subject: null, updated_at: sql<Date>`NOW()` })
            .where('project_id', '=', projectId)
            .where('owner_subject', '=', subject)
            .execute();
          await trx
            .deleteFrom('project_charter_approvals')
            .where('subject', '=', subject)
            .where('charter_id', 'in', (charters) =>
              charters
                .selectFrom('project_charters')
                .select('id')
                .where('project_id', '=', projectId)
            )
            .execute();
          const bots = await trx
            .deleteFrom('project_bots')
            .where('project_id', '=', projectId)
            .where('brought_by', '=', subject)
            .returning('agent_id')
            .execute();
          if (bots.length > 0)
            await trx
              .updateTable('project_deliverables')
              .set({ helper_agent_id: null })
              .where('project_id', '=', projectId)
              .where(
                'helper_agent_id',
                'in',
                bots.map((bot) => bot.agent_id)
              )
              .execute();
          await touch(trx, projectId);
          return true;
        });
    },
    async setBotsLead(projectId, subject, on) {
      const result = await db()
        .updateTable('project_members')
        .set({ bots_lead: on })
        .where('project_id', '=', projectId)
        .where('subject', '=', subject)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async setSponsors(projectId, subjects) {
      await db()
        .updateTable('project_members')
        .set({ sponsor: sql<boolean>`subject = ANY(${subjects}::text[])` })
        .where('project_id', '=', projectId)
        .execute();
      await touch(db(), projectId);
    },

    async listMilestones(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db()
        .selectFrom('project_milestones')
        .selectAll()
        .where('project_id', 'in', projectIds)
        .orderBy('project_id')
        .orderBy('position')
        .orderBy('id')
        .execute();
      return rows.map(milestoneFromRow);
    },
    async addMilestone(projectId, milestone) {
      const inserted = await db()
        .insertInto('project_milestones')
        .values({
          project_id: projectId,
          name: milestone.name,
          due_date: milestone.dueDate,
          position: sql<number>`(
            SELECT COALESCE(MAX(position), -1) + 1
              FROM project_milestones WHERE project_id = ${projectId}
          )`,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await touch(db(), projectId);
      return inserted.id;
    },
    async updateMilestone(projectId, milestoneId, patch) {
      const values = milestonePatchValues(patch);
      const query =
        Object.keys(values).length > 0
          ? db()
              .updateTable('project_milestones')
              .set(values)
              .where('project_id', '=', projectId)
              .where('id', '=', milestoneId)
              .returning('id')
          : db()
              .selectFrom('project_milestones')
              .select('id')
              .where('project_id', '=', projectId)
              .where('id', '=', milestoneId);
      const found = (await query.execute()).length > 0;
      if (found) await touch(db(), projectId);
      return found;
    },
    async moveMilestone(projectId, milestoneId, position) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const found = await trx
            .selectFrom('project_milestones')
            .select('id')
            .where('project_id', '=', projectId)
            .where('id', '=', milestoneId)
            .forUpdate()
            .executeTakeFirst();
          if (!found) return false;
          // The others close ranks in their order, then open a place for it.
          await sql`
            WITH others AS (
              SELECT id, ROW_NUMBER() OVER (ORDER BY position, id) - 1 AS place
                FROM project_milestones
               WHERE project_id = ${projectId} AND id <> ${milestoneId}
            ), placed AS (
              SELECT id, CASE WHEN place >= ${position} THEN place + 1 ELSE place END AS place
                FROM others
              UNION ALL
              SELECT ${milestoneId}::uuid, LEAST(${position}, (SELECT COUNT(*) FROM others))
            )
            UPDATE project_milestones m
               SET position = placed.place
              FROM placed
             WHERE m.id = placed.id
          `.execute(trx);
          await touch(trx, projectId);
          return true;
        });
    },
    async deleteMilestone(projectId, milestoneId) {
      const result = await db()
        .deleteFrom('project_milestones')
        .where('project_id', '=', projectId)
        .where('id', '=', milestoneId)
        .executeTakeFirst();
      const deleted = Number(result.numDeletedRows) > 0;
      if (deleted) await touch(db(), projectId);
      return deleted;
    },

    async listDeliverables(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db()
        .selectFrom('project_deliverables')
        .selectAll()
        .where('project_id', 'in', projectIds)
        .orderBy('project_id')
        .orderBy('milestone_id')
        .orderBy('position')
        .orderBy('id')
        .execute();
      return rows.map(deliverableFromRow);
    },
    async addDeliverable(projectId, milestoneId, deliverable) {
      const milestone = await db()
        .selectFrom('project_milestones')
        .select('id')
        .where('project_id', '=', projectId)
        .where('id', '=', milestoneId)
        .executeTakeFirst();
      if (!milestone) return null;
      const inserted = await db()
        .insertInto('project_deliverables')
        .values({
          project_id: projectId,
          milestone_id: milestoneId,
          name: deliverable.name,
          owner_subject: deliverable.ownerSubject,
          due_date: deliverable.dueDate,
          start_date: deliverable.startDate ?? null,
          position: sql<number>`(
            SELECT COALESCE(MAX(position), -1) + 1
              FROM project_deliverables WHERE milestone_id = ${milestoneId}
          )`,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await touch(db(), projectId);
      return inserted.id;
    },
    async updateDeliverable(projectId, deliverableId, patch) {
      const result = await db()
        .updateTable('project_deliverables')
        .set({ ...deliverablePatchValues(patch), updated_at: sql<Date>`NOW()` })
        .where('project_id', '=', projectId)
        .where('id', '=', deliverableId)
        .executeTakeFirst();
      const updated = Number(result.numUpdatedRows) > 0;
      if (updated) await touch(db(), projectId);
      return updated;
    },
    async moveDeliverable(projectId, deliverableId, to) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const [deliverable, milestone] = await Promise.all([
            trx
              .selectFrom('project_deliverables')
              .select('id')
              .where('project_id', '=', projectId)
              .where('id', '=', deliverableId)
              .forUpdate()
              .executeTakeFirst(),
            trx
              .selectFrom('project_milestones')
              .select('id')
              .where('project_id', '=', projectId)
              .where('id', '=', to.milestoneId)
              .executeTakeFirst(),
          ]);
          if (!deliverable || !milestone) return false;
          // Where it left keeps its order; where it lands closes ranks around it.
          await sql`
            WITH others AS (
              SELECT id, ROW_NUMBER() OVER (ORDER BY position, id) - 1 AS place
                FROM project_deliverables
               WHERE milestone_id = ${to.milestoneId} AND id <> ${deliverableId}
            ), placed AS (
              SELECT id, CASE WHEN place >= ${to.position} THEN place + 1 ELSE place END AS place
                FROM others
              UNION ALL
              SELECT ${deliverableId}::uuid, LEAST(${to.position}, (SELECT COUNT(*) FROM others))
            )
            UPDATE project_deliverables d
               SET position = placed.place,
                   milestone_id = ${to.milestoneId},
                   updated_at = NOW()
              FROM placed
             WHERE d.id = placed.id
          `.execute(trx);
          await touch(trx, projectId);
          return true;
        });
    },
    async deleteDeliverable(projectId, deliverableId) {
      const result = await db()
        .deleteFrom('project_deliverables')
        .where('project_id', '=', projectId)
        .where('id', '=', deliverableId)
        .executeTakeFirst();
      const deleted = Number(result.numDeletedRows) > 0;
      if (deleted) await touch(db(), projectId);
      return deleted;
    },

    async listCharters(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db()
        .selectFrom('project_charters')
        .selectAll()
        .where('project_id', 'in', projectIds)
        .orderBy('project_id')
        .orderBy('version')
        .execute();
      if (rows.length === 0) return [];
      const approvals = await db()
        .selectFrom('project_charter_approvals')
        .select(['charter_id', 'subject'])
        .where(
          'charter_id',
          'in',
          rows.map((row) => row.id)
        )
        .orderBy('created_at')
        .orderBy('subject')
        .execute();
      return rows.map((row) =>
        charterFromRow(
          row,
          approvals.filter((yes) => yes.charter_id === row.id).map((yes) => yes.subject)
        )
      );
    },
    async addCharter(projectId, charter) {
      return db()
        .transaction()
        .execute(async (trx) => {
          // One writer at a time per project, so two drafts cannot both find none open.
          await trx
            .selectFrom('projects')
            .select('id')
            .where('id', '=', projectId)
            .forUpdate()
            .execute();
          const versions = await trx
            .selectFrom('project_charters')
            .select(['version', 'status'])
            .where('project_id', '=', projectId)
            .execute();
          if (versions.some((row) => row.status !== 'approved')) return null;
          const inserted = await trx
            .insertInto('project_charters')
            .values({
              project_id: projectId,
              version: Math.max(0, ...versions.map((row) => row.version)) + 1,
              body: charter.body,
              summary: charter.summary,
              author_subject: charter.authorSubject,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          await touch(trx, projectId);
          return inserted.id;
        });
    },
    async approveCharter(projectId, charterId, subject) {
      const charter = await db()
        .selectFrom('project_charters')
        .select('id')
        .where('project_id', '=', projectId)
        .where('id', '=', charterId)
        .executeTakeFirst();
      if (!charter) return false;
      await db()
        .insertInto('project_charter_approvals')
        .values({ charter_id: charterId, subject })
        .onConflict((conflict) => conflict.doNothing())
        .execute();
      await touch(db(), projectId);
      return true;
    },
    async updateCharter(projectId, charterId, patch) {
      const result = await db()
        .updateTable('project_charters')
        .set({ ...charterPatchValues(patch), updated_at: sql<Date>`NOW()` })
        .where('project_id', '=', projectId)
        .where('id', '=', charterId)
        .executeTakeFirst();
      const updated = Number(result.numUpdatedRows) > 0;
      if (!updated) return false;
      if (patch.status === 'draft')
        await db()
          .deleteFrom('project_charter_approvals')
          .where('charter_id', '=', charterId)
          .execute();
      await touch(db(), projectId);
      return true;
    },
    async listBots(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db()
        .selectFrom('project_bots')
        .selectAll()
        .where('project_id', 'in', projectIds)
        .orderBy('project_id')
        .orderBy('created_at')
        .orderBy('agent_id')
        .execute();
      return rows.map((row) => ({
        projectId: row.project_id,
        agentId: row.agent_id,
        broughtBy: row.brought_by,
        focus: row.focus,
        createdAt: new Date(row.created_at),
      }));
    },
    async setBotFocus(projectId, agentId, focus) {
      const result = await db()
        .updateTable('project_bots')
        .set({ focus })
        .where('project_id', '=', projectId)
        .where('agent_id', '=', agentId)
        .executeTakeFirst();
      const changed = Number(result.numUpdatedRows) > 0;
      if (changed) await touch(db(), projectId);
      return changed;
    },
    async addBot(projectId, agentId, broughtBy, focus = null) {
      const result = await db()
        .insertInto('project_bots')
        .values({ project_id: projectId, agent_id: agentId, brought_by: broughtBy, focus })
        .onConflict((conflict) => conflict.doNothing())
        .executeTakeFirst();
      const added = Number(result.numInsertedOrUpdatedRows ?? 0) > 0;
      if (added) await touch(db(), projectId);
      return added;
    },
    async removeBot(projectId, agentId) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const result = await trx
            .deleteFrom('project_bots')
            .where('project_id', '=', projectId)
            .where('agent_id', '=', agentId)
            .executeTakeFirst();
          if (Number(result.numDeletedRows) === 0) return false;
          await trx
            .updateTable('project_deliverables')
            .set({ helper_agent_id: null })
            .where('project_id', '=', projectId)
            .where('helper_agent_id', '=', agentId)
            .execute();
          await touch(trx, projectId);
          return true;
        });
    },
    async recordBotAsk(ask) {
      await db()
        .insertInto('project_bot_asks')
        .values({
          run_id: ask.runId,
          project_id: ask.projectId,
          deliverable_id: ask.deliverableId,
          agent_id: ask.agentId,
          asked_by: ask.askedBy,
          task: ask.task,
        })
        .execute();
    },
    async listBotAsks(projectId, deliverableId) {
      const rows = await db()
        .selectFrom('project_bot_asks')
        .selectAll()
        .where('project_id', '=', projectId)
        .where('deliverable_id', '=', deliverableId)
        .orderBy('created_at')
        .orderBy('run_id')
        .execute();
      return rows.map((row) => ({
        runId: row.run_id,
        projectId: row.project_id,
        deliverableId: row.deliverable_id,
        agentId: row.agent_id,
        askedBy: row.asked_by,
        task: row.task,
        createdAt: new Date(row.created_at),
      }));
    },
    async deleteCharter(projectId, charterId) {
      const result = await db()
        .deleteFrom('project_charters')
        .where('project_id', '=', projectId)
        .where('id', '=', charterId)
        .executeTakeFirst();
      const deleted = Number(result.numDeletedRows) > 0;
      if (deleted) await touch(db(), projectId);
      return deleted;
    },
    async addRequest(projectId, request) {
      const row = await db()
        .insertInto('project_requests')
        .values({
          project_id: projectId,
          asked_by: request.askedBy,
          body: request.body,
          kind: request.kind ?? 'request',
          title: request.title ?? null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    },
    async listRequests(projectId) {
      const rows = await db()
        .selectFrom('project_requests')
        .selectAll()
        .where('project_id', '=', projectId)
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        projectId: row.project_id,
        askedBy: row.asked_by,
        kind: row.kind,
        title: row.title,
        body: row.body,
        status: row.status,
        answeredBy: row.answered_by,
        answeredAt: row.answered_at ? new Date(row.answered_at) : null,
        note: row.note,
        deliverableId: row.deliverable_id,
        createdAt: new Date(row.created_at),
      }));
    },
    async answerRequest(projectId, requestId, answer) {
      const result = await db()
        .updateTable('project_requests')
        .set({
          status: answer.status,
          answered_by: answer.answeredBy,
          answered_at: answer.answeredAt,
          note: answer.note,
          deliverable_id: answer.deliverableId,
        })
        .where('project_id', '=', projectId)
        .where('id', '=', requestId)
        .where('status', '=', 'open')
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async listFiles(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db()
        .selectFrom('project_files')
        .selectAll()
        .where('project_id', 'in', projectIds)
        .orderBy('project_id')
        .orderBy('created_at')
        .orderBy('artifact_id')
        .execute();
      return rows.map((row) => ({
        projectId: row.project_id,
        artifactId: row.artifact_id,
        addedBy: row.added_by,
        createdAt: new Date(row.created_at),
        moveTransferId: row.move_transfer_id,
      }));
    },
    async addFile(projectId, artifactId, addedBy) {
      const result = await db()
        .insertInto('project_files')
        .values({ project_id: projectId, artifact_id: artifactId, added_by: addedBy })
        .onConflict((conflict) => conflict.columns(['project_id', 'artifact_id']).doNothing())
        .executeTakeFirst();
      return Number(result.numInsertedOrUpdatedRows ?? 0) > 0;
    },
    async removeFile(projectId, artifactId) {
      const result = await db()
        .deleteFrom('project_files')
        .where('project_id', '=', projectId)
        .where('artifact_id', '=', artifactId)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async listFileProjects(artifactId) {
      const rows = await db()
        .selectFrom('project_files')
        .select('project_id')
        .where('artifact_id', '=', artifactId)
        .orderBy('project_id')
        .execute();
      return rows.map((row) => row.project_id);
    },
    async setFileMove(projectId, artifactId, transferId) {
      const result = await db()
        .updateTable('project_files')
        .set({ move_transfer_id: transferId })
        .where('project_id', '=', projectId)
        .where('artifact_id', '=', artifactId)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async fileMoved(projectId, artifactId, file) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const held = await trx
            .deleteFrom('project_files')
            .where('project_id', '=', projectId)
            .where('artifact_id', '=', artifactId)
            .returning(['added_by', 'created_at'])
            .executeTakeFirst();
          if (!held) return null;
          const values = {
            drive_id: file.driveId,
            item_id: file.itemId,
            filename: file.filename,
            content_type: file.contentType,
            size_bytes: file.sizeBytes,
            web_url: file.webUrl,
            added_by: held.added_by,
            created_at: held.created_at,
          };
          const { id } = await trx
            .insertInto('project_sharepoint_files')
            .values({ project_id: projectId, ...values })
            // The project pointed at this item already: it is the same file.
            .onConflict((conflict) =>
              conflict.columns(['project_id', 'drive_id', 'item_id']).doUpdateSet(values)
            )
            .returning('id')
            .executeTakeFirstOrThrow();
          return id;
        });
    },
    async listFolders(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db()
        .selectFrom('project_sharepoint_folders')
        .selectAll()
        .where('project_id', 'in', projectIds)
        .orderBy('project_id')
        .execute();
      return rows.map((row) => ({
        projectId: row.project_id,
        driveId: row.drive_id,
        folderId: row.folder_id,
        siteName: row.site_name,
        libraryName: row.library_name,
        folderPath: row.folder_path,
        webUrl: row.web_url,
        setBy: row.set_by,
        setAt: new Date(row.set_at),
      }));
    },
    async setFolder(projectId, folder) {
      const values = {
        drive_id: folder.driveId,
        folder_id: folder.folderId,
        site_name: folder.siteName,
        library_name: folder.libraryName,
        folder_path: folder.folderPath,
        web_url: folder.webUrl,
        set_by: folder.setBy,
      };
      await db()
        .insertInto('project_sharepoint_folders')
        .values({ project_id: projectId, ...values })
        .onConflict((conflict) =>
          conflict.column('project_id').doUpdateSet({ ...values, set_at: sql<Date>`NOW()` })
        )
        .execute();
    },
    async clearFolder(projectId) {
      const result = await db()
        .deleteFrom('project_sharepoint_folders')
        .where('project_id', '=', projectId)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async listSharePointFiles(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db()
        .selectFrom('project_sharepoint_files')
        .selectAll()
        .where('project_id', 'in', projectIds)
        .orderBy('project_id')
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        projectId: row.project_id,
        driveId: row.drive_id,
        itemId: row.item_id,
        filename: row.filename,
        contentType: row.content_type,
        sizeBytes: Number(row.size_bytes),
        webUrl: row.web_url,
        addedBy: row.added_by,
        createdAt: new Date(row.created_at),
        title: row.title,
        description: row.description,
        tags: row.tags,
        detailsStatus: row.details_status,
        detailsAt: row.details_at ? new Date(row.details_at) : null,
      }));
    },
    async claimFileDetails(fileId, now, staleBefore) {
      // Conditional, so two requests at once describe it once between them.
      const claimed = await db()
        .updateTable('project_sharepoint_files')
        .set({ details_status: 'running', details_at: now })
        .where('id', '=', fileId)
        .where((eb) =>
          eb.or([
            eb('details_status', '=', 'pending'),
            eb.and([eb('details_status', '=', 'running'), eb('details_at', '<', staleBefore)]),
          ])
        )
        .returning('id')
        .executeTakeFirst();
      return claimed !== undefined;
    },
    async setFileDetails(projectId, fileId, outcome) {
      const { details } = outcome;
      const result = await db()
        .updateTable('project_sharepoint_files')
        .set({
          details_status: outcome.status,
          details_at: outcome.now,
          ...(details
            ? { title: details.title, description: details.description, tags: details.tags }
            : {}),
        })
        .where('project_id', '=', projectId)
        .where('id', '=', fileId)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async addSharePointFile(projectId, file) {
      const inserted = await db()
        .insertInto('project_sharepoint_files')
        .values({
          project_id: projectId,
          drive_id: file.driveId,
          item_id: file.itemId,
          filename: file.filename,
          content_type: file.contentType,
          size_bytes: file.sizeBytes,
          web_url: file.webUrl,
          added_by: file.addedBy,
        })
        .onConflict((conflict) =>
          conflict.columns(['project_id', 'drive_id', 'item_id']).doNothing()
        )
        .returning('id')
        .executeTakeFirst();
      return inserted?.id ?? null;
    },
    async removeSharePointFile(projectId, fileId) {
      const result = await db()
        .deleteFrom('project_sharepoint_files')
        .where('project_id', '=', projectId)
        .where('id', '=', fileId)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async listTickets(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db()
        .selectFrom('project_deliverable_tickets')
        .selectAll()
        .where('project_id', 'in', projectIds)
        .orderBy('project_id')
        .orderBy('deliverable_id')
        .orderBy('created_at')
        .orderBy('ticket_key')
        .execute();
      return rows.map((row) => ({
        projectId: row.project_id,
        deliverableId: row.deliverable_id,
        key: row.ticket_key,
        addedBy: row.added_by,
        createdAt: new Date(row.created_at),
      }));
    },
    async addTicket(projectId, deliverableId, key, addedBy) {
      const result = await db()
        .insertInto('project_deliverable_tickets')
        .columns(['project_id', 'deliverable_id', 'ticket_key', 'added_by'])
        .expression((eb) =>
          eb
            .selectFrom('project_deliverables')
            .select([
              'project_id',
              'id',
              eb.val(key).as('ticket_key'),
              eb.val(addedBy).as('added_by'),
            ])
            .where('project_id', '=', projectId)
            .where('id', '=', deliverableId)
        )
        .onConflict((conflict) => conflict.columns(['deliverable_id', 'ticket_key']).doNothing())
        .executeTakeFirst();
      return Number(result.numInsertedOrUpdatedRows ?? 0) > 0;
    },
    async removeTicket(projectId, deliverableId, key) {
      const result = await db()
        .deleteFrom('project_deliverable_tickets')
        .where('project_id', '=', projectId)
        .where('deliverable_id', '=', deliverableId)
        .where('ticket_key', '=', key)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async listUpdates(projectId) {
      const rows = await db()
        .selectFrom('project_updates')
        .selectAll()
        .where('project_id', '=', projectId)
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        projectId: row.project_id,
        status: row.status,
        body: row.body,
        periodStart: row.period_start,
        periodEnd: row.period_end,
        draftedBy: row.drafted_by,
        draftedByAgentId: row.drafted_by_agent_id,
        postedBy: row.posted_by,
        postedAt: row.posted_at ? new Date(row.posted_at) : null,
        editedAt: row.edited_at ? new Date(row.edited_at) : null,
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
      }));
    },
    async saveUpdateDraft(projectId, draft) {
      const values = {
        body: draft.body,
        period_start: draft.periodStart,
        period_end: draft.periodEnd,
        drafted_by: draft.draftedBy,
        drafted_by_agent_id: draft.draftedByAgentId,
      };
      const row = await db()
        .insertInto('project_updates')
        .values({ project_id: projectId, ...values })
        .onConflict((conflict) =>
          conflict
            .column('project_id')
            .where('status', '=', 'draft')
            .doUpdateSet({ ...values, updated_at: sql<Date>`NOW()` })
        )
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    },
    async postUpdate(projectId, updateId, posted) {
      const result = await db()
        .updateTable('project_updates')
        .set({
          status: 'posted',
          body: posted.body,
          posted_by: posted.postedBy,
          posted_at: posted.postedAt,
          updated_at: sql<Date>`NOW()`,
        })
        .where('project_id', '=', projectId)
        .where('id', '=', updateId)
        .where('status', '=', 'draft')
        .executeTakeFirst();
      const done = Number(result.numUpdatedRows) > 0;
      if (done) await touch(db(), projectId);
      return done;
    },
    async discardUpdateDraft(projectId, updateId) {
      const result = await db()
        .deleteFrom('project_updates')
        .where('project_id', '=', projectId)
        .where('id', '=', updateId)
        .where('status', '=', 'draft')
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async editPostedUpdate(projectId, updateId, edited) {
      const result = await db()
        .updateTable('project_updates')
        .set({ body: edited.body, edited_at: edited.editedAt, updated_at: sql<Date>`NOW()` })
        .where('project_id', '=', projectId)
        .where('id', '=', updateId)
        .where('status', '=', 'posted')
        .executeTakeFirst();
      const done = Number(result.numUpdatedRows) > 0;
      if (done) await touch(db(), projectId);
      return done;
    },
    async deletePostedUpdate(projectId, updateId) {
      const result = await db()
        .deleteFrom('project_updates')
        .where('project_id', '=', projectId)
        .where('id', '=', updateId)
        .where('status', '=', 'posted')
        .executeTakeFirst();
      const done = Number(result.numDeletedRows) > 0;
      if (done) await touch(db(), projectId);
      return done;
    },
    async listRisks(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db()
        .selectFrom('project_risks')
        .selectAll()
        .where('project_id', 'in', projectIds)
        .orderBy('project_id')
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      if (rows.length === 0) return [];
      const riskIds = rows.map((row) => row.id);
      const milestones = await db()
        .selectFrom('project_risk_milestones as t')
        .innerJoin('project_milestones as m', 'm.id', 't.milestone_id')
        .select(['t.risk_id', 't.milestone_id'])
        .where('t.risk_id', 'in', riskIds)
        .orderBy('m.position')
        .orderBy('m.id')
        .execute();
      const deliverables = await db()
        .selectFrom('project_risk_deliverables as t')
        .innerJoin('project_deliverables as d', 'd.id', 't.deliverable_id')
        .innerJoin('project_milestones as m', 'm.id', 'd.milestone_id')
        .select(['t.risk_id', 't.deliverable_id'])
        .where('t.risk_id', 'in', riskIds)
        .orderBy('m.position')
        .orderBy('d.position')
        .orderBy('d.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        projectId: row.project_id,
        title: row.title,
        severity: row.severity,
        likelihood: row.likelihood,
        plan: row.plan,
        ownerSubject: row.owner_subject,
        status: row.status,
        resolution: row.resolution,
        resolvedBy: row.resolved_by,
        resolvedAt: row.resolved_at ? new Date(row.resolved_at) : null,
        raisedBy: row.raised_by,
        milestoneIds: milestones
          .filter((tie) => tie.risk_id === row.id)
          .map((tie) => tie.milestone_id),
        deliverableIds: deliverables
          .filter((tie) => tie.risk_id === row.id)
          .map((tie) => tie.deliverable_id),
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
      }));
    },
    async addRisk(projectId, risk) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const row = await trx
            .insertInto('project_risks')
            .values({
              project_id: projectId,
              title: risk.title,
              severity: risk.severity,
              likelihood: risk.likelihood,
              plan: risk.plan,
              owner_subject: risk.ownerSubject,
              raised_by: risk.raisedBy,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          await tieRisk(trx, projectId, row.id, risk);
          await touch(trx, projectId);
          return row.id;
        });
    },
    async updateRisk(projectId, riskId, patch) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const result = await trx
            .updateTable('project_risks')
            .set({ ...riskPatchValues(patch), updated_at: sql<Date>`NOW()` })
            .where('project_id', '=', projectId)
            .where('id', '=', riskId)
            .executeTakeFirst();
          if (Number(result.numUpdatedRows) === 0) return false;
          if (patch.ties) await tieRisk(trx, projectId, riskId, patch.ties);
          await touch(trx, projectId);
          return true;
        });
    },
    async deleteRisk(projectId, riskId) {
      const result = await db()
        .deleteFrom('project_risks')
        .where('project_id', '=', projectId)
        .where('id', '=', riskId)
        .executeTakeFirst();
      const done = Number(result.numDeletedRows) > 0;
      if (done) await touch(db(), projectId);
      return done;
    },

    async listFaqs(projectId) {
      const rows = await db()
        .selectFrom('project_faqs')
        .selectAll()
        .where('project_id', '=', projectId)
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        projectId: row.project_id,
        question: row.question,
        answer: row.answer,
        answeredBy: row.answered_by,
        requestId: row.request_id,
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
      }));
    },
    async addFaq(projectId, faq) {
      const row = await db()
        .insertInto('project_faqs')
        .values({
          project_id: projectId,
          question: faq.question,
          answer: faq.answer,
          answered_by: faq.answeredBy,
          request_id: faq.requestId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    },
    async updateFaq(projectId, faqId, patch) {
      const result = await db()
        .updateTable('project_faqs')
        .set({
          ...(patch.question !== undefined ? { question: patch.question } : {}),
          ...(patch.answer !== undefined ? { answer: patch.answer } : {}),
          updated_at: sql<Date>`NOW()`,
        })
        .where('project_id', '=', projectId)
        .where('id', '=', faqId)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async deleteFaq(projectId, faqId) {
      const result = await db()
        .deleteFrom('project_faqs')
        .where('project_id', '=', projectId)
        .where('id', '=', faqId)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },

    async listDecisions(projectId) {
      const rows = await db()
        .selectFrom('project_decisions')
        .selectAll()
        .where('project_id', '=', projectId)
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .execute();
      if (rows.length === 0) return [];
      const votes = await db()
        .selectFrom('project_decision_votes')
        .selectAll()
        .where(
          'decision_id',
          'in',
          rows.map((row) => row.id)
        )
        .orderBy('voted_at')
        .orderBy('subject')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        projectId: row.project_id,
        title: row.title,
        detail: row.detail,
        requestId: row.request_id,
        status: row.status,
        rule: row.rule,
        stakeholdersVote: row.stakeholders_vote,
        reason: row.reason,
        overrideNote: row.override_note,
        deferredUntil: row.deferred_until,
        decidedBy: row.decided_by,
        decidedAt: row.decided_at ? new Date(row.decided_at) : null,
        raisedBy: row.raised_by,
        deliverableId: row.deliverable_id,
        votes: votes
          .filter((vote) => vote.decision_id === row.id)
          .map((vote) => ({
            subject: vote.subject,
            vote: vote.vote,
            votedAt: new Date(vote.voted_at),
          })),
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
      }));
    },
    async addDecision(projectId, decision) {
      const row = await db()
        .insertInto('project_decisions')
        .values({
          project_id: projectId,
          title: decision.title,
          detail: decision.detail,
          request_id: decision.requestId,
          rule: decision.rule,
          stakeholders_vote: decision.stakeholdersVote,
          raised_by: decision.raisedBy,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    },
    async decideDecision(projectId, decisionId, outcome) {
      const result = await db()
        .updateTable('project_decisions')
        .set({
          status: outcome.status,
          reason: outcome.reason,
          override_note: outcome.overrideNote,
          deferred_until: outcome.deferredUntil,
          decided_by: outcome.decidedBy,
          decided_at: outcome.decidedAt,
          deliverable_id: outcome.deliverableId,
          updated_at: sql<Date>`NOW()`,
        })
        .where('project_id', '=', projectId)
        .where('id', '=', decisionId)
        .where('status', 'in', ['open', 'deferred'])
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async castVote(projectId, decisionId, subject, vote) {
      const decision = await db()
        .selectFrom('project_decisions')
        .select('id')
        .where('project_id', '=', projectId)
        .where('id', '=', decisionId)
        .where('status', 'in', ['open', 'deferred'])
        .executeTakeFirst();
      if (!decision) return false;
      await db()
        .insertInto('project_decision_votes')
        .values({ decision_id: decisionId, subject, vote })
        .onConflict((oc) =>
          oc.columns(['decision_id', 'subject']).doUpdateSet({ vote, voted_at: sql<Date>`NOW()` })
        )
        .execute();
      return true;
    },
  };
}
