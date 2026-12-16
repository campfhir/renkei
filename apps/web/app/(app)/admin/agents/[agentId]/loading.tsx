import { PageSkeleton, SkeletonCards, SkeletonText } from '@/components/skeleton';

export default function AdminAgentsAgentidLoading() {
  return (
    <PageSkeleton label="Loading bot…" back actions={1}>
      <SkeletonText lines={2} className="mb-6" />
      <SkeletonCards count={2} lines={2} chips={2} />
    </PageSkeleton>
  );
}
