/**
 * For tests: a repository Renkei keeps, with people already seen to read
 * it on its host — what a code space's owner becomes when they make the
 * space or open it (repository.ts), without a host to ask.
 */

import { getDataStore, type CiRepositoryRecord } from '@renkei/db';
import type { Host } from '@renkei/ci-blocks';
import { repositoryFor } from './repository';

export async function seenRepository(
  host: Host,
  fullName: string,
  ...readers: string[]
): Promise<CiRepositoryRecord> {
  const repository = await repositoryFor(host, fullName);
  for (const subject of readers) {
    await getDataStore().ciRepositories.markReader(repository.id, subject, new Date());
  }
  return repository;
}
