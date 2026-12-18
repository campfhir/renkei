import { redirect } from 'next/navigation';

/**
 * A code space's pipelines, built by branch, are on its Environments
 * tab. Old links land there.
 */
export default async function MovedToTheEnvironmentsTab({
  params,
}: {
  params: Promise<{ spaceId: string }>;
}): Promise<never> {
  const { spaceId } = await params;
  redirect(`/code/${spaceId}?tab=environments`);
}
