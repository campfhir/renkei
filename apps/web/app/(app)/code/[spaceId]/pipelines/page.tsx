import { redirect } from 'next/navigation';

/**
 * why: a code space's pipelines, runs and variables moved to its Environments
 * page, by branch. Old links land there.
 */
export default async function MovedToEnvironments({
  params,
}: {
  params: Promise<{ spaceId: string }>;
}): Promise<never> {
  const { spaceId } = await params;
  redirect(`/code/${spaceId}/environments`);
}
