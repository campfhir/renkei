import { redirect } from 'next/navigation';

/**
 * A space's page under Deployments (and its Pipeline and Runs &
 * variables tabs) moved to the code space's Environments tab. Old
 * links land there.
 */
export default async function MovedToTheEnvironmentsTab({
  params,
}: {
  params: Promise<{ spaceId: string }>;
}): Promise<never> {
  const { spaceId } = await params;
  redirect(`/code/${spaceId}?tab=environments`);
}
