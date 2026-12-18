import { redirect } from 'next/navigation';

/**
 * A code space's Environments are a tab of its page now
 * (`/code/[spaceId]?tab=environments`). Links from before — a
 * deployment's notification already sent, a bookmark — land there with
 * what they picked: `env`, `branch`, a variable to set (`set`, `scope`,
 * `secret`), and the branch's Runs or Variables, which the address called
 * `tab` here and calls `view` there.
 */
export default async function MovedToTheEnvironmentsTab({
  params,
  searchParams,
}: {
  params: Promise<{ spaceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<never> {
  const { spaceId } = await params;
  const query = await searchParams;
  const next = new URLSearchParams({ tab: 'environments' });
  for (const key of ['env', 'branch', 'set', 'scope', 'secret']) {
    const value = query[key];
    if (typeof value === 'string') next.set(key, value);
  }
  const view = query.view ?? query.tab;
  if (typeof view === 'string') next.set('view', view);
  redirect(`/code/${spaceId}?${next.toString()}`);
}
