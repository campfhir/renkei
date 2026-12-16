import { redirect } from 'next/navigation';

/**
 * why: a space's page under Deployments (and its Pipeline and Runs &
 * variables tabs) moved to the code space's Environments page. Old links
 * land there.
 */
export default async function MovedToEnvironments({
  params,
}: {
  params: Promise<{ spaceId: string }>;
}): Promise<never> {
  const { spaceId } = await params;
  redirect(`/code/${spaceId}/environments`);
}
