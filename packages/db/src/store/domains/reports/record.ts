import type { Selectable } from 'kysely';
import type { Reports } from '../../../db.types';
import type { ReportRecord } from './types';

export function reportFromRow(row: Selectable<Reports>): ReportRecord {
  return {
    id: row.id,
    subject: row.subject,
    kind: row.kind === 'rating' ? 'rating' : 'issue',
    rating: row.rating === 'up' || row.rating === 'down' ? row.rating : null,
    comment: row.comment,
    page: row.page,
    chatId: row.chat_id,
    turnKey: row.turn_key,
    model: row.model,
    details: row.details,
    announcedAt: row.announced_at ? new Date(row.announced_at) : null,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}
