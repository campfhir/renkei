import { PageSkeleton, Skeleton, SkeletonForm } from '@/components/skeleton';

export default function AgentsNewFullLoading() {
  return (
    <PageSkeleton label="Loading…" actions={0}>
      <SkeletonForm fields={2} />
      <Skeleton className="mt-6 h-64 w-full rounded-xl" />
    </PageSkeleton>
  );
}
