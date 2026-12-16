import { PageSkeleton, Skeleton, SkeletonForm } from '@/components/skeleton';

export default function AgentsAgentidEditLoading() {
  return (
    <PageSkeleton label="Loading bot…" actions={1}>
      <SkeletonForm fields={2} />
      <Skeleton className="mt-6 h-64 w-full rounded-xl" />
    </PageSkeleton>
  );
}
