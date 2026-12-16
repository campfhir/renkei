import { PageSkeleton, SkeletonPills, SkeletonRows } from '@/components/skeleton';

export default function AdminAgentRunsLoading() {
  return (
    <PageSkeleton label="Loading tasks…" back subtitle={false}>
      <SkeletonPills count={7} />
      <SkeletonRows count={8} />
    </PageSkeleton>
  );
}
