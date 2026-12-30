import { sql, type ExpressionBuilder, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import {
  ARTIFACT_COLUMNS,
  artifactFromRow,
  likePattern,
  commentFromRow,
  sourceFromRow,
  versionFromRow,
  versionValues,
} from './record';
import type { ArtifactChatSelection, ArtifactPatch, ArtifactStore, LibraryFilter } from './types';

/**
 * A file kept here, not one copied from SharePoint or OneDrive: what is
 * held of those is a copy of a file that lives, and is counted, there.
 */
const copiedFromNowhere = (artifactId: 'artifacts.id' | 'a.id') =>
  sql<boolean>`NOT EXISTS (SELECT 1 FROM artifact_sources s WHERE s.artifact_id = ${sql.ref(artifactId)})`;

/** The columns a patch sets, updated_at stamped. */
function patchValues(patch: ArtifactPatch) {
  return {
    ...(patch.keyKind !== undefined ? { key_kind: patch.keyKind } : {}),
    ...(patch.keyRef !== undefined ? { key_ref: patch.keyRef } : {}),
    ...(patch.extractedText !== undefined ? { extracted_text: patch.extractedText } : {}),
    ...(patch.extractStatus !== undefined ? { extract_status: patch.extractStatus } : {}),
    ...(patch.digestStatus !== undefined ? { digest_status: patch.digestStatus } : {}),
    ...(patch.ocrStartedAt !== undefined ? { ocr_started_at: patch.ocrStartedAt } : {}),
    ...(patch.ocrFinishedAt !== undefined ? { ocr_finished_at: patch.ocrFinishedAt } : {}),
    ...(patch.ocrMillis !== undefined ? { ocr_millis: patch.ocrMillis } : {}),
    ...(patch.ocrPages !== undefined ? { ocr_pages: patch.ocrPages } : {}),
    updated_at: patch.updatedAt ?? new Date(),
  };
}

const REFERENCE_COLUMNS = [
  'r.id as reference_id',
  'r.mode',
  'r.added_by',
  ...ARTIFACT_COLUMNS.map((column) => `a.${column}` as const),
] as const;

/** The rows a library filter admits (owned vs shared told apart by owner). */
function filterWhere(eb: ExpressionBuilder<DB, 'artifacts'>, filter: LibraryFilter) {
  const owned = eb('owner_subject', '=', filter.viewerSubject);
  const shared = filter.sharedIds.length > 0 ? eb('id', 'in', filter.sharedIds) : eb.val(false);
  const conditions = [];
  switch (filter.show) {
    case 'all':
      conditions.push(eb.or([owned, shared]));
      break;
    case 'uploaded':
      conditions.push(eb.and([owned, eb('origin', '=', 'upload')]));
      break;
    case 'generated':
      conditions.push(eb.and([owned, eb('origin', '=', 'model')]));
      break;
    case 'shared':
      conditions.push(shared);
      break;
  }
  if (filter.spaceId) {
    conditions.push(
      eb(
        'id',
        'in',
        eb
          .selectFrom('artifact_references')
          .select('artifact_id')
          .where('space_id', '=', filter.spaceId)
      )
    );
  }
  if (filter.terms.length > 0) {
    const byName = eb.and(filter.terms.map((term) => eb('filename', 'ilike', likePattern(term))));
    const byDigest = sql<boolean>`search_vector @@ websearch_to_tsquery('english', ${filter.query})`;
    conditions.push(eb.or([byName, byDigest]));
  }
  return eb.and(conditions);
}

export function postgresArtifacts(db: () => Kysely<DB>): ArtifactStore {
  const inChat = (selection: ArtifactChatSelection) =>
    db()
      .selectFrom('artifacts')
      .where('owner_subject', '=', selection.ownerSubject)
      .where('chat_id', '=', selection.chatId)
      .where('id', 'in', selection.artifactIds);
  return {
    async get(artifactId) {
      const row = await db()
        .selectFrom('artifacts')
        .select(ARTIFACT_COLUMNS)
        .where('id', '=', artifactId)
        .executeTakeFirst();
      return row ? artifactFromRow(row) : null;
    },
    async getMany(artifactIds) {
      if (artifactIds.length === 0) return [];
      const rows = await db()
        .selectFrom('artifacts')
        .select(ARTIFACT_COLUMNS)
        .where('id', 'in', artifactIds)
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(artifactFromRow);
    },
    async listByChat(chatId, options = {}) {
      let query = db()
        .selectFrom('artifacts')
        .select(ARTIFACT_COLUMNS)
        .where('chat_id', '=', chatId);
      if (options.origin) query = query.where('origin', '=', options.origin);
      const rows = await query.orderBy('created_at', 'asc').orderBy('id').execute();
      return rows.map(artifactFromRow);
    },
    async findInChat(input) {
      if (!input.id && !input.filename) return null;
      let query = db()
        .selectFrom('artifacts')
        .select(ARTIFACT_COLUMNS)
        .where('chat_id', '=', input.chatId)
        .where('owner_subject', '=', input.ownerSubject);
      query = input.id
        ? query.where('id', '=', input.id)
        : query.where('filename', '=', input.filename ?? '');
      const row = await query
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .limit(1)
        .executeTakeFirst();
      return row ? artifactFromRow(row) : null;
    },
    async getText(artifactId) {
      const row = await db()
        .selectFrom('artifacts')
        .select('extracted_text')
        .where('id', '=', artifactId)
        .executeTakeFirst();
      return row?.extracted_text ?? null;
    },
    async textLengths(artifactIds) {
      if (artifactIds.length === 0) return [];
      const rows = await db()
        .selectFrom('artifacts')
        .select((eb) => [
          'id',
          eb.fn.coalesce(eb.fn('length', ['extracted_text']), sql<number>`0`).as('chars'),
        ])
        .where('id', 'in', artifactIds)
        .orderBy('id')
        .execute();
      return rows.map((row) => ({ id: row.id, chars: Number(row.chars) }));
    },
    async alwaysTextLengths(spaceId, exceptId) {
      const rows = await db()
        .selectFrom('artifact_references as r')
        .innerJoin('artifacts as a', 'a.id', 'r.artifact_id')
        .select((eb) => [
          'a.id',
          eb.fn.coalesce(eb.fn('length', ['a.extracted_text']), sql<number>`0`).as('chars'),
        ])
        .where('r.space_id', '=', spaceId)
        .where('r.mode', '=', 'always')
        .where('a.id', '!=', exceptId ?? '00000000-0000-0000-0000-000000000000')
        .orderBy('a.id')
        .execute();
      return rows.map((row) => ({ id: row.id, chars: Number(row.chars) }));
    },
    async listForSpace(spaceId) {
      const rows = await db()
        .selectFrom('artifact_references as r')
        .innerJoin('artifacts as a', 'a.id', 'r.artifact_id')
        .select(REFERENCE_COLUMNS)
        .where('r.space_id', '=', spaceId)
        .orderBy('r.created_at', 'asc')
        .orderBy('r.id')
        .execute();
      return rows.map((row) => ({
        ...artifactFromRow(row),
        referenceId: row.reference_id,
        mode: row.mode,
        addedBy: row.added_by,
      }));
    },
    async getForSpace(spaceId, artifactId) {
      const row = await db()
        .selectFrom('artifact_references as r')
        .innerJoin('artifacts as a', 'a.id', 'r.artifact_id')
        .select(REFERENCE_COLUMNS)
        .where('r.space_id', '=', spaceId)
        .where('r.artifact_id', '=', artifactId)
        .executeTakeFirst();
      return row
        ? {
            ...artifactFromRow(row),
            referenceId: row.reference_id,
            mode: row.mode,
            addedBy: row.added_by,
          }
        : null;
    },
    async listReferences(artifactId) {
      const rows = await db()
        .selectFrom('artifact_references')
        .select(['id', 'space_id', 'mode', 'added_by'])
        .where('artifact_id', '=', artifactId)
        .orderBy('created_at', 'asc')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        referenceId: row.id,
        spaceId: row.space_id,
        mode: row.mode,
        addedBy: row.added_by,
      }));
    },
    async referenceCounts(artifactIds) {
      if (artifactIds.length === 0) return [];
      const rows = await db()
        .selectFrom('artifact_references')
        .select((eb) => ['artifact_id', eb.fn.count<string>('id').as('count')])
        .where('artifact_id', 'in', artifactIds)
        .groupBy('artifact_id')
        .orderBy('artifact_id')
        .execute();
      return rows.map((row) => ({ artifactId: row.artifact_id, count: Number(row.count) }));
    },
    async spacesUsing(artifactIds) {
      if (artifactIds.length === 0) return [];
      const rows = await db()
        .selectFrom('artifact_references as r')
        .innerJoin('spaces as p', 'p.id', 'r.space_id')
        .select(['r.artifact_id', 'r.mode', 'p.id', 'p.name', 'p.kind'])
        .where('r.artifact_id', 'in', artifactIds)
        .orderBy('r.created_at', 'asc')
        .orderBy('r.id')
        .execute();
      return rows.map((row) => ({
        artifactId: row.artifact_id,
        mode: row.mode,
        spaceId: row.id,
        name: row.name,
        kind: row.kind,
      }));
    },
    async listOwned(ownerSubject) {
      const rows = await db()
        .selectFrom('artifacts')
        .select(ARTIFACT_COLUMNS)
        .where('owner_subject', '=', ownerSubject)
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .execute();
      return rows.map(artifactFromRow);
    },
    async listIndexPending(limit) {
      // The stamp is worked out here, on both sides of the comparison, so
      // an entry is rewritten only when what it was made from has changed.
      const stamp = sql<string>`md5(concat_ws(
        E'\n', a.filename, a.owner_subject, coalesce(a.summary, ''), array_to_string(a.keywords, ',')
      ))`;
      const rows = await db()
        .selectFrom('artifacts as a')
        .leftJoin('knowledge_chunks as k', (join) =>
          join.on('k.provider', '=', 'artifact').on(sql`k.ref_id`, '=', sql`a.id::text`)
        )
        .select([
          'a.id',
          'a.owner_subject',
          'a.filename',
          'a.content_type',
          'a.origin',
          'a.summary',
          'a.keywords',
          'a.updated_at',
          stamp.as('stamp'),
        ])
        .where(sql<boolean>`k.id IS NULL OR k.metadata ->> 'stamp' IS DISTINCT FROM ${stamp}`)
        .orderBy('a.updated_at')
        .orderBy('a.id')
        .limit(limit)
        .execute();
      return rows.map((row) => ({
        id: row.id,
        ownerSubject: row.owner_subject,
        filename: row.filename,
        contentType: row.content_type,
        origin: row.origin,
        summary: row.summary,
        keywords: row.keywords,
        updatedAt: new Date(row.updated_at),
        stamp: row.stamp,
      }));
    },
    async listIndexOrphans(limit) {
      const rows = await db()
        .selectFrom('knowledge_chunks as k')
        .select('k.ref_id')
        .where('k.provider', '=', 'artifact')
        .where(sql<boolean>`NOT EXISTS (SELECT 1 FROM artifacts a WHERE a.id::text = k.ref_id)`)
        .orderBy('k.ref_id')
        .limit(limit)
        .execute();
      return rows.map((row) => row.ref_id);
    },
    async ocrSamples(limit) {
      const rows = await db()
        .selectFrom('artifacts')
        .select(['size_bytes', 'ocr_millis'])
        .where('ocr_millis', 'is not', null)
        .orderBy('ocr_finished_at', 'desc')
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map((row) => ({
        sizeBytes: Number(row.size_bytes),
        millis: row.ocr_millis ?? 0,
      }));
    },
    async libraryCount(filter) {
      const row = await db()
        .selectFrom('artifacts')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where((eb) => filterWhere(eb, filter))
        .executeTakeFirstOrThrow();
      return Number(row.count);
    },
    async libraryRows(filter, { limit, offset }) {
      // The viewer's own artifacts first. Named once, as the query this
      // replaced did: it orders, it doesn't repeat a SELECT expression
      // (src/group-by-parameter.test.ts).
      const ownedFirst = sql`(owner_subject = ${filter.viewerSubject}) desc`;
      const rows = await db()
        .selectFrom('artifacts')
        .select(ARTIFACT_COLUMNS)
        .where((eb) => filterWhere(eb, filter))
        .orderBy(ownedFirst)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'asc')
        .limit(limit)
        .offset(offset)
        .execute();
      return rows.map(artifactFromRow);
    },
    async libraryPosition(filter, focusId) {
      const focused = await db()
        .selectFrom('artifacts')
        .select(['owner_subject', 'created_at'])
        .where('id', '=', focusId)
        .where((eb) => filterWhere(eb, filter))
        .executeTakeFirst();
      if (!focused) return null;
      const focusOwned = focused.owner_subject === filter.viewerSubject;
      const before = await db()
        .selectFrom('artifacts')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where((eb) => filterWhere(eb, filter))
        .where((eb) =>
          focusOwned
            ? eb.and([
                eb('owner_subject', '=', filter.viewerSubject),
                eb('created_at', '>', focused.created_at),
              ])
            : eb.or([
                eb('owner_subject', '=', filter.viewerSubject),
                eb('created_at', '>', focused.created_at),
              ])
        )
        .executeTakeFirstOrThrow();
      return Number(before.count);
    },
    async ownedTotals(ownerSubject) {
      const row = await db()
        .selectFrom('artifacts')
        .select((eb) => [
          eb.fn.countAll<string>().as('count'),
          eb.fn.coalesce(eb.fn.sum<string>('size_bytes'), sql<string>`0`).as('bytes'),
        ])
        .where('owner_subject', '=', ownerSubject)
        .where(copiedFromNowhere('artifacts.id'))
        .executeTakeFirstOrThrow();
      // A version that is the file as it is now shares the row's bytes.
      const earlier = await db()
        .selectFrom('artifact_versions as v')
        .innerJoin('artifacts as a', 'a.id', 'v.artifact_id')
        .select((eb) =>
          eb.fn.coalesce(eb.fn.sum<string>('v.size_bytes'), sql<string>`0`).as('bytes')
        )
        .where('a.owner_subject', '=', ownerSubject)
        .where(copiedFromNowhere('a.id'))
        .whereRef('v.blob_key', '!=', 'a.blob_key')
        .executeTakeFirstOrThrow();
      return { count: Number(row.count), bytes: Number(row.bytes) + Number(earlier.bytes) };
    },
    async listComments(artifactId) {
      const rows = await db()
        .selectFrom('artifact_comments')
        .selectAll()
        .where('artifact_id', '=', artifactId)
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(commentFromRow);
    },
    async addComment(input) {
      const row = await db()
        .insertInto('artifact_comments')
        .values({
          artifact_id: input.artifactId,
          part_id: input.partId,
          anchor: input.anchor,
          author_subject: input.authorSubject,
          body: input.body,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return commentFromRow(row);
    },
    async resolveComment(input) {
      const result = await db()
        .updateTable('artifact_comments')
        .set({ resolved_at: input.resolvedAt })
        .where('artifact_id', '=', input.artifactId)
        .where('id', '=', input.id)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async deleteComment(input) {
      let query = db()
        .deleteFrom('artifact_comments')
        .where('artifact_id', '=', input.artifactId)
        .where('id', '=', input.id);
      if (input.authorSubject !== undefined) {
        query = query.where('author_subject', '=', input.authorSubject);
      }
      const result = await query.executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async remapComments(artifactId, moved) {
      const from = Object.keys(moved);
      if (from.length === 0) return;
      // One statement: every row reads its old id, so a swap lands right.
      const to = from.map((id) => moved[id]);
      await sql`
        UPDATE artifact_comments AS c
        SET part_id = m.new_id
        FROM unnest(${from}::text[], ${to}::text[]) AS m(old_id, new_id)
        WHERE c.artifact_id = ${artifactId} AND c.part_id = m.old_id
      `.execute(db());
    },
    async setSource(source) {
      const values = {
        connector: source.connector,
        drive_id: source.driveId,
        item_id: source.itemId,
        web_url: source.webUrl,
        organization_account_id: source.organizationAccountId,
        content_tag: source.contentTag,
      };
      await db()
        .insertInto('artifact_sources')
        .values({ artifact_id: source.artifactId, ...values })
        .onConflict((oc) =>
          oc.column('artifact_id').doUpdateSet({ ...values, saved_version: null, saved_at: null })
        )
        .execute();
    },
    async getSource(artifactId) {
      const row = await db()
        .selectFrom('artifact_sources')
        .selectAll()
        .where('artifact_id', '=', artifactId)
        .executeTakeFirst();
      return row ? sourceFromRow(row) : null;
    },
    async listSources(artifactIds) {
      if (artifactIds.length === 0) return [];
      const rows = await db()
        .selectFrom('artifact_sources')
        .selectAll()
        .where('artifact_id', 'in', [...artifactIds])
        .execute();
      return rows.map(sourceFromRow);
    },
    async markSourceSaved(artifactId, version, now, contentTag) {
      await db()
        .updateTable('artifact_sources')
        .set({ saved_version: version, saved_at: now, content_tag: contentTag })
        .where('artifact_id', '=', artifactId)
        .execute();
    },
    async dropVersions(artifactId) {
      const dropped = await db()
        .deleteFrom('artifact_versions as v')
        .where('v.artifact_id', '=', artifactId)
        .returning('v.blob_key')
        .execute();
      const current = await db()
        .selectFrom('artifacts')
        .select('blob_key')
        .where('id', '=', artifactId)
        .executeTakeFirst();
      return [...new Set(dropped.map((row) => row.blob_key))]
        .filter((key) => key !== current?.blob_key)
        .sort();
    },
    async rewindVersions(artifactId, toVersion, blobKey) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const target = await trx
            .selectFrom('artifact_versions')
            .select(['id', 'blob_key'])
            .where('artifact_id', '=', artifactId)
            .where('version', '=', toVersion)
            .forUpdate()
            .executeTakeFirst();
          if (!target) return null;
          const later = await trx
            .deleteFrom('artifact_versions')
            .where('artifact_id', '=', artifactId)
            .where('version', '>', toVersion)
            .returning('blob_key')
            .execute();
          await trx
            .updateTable('artifact_versions')
            .set({ blob_key: blobKey })
            .where('id', '=', target.id)
            .execute();
          return [...new Set([target.blob_key, ...later.map((row) => row.blob_key)])]
            .filter((key) => key !== blobKey)
            .sort();
        });
    },
    async listVersions(artifactId) {
      const rows = await db()
        .selectFrom('artifact_versions')
        .selectAll()
        .where('artifact_id', '=', artifactId)
        .orderBy('version', 'desc')
        .execute();
      return rows.map(versionFromRow);
    },
    async getVersion(artifactId, version) {
      const row = await db()
        .selectFrom('artifact_versions')
        .selectAll()
        .where('artifact_id', '=', artifactId)
        .where('version', '=', version)
        .executeTakeFirst();
      return row ? versionFromRow(row) : null;
    },
    async recordVersion(input) {
      return db()
        .transaction()
        .execute(async (trx) => {
          // The artifact's row is the lock: two changes number one after the other.
          const artifact = await trx
            .selectFrom('artifacts')
            .select('id')
            .where('id', '=', input.artifactId)
            .forUpdate()
            .executeTakeFirst();
          if (!artifact) return null;
          const last = await trx
            .selectFrom('artifact_versions')
            .select((eb) => eb.fn.max('version').as('version'))
            .where('artifact_id', '=', input.artifactId)
            .executeTakeFirstOrThrow();
          let highest = last.version ?? 0;
          if (highest === 0) {
            await trx
              .insertInto('artifact_versions')
              .values(versionValues(input.artifactId, 1, input.previous))
              .execute();
            highest = 1;
          }
          const row = await trx
            .insertInto('artifact_versions')
            .values(versionValues(input.artifactId, highest + 1, input.next))
            .returningAll()
            .executeTakeFirstOrThrow();
          return versionFromRow(row);
        });
    },
    async countExisting(artifactIds) {
      if (artifactIds.length === 0) return 0;
      const row = await db()
        .selectFrom('artifacts')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('id', 'in', artifactIds)
        .executeTakeFirstOrThrow();
      return Number(row.count);
    },
    async listNeedingOcr(selection) {
      if (selection.artifactIds.length === 0) return [];
      const rows = await inChat(selection)
        .select(ARTIFACT_COLUMNS)
        .where('extract_status', '=', 'needs_ocr')
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(artifactFromRow);
    },
    async listUnsent(selection) {
      if (selection.artifactIds.length === 0) return [];
      const rows = await inChat(selection)
        .select([...ARTIFACT_COLUMNS, 'extracted_text'])
        .where('message_id', 'is', null)
        .orderBy('created_at', 'asc')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({ ...artifactFromRow(row), extractedText: row.extracted_text }));
    },
    async create(input) {
      const row = await db()
        .insertInto('artifacts')
        .values({
          id: input.id,
          owner_subject: input.ownerSubject,
          chat_id: input.chatId,
          message_id: input.messageId,
          origin: input.origin,
          key_kind: input.keyKind,
          key_ref: input.keyRef,
          blob_key: input.blobKey,
          filename: input.filename,
          content_type: input.contentType,
          size_bytes: input.sizeBytes,
          extracted_text: input.extractedText,
          extract_status: input.extractStatus,
          digest_status: input.digestStatus,
        })
        .returning(ARTIFACT_COLUMNS)
        .executeTakeFirstOrThrow();
      return artifactFromRow(row);
    },
    async update(artifactId, patch) {
      const result = await db()
        .updateTable('artifacts')
        .set(patchValues(patch))
        .where('id', '=', artifactId)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async rename(input) {
      const result = await db()
        .updateTable('artifacts')
        .set({ filename: input.filename, updated_at: new Date() })
        .where('id', '=', input.artifactId)
        .where('owner_subject', '=', input.ownerSubject)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async delete(artifactId) {
      const result = await db()
        .deleteFrom('artifacts')
        .where('id', '=', artifactId)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async transferOwnership(artifactId, newOwnerSubject) {
      await db()
        .transaction()
        .execute(async (trx) => {
          await trx
            .updateTable('artifacts')
            .set({ owner_subject: newOwnerSubject, updated_at: new Date() })
            .where('id', '=', artifactId)
            .execute();
          // Owners need no grant; the old owner keeps none of their wrappings.
          await trx
            .deleteFrom('resource_access_grants')
            .where('resource_kind', '=', 'artifact')
            .where('resource_id', '=', artifactId)
            .where('grantee_subject', '=', newOwnerSubject)
            .execute();
          await trx
            .updateTable('resource_access_grants')
            .set({ owner_subject: newOwnerSubject })
            .where('resource_kind', '=', 'artifact')
            .where('resource_id', '=', artifactId)
            .execute();
        });
    },
    async adoptContent(targetId, sourceId) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const source = await trx
            .selectFrom('artifacts')
            .select([
              'blob_key',
              'filename',
              'content_type',
              'size_bytes',
              'extracted_text',
              'extract_status',
              'digest_status',
            ])
            .where('id', '=', sourceId)
            .executeTakeFirst();
          if (!source) return false;
          const result = await trx
            .updateTable('artifacts')
            .set({
              blob_key: source.blob_key,
              filename: source.filename,
              content_type: source.content_type,
              size_bytes: source.size_bytes,
              extracted_text: source.extracted_text,
              extract_status: source.extract_status,
              // The old digest described the old bytes: start over.
              summary: null,
              keywords: [],
              search_vector: null,
              digest_status: source.digest_status,
              updated_at: new Date(),
            })
            .where('id', '=', targetId)
            .executeTakeFirst();
          if (Number(result.numUpdatedRows) === 0) return false;
          await trx.deleteFrom('artifacts').where('id', '=', sourceId).execute();
          return true;
        });
    },
    async storeDigest(artifactId, digest) {
      if (!digest) {
        await db()
          .updateTable('artifacts')
          .set({ digest_status: 'failed', updated_at: new Date() })
          .where('id', '=', artifactId)
          .execute();
        return;
      }
      const keywords = digest.keywords.join(' ');
      await db()
        .updateTable('artifacts')
        .set({
          summary: digest.summary,
          keywords: digest.keywords,
          digest_status: 'done',
          search_vector: sql`setweight(to_tsvector('english', ${keywords}), 'A') || setweight(to_tsvector('english', ${digest.summary}), 'B')`,
          updated_at: new Date(),
        })
        .where('id', '=', artifactId)
        .execute();
    },
    async copyDigest(input) {
      await db()
        .updateTable('artifacts')
        .set((eb) => ({
          summary: input.summary,
          keywords: input.keywords,
          search_vector: eb
            .selectFrom('artifacts')
            .select('search_vector')
            .where('id', '=', input.sourceId),
          digest_status: 'done',
        }))
        .where('id', '=', input.targetId)
        .execute();
    },
    async claimDigest(artifactId, staleBefore) {
      const claimed = await db()
        .updateTable('artifacts')
        .set({ digest_status: 'running', updated_at: new Date() })
        .where('id', '=', artifactId)
        .where((eb) =>
          eb.or([
            eb('digest_status', '=', 'pending'),
            eb.and([eb('digest_status', '=', 'running'), eb('updated_at', '<', staleBefore)]),
          ])
        )
        .returning('id')
        .executeTakeFirst();
      return claimed !== undefined;
    },
    async claimOcr(artifactId, now, staleBefore) {
      // Conditional, so two requests at once start one run between them.
      const claimed = await db()
        .updateTable('artifacts')
        .set({ ocr_started_at: now, updated_at: now })
        .where('id', '=', artifactId)
        .where((eb) =>
          eb.or([eb('ocr_started_at', 'is', null), eb('ocr_started_at', '<', staleBefore)])
        )
        .executeTakeFirst();
      return Number(claimed.numUpdatedRows) > 0;
    },
    async addReference(input) {
      const row = await db()
        .insertInto('artifact_references')
        .values({
          artifact_id: input.artifactId,
          space_id: input.spaceId,
          mode: input.mode,
          added_by: input.addedBy,
        })
        .onConflict((oc) =>
          oc.columns(['artifact_id', 'space_id']).doUpdateSet({ mode: input.mode })
        )
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    },
    async setReferenceMode(input) {
      const result = await db()
        .updateTable('artifact_references')
        .set({ mode: input.mode })
        .where('artifact_id', '=', input.artifactId)
        .where('space_id', '=', input.spaceId)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async removeReference(input) {
      const result = await db()
        .deleteFrom('artifact_references')
        .where('artifact_id', '=', input.artifactId)
        .where('space_id', '=', input.spaceId)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async listBlobsInChats(chatIds) {
      if (chatIds.length === 0) return [];
      const rows = await db()
        .selectFrom('artifacts')
        .select(['id', 'chat_id', 'blob_key'])
        .where('chat_id', 'in', [...chatIds])
        .union((eb) =>
          eb
            .selectFrom('artifact_versions as v')
            .innerJoin('artifacts as a', 'a.id', 'v.artifact_id')
            .select(['a.id', 'a.chat_id', 'v.blob_key'])
            .where('a.chat_id', 'in', [...chatIds])
        )
        .orderBy('id')
        .orderBy('blob_key')
        .execute();
      return rows.map((row) => ({ id: row.id, chatId: row.chat_id, blobKey: row.blob_key }));
    },
    async listCopiesInChats(chatIds) {
      if (chatIds.length === 0) return [];
      return copies(copiesQuery(db()).where('a.chat_id', 'in', [...chatIds]));
    },
    async listCopiesInArchivedChats() {
      return copies(copiesQuery(db()).where('c.archived_at', 'is not', null));
    },
    async listKeptInChats(chatIds) {
      if (chatIds.length === 0) return [];
      const rows = await db()
        .selectFrom('artifacts as a')
        .innerJoin('chats as c', 'c.id', 'a.chat_id')
        .select(['a.id', 'a.chat_id', 'a.owner_subject', 'a.key_kind'])
        .where('a.chat_id', 'in', [...chatIds])
        .where((eb) =>
          eb.or([
            eb('a.owner_subject', '!=', eb.ref('c.owner_subject')),
            eb.exists(
              eb
                .selectFrom('artifact_references as r')
                .select('r.id')
                .whereRef('r.artifact_id', '=', 'a.id')
            ),
            eb.exists(
              eb
                .selectFrom('resource_access_grants as g')
                .select('g.id')
                .where('g.resource_kind', '=', 'artifact')
                .whereRef('g.resource_id', '=', 'a.id')
            ),
          ])
        )
        .orderBy('a.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        chatId: row.chat_id ?? '',
        ownerSubject: row.owner_subject,
        keyKind: row.key_kind,
      }));
    },
    async detachFromChats(artifactIds) {
      if (artifactIds.length === 0) return 0;
      const result = await db()
        .updateTable('artifacts')
        .set({ chat_id: null })
        .where('id', 'in', [...artifactIds])
        .executeTakeFirst();
      return Number(result.numUpdatedRows);
    },
  };
}

