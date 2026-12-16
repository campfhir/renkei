import { redirect } from 'next/navigation';

/**
 * why: a bot used to have a screen of its own to be edited on. Each part of it
 * is now changed where its page shows it, so an old link or bookmark to
 * that screen lands on the page.
 */
export default async function EditAgentPage({
  params,
}: {
  params: Promise<{ agentId: string }>;
}): Promise<never> {
  const { agentId } = await params;
  redirect(`/agents/${agentId}`);
}
