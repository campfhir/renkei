import { PageSkeleton, SkeletonForm } from '@/components/skeleton';

/** The short "New bot" form, before the person's connections and other bots arrive. */
export default function AgentsNewLoading() {
  return (
    <PageSkeleton label="Loading…" actions={0}>
      <SkeletonForm fields={4} />
    </PageSkeleton>
  );
}
