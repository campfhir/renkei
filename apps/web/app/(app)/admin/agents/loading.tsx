import { PageSkeleton, SkeletonCards } from '@/components/skeleton';

export default function AdminAgentsLoading() {
  return (
    <PageSkeleton label="Loading bot oversight…" width="4xl">
      <SkeletonCards count={4} lines={1} chips={3} />
    </PageSkeleton>
  );
}
