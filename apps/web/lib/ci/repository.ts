/**
 * The repository a code space is on, as Renkei keeps it: what the
 * space's pipelines, environments, deployments and health check-ins hang
 * from (migration 255). A pipeline file lives in the repository and
 * deploys what the repository holds, so everyone with a code space on it
 * sees the same — the space itself, its files, chats and variables, stays
 * its owner's unless they share it.
 *
 * A space only names a repository, and anyone can type a name. So a
 * space shows what its repository keeps once its owner was seen to read
 * the repository on its host, with their own connection: asked when the
 * space is made, and again when the owner opens it and the last sighting
 * is a day old. People the space is shared with see it on the owner's
 * standing, as they see the rest of the space. A host that cannot be
 * asked right now does not turn away an owner seen within the week; one
 * it has refused for longer is forgotten.
 */

import { getDataStore, type CiRepositoryRecord } from '@renkei/db';
import type { Host } from '@renkei/ci-blocks';
import { getPublicBaseUrl } from '@renkei/settings';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { bitbucketHostAdapter } from '@/lib/code/repo-host-bitbucket';
import { githubHostAdapter } from '@/lib/code/repo-host-github';

export interface Caller {
  subject: string;
  origin: string;
}

const HOUR = 60 * 60 * 1000;
/** How long a sighting stands before the host is asked again. */
export const SEEN_FOR_MS = 24 * HOUR;
/** How long one stands when the host cannot be asked. */
export const SEEN_GRACE_MS = 7 * 24 * HOUR;

export type Sighting = 'fresh' | 'stale' | 'none';

/** What a person's last sighting is worth now. */
export function sightingAt(checkedAt: Date | null, now: Date): Sighting {
  if (!checkedAt) return 'none';
  const age = now.getTime() - checkedAt.getTime();
  if (age < SEEN_FOR_MS) return 'fresh';
  return age < SEEN_GRACE_MS ? 'stale' : 'none';
}

/** A repository's name as it is kept: lower case, as both hosts compare names. */
export function repositoryName(fullName: string): string {
  return fullName.trim().toLowerCase();
}

/** The repository of that host and name, recorded when it was not. */
export async function repositoryFor(host: Host, fullName: string): Promise<CiRepositoryRecord> {
  const store = getDataStore().ciRepositories;
  const name = repositoryName(fullName);
  const repository = await store.ensure(host, name);
  // GitHub's tokens name a repository by its name; Bitbucket's by a UUID
  // someone has to ask it for (report-step.ts, pipeline-builder.ts).
  if (host === 'github' && repository.repoKey !== name) {
    await store.setRepoKey(repository.id, name);
    return { ...repository, repoKey: name };
  }
  return repository;
}

/** The repository if Renkei keeps anything for it; nothing is recorded. */
export function knownRepository(host: Host, fullName: string): Promise<CiRepositoryRecord | null> {
  return getDataStore().ciRepositories.find(host, repositoryName(fullName));
}

export function hostOf(provider: string): Host | null {
  return provider === GITHUB ? 'github' : provider === ATLASSIAN_BITBUCKET ? 'bitbucket' : null;
}

/** What of a space says which repository it is on and whose standing counts. */
export interface OnRepository {
  ownerSubject: string;
  repo: { provider: string; fullName: string } | null;
}

/**
 * The space's repository, when the space may show what it keeps: its
 * owner was seen to read it. Null otherwise, and for a space on no
 * Bitbucket or GitHub repository. Calls no host.
 */
export async function repositoryOfSpace(space: OnRepository): Promise<CiRepositoryRecord | null> {
  const host = space.repo ? hostOf(space.repo.provider) : null;
  if (!space.repo || !host) return null;
  const repository = await knownRepository(host, space.repo.fullName);
  if (!repository) return null;
  const seen = await getDataStore().ciRepositories.readersAmong(repository.id, [
    space.ownerSubject,
  ]);
  return seen.length > 0 ? repository : null;
}

async function hostShows(
  host: Host,
  caller: Caller,
  fullName: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const adapter = host === 'github' ? githubHostAdapter(caller) : bitbucketHostAdapter(caller);
  const listed = await adapter.listBranches(fullName);
  return listed.ok ? { ok: true } : { ok: false, error: listed.error };
}

export type Opened = { ok: true; repository: CiRepositoryRecord } | { ok: false; error: string };

/**
 * The space's repository for someone opening the space: where they are
 * its owner and their last sighting has gone stale, the host is asked
 * with their own connection; anyone else comes in on the owner's
 * standing. Says why when the repository's records are not theirs to see.
 */
export async function openRepository(
  caller: Caller,
  space: OnRepository,
  now: Date
): Promise<Opened> {
  const host = space.repo ? hostOf(space.repo.provider) : null;
  if (!space.repo || !host) {
    return { ok: false, error: 'Only a Bitbucket or GitHub repository has a pipeline.' };
  }
  const hostName = host === 'github' ? 'GitHub' : 'Bitbucket';
  if (caller.subject !== space.ownerSubject) {
    const repository = await repositoryOfSpace(space);
    if (repository) return { ok: true, repository };
    return {
      ok: false,
      error: `This space’s owner has not been seen to read ${space.repo.fullName} on ${hostName}, so its pipelines, environments and deployments are not shown here; they show once the owner opens the space.`,
    };
  }
  const store = getDataStore().ciRepositories;
  const repository = await repositoryFor(host, space.repo.fullName);
  const sighting = sightingAt(await store.readerCheckedAt(repository.id, caller.subject), now);
  if (sighting === 'fresh') return { ok: true, repository };
  const shown = await hostShows(host, caller, repository.fullName);
  if (shown.ok) {
    await store.markReader(repository.id, caller.subject, now);
    return { ok: true, repository };
  }
  if (sighting === 'stale') return { ok: true, repository };
  await store.dropReader(repository.id, caller.subject);
  return {
    ok: false,
    error: `${hostName} did not show you ${repository.fullName}, so its pipelines, environments and deployments are not shown here: ${shown.error}`,
  };
}

/**
 * openRepository for a chat tool or a job, which has a person but no
 * request: why the repository's records are not theirs to see, or null.
 */
export async function repositoryRefusal(
  subject: string,
  space: OnRepository
): Promise<string | null> {
  const opened = await openRepository(
    { subject, origin: getPublicBaseUrl() ?? '' },
    space,
    new Date()
  );
  return opened.ok ? null : opened.error;
}
