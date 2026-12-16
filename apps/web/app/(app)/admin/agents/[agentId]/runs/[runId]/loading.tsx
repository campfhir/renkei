import { PageSkeleton, SkeletonCards } from '@/components/skeleton';

export default function AdminAgentsAgentidRunsRunidLoading() {
  return (
    <PageSkeleton label="Loading task…" back>
      <SkeletonCards count={3} lines={3} chips={0} />
    </PageSkeleton>
  );
}
