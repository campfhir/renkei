import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { tenantBlobStoreConfigured } from '@renkei/blob-store';
import { getOrgSettings } from '@renkei/settings';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { parseLibraryQuery } from '@/lib/chat/artifact-library-params';
import { queryLibrary } from '@/lib/chat/artifact-library-query';
import { digestPendingArtifactIds } from '@/lib/chat/artifact-digest';
import { listSpacesById } from '@/lib/chat/spaces';
import { listAccessibleSpaceIds } from '@/lib/chat/access';
import { listShownBulkJobs } from '@/lib/chat/artifact-bulk-job';
import { listTransfers } from '@/lib/transfers/transfers';
import { storageUse } from '@/lib/uploads/storage-use';
import ArtifactsIndex from '../_components/artifacts-index';

/**
 * why: `?artifact=<id>` is the link a notification carries, so it opens the
 * artifact on the page it sits on (docs/artifacts-design.md).
 */
export default async function ArtifactsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/chat/artifacts`));
  const query = parseLibraryQuery(await searchParams);
  const [page, uploads, spaceIds, settings, jobs, transfers, storage] = await Promise.all([
    queryLibrary(session.subject, query),
    tenantBlobStoreConfigured(),
    listAccessibleSpaceIds(session.subject),
    getOrgSettings(),
    listShownBulkJobs(session.subject),
    listTransfers(session.subject),
    storageUse(session.subject),
  ]);
  const digests = settings.ok && settings.val.artifactDigestEnabled;
  const spaces = (await listSpacesById(spaceIds, { orderBy: 'name' })).map((space) => ({
    id: space.id,
    name: space.name,
    kind: space.kind,
  }));
  const undigested = page.artifacts
    .filter((item) => item.digestStatus === 'pending' || item.digestStatus === 'running')
    .map((item) => item.id);
  if (digests && undigested.length > 0) {
    const subject = session.subject;
    after(async () => {
      await digestPendingArtifactIds(subject, undigested);
    });
  }
  return (
    <ArtifactsIndex
      page={page}
      query={query}
      uploads={uploads}
      digests={digests}
      spaces={spaces}
      selectedId={query.focus}
      jobs={jobs}
      transfers={transfers}
      storage={storage}
      now={Date.now()}
    />
  );
}
