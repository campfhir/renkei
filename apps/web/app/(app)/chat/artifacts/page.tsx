import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { tenantBlobStoreConfigured } from '@renkei/blob-store';
import { getOrgSettings } from '@renkei/settings';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { parseLibraryQuery } from '@/lib/chat/artifact-library-params';
import { queryLibrary } from '@/lib/chat/artifact-library-query';
import { digestPendingArtifactIds } from '@/lib/chat/artifact-digest';
import { listProjectsById } from '@/lib/chat/projects';
import { listAccessibleProjectIds } from '@/lib/chat/access';
import { listShownBulkJobs } from '@/lib/chat/artifact-bulk-job';
import { listTransfers } from '@/lib/transfers/transfers';
import { storageUse } from '@/lib/uploads/storage-use';
import ArtifactsIndex from '../_components/artifacts-index';

/**
 * Artifacts: the files this person uploaded and the files their chats
 * generated, with where each is used; and the ones shared with them
 * (docs/artifacts-design.md). One page at a time, chosen in the
 * database by what the URL asks for (artifact-library-params.ts):
 * `?q=` searches names and digests, `show`, `project` and `page` narrow
 * and turn; `?artifact=<id>` opens one — the link a notification
 * carries — on the page it sits on. With the organization's digest
 * switch on, rows on the page still waiting for their digest are asked
 * for after the response, a few at a time. The person's bulk jobs (delete,
 * OCR, add to a project over many files) come along, so the page shows how
 * far each got and what failed (lib/chat/artifact-bulk-job.ts). What the
 * person stores against the organization's allowance is shown beside the
 * count of their files (lib/uploads/storage-allowance.ts).
 */
export default async function ArtifactsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/chat/artifacts`));
  const query = parseLibraryQuery(await searchParams);
  const [page, uploads, projectIds, settings, jobs, transfers, storage] = await Promise.all([
    queryLibrary(session.subject, query),
    tenantBlobStoreConfigured(),
    listAccessibleProjectIds(session.subject),
    getOrgSettings(),
    listShownBulkJobs(session.subject),
    listTransfers(session.subject),
    storageUse(session.subject),
  ]);
  const digests = settings.ok && settings.val.artifactDigestEnabled;
  const projects = (await listProjectsById(projectIds, { orderBy: 'name' })).map((project) => ({
    id: project.id,
    name: project.name,
    kind: project.kind,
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
      projects={projects}
      selectedId={query.focus}
      jobs={jobs}
      transfers={transfers}
      storage={storage}
      now={Date.now()}
    />
  );
}
