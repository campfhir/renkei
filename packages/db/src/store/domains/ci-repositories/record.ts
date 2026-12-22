import type { Selectable } from 'kysely';
import type { CiRepositories } from '../../../db.types';
import type { CiRepositoryRecord } from './types';

export function ciRepositoryFromRow(row: Selectable<CiRepositories>): CiRepositoryRecord {
  return {
    id: row.id,
    host: row.host,
    fullName: row.full_name,
    repoKey: row.repo_key,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}