/** Copies of SharePoint and OneDrive files that can go (types.ts, listCopiesInChats), before the chats are named. */
function copiesQuery(db: Kysely<DB>) {
  return db
    .selectFrom('artifacts as a')
    .innerJoin('artifact_sources as s', 's.artifact_id', 'a.id')
    .innerJoin('chats as c', 'c.id', 'a.chat_id')
    .select(['a.id', 'a.chat_id', 'a.blob_key'])
    .whereRef('a.owner_subject', '=', 'c.owner_subject')
    .where((eb) =>
      eb.not(
        eb.or([
          eb.exists(
            eb
              .selectFrom('artifact_versions as v')
              .select('v.id')
              .whereRef('v.artifact_id', '=', 'a.id')
          ),
          eb.exists(
            eb
              .selectFrom('artifact_references as r')
              .select('r.id')
              .whereRef('r.artifact_id', '=', 'a.id')
          ),
          eb.exists(
            eb
              .selectFrom('resource_access_grants as g')
              .select('g.id')
              .where('g.resource_kind', '=', 'artifact')
              .whereRef('g.resource_id', '=', 'a.id')
          ),
        ])
      )
    );
}

async function copies(
  query: ReturnType<typeof copiesQuery>
): Promise<{ id: string; chatId: string | null; blobKey: string }[]> {
  const rows = await query.orderBy('a.id').execute();
  return rows.map((row) => ({ id: row.id, chatId: row.chat_id, blobKey: row.blob_key }));
}
