import { redirect } from 'next/navigation';

/**
 * A code space's runs are its Actions (GitHub) or Pipelines (Bitbucket)
 * tab now. Old links land there.
 */
export default async function MovedToTheRunsTab({
  params,
}: {
  params: Promise<{ spaceId: string }>;
}): Promise<never> {
  const { spaceId } = await params;
  redirect(`/code/${spaceId}?tab=pipelines`);
}
