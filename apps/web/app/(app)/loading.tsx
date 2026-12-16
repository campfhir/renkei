import { PageSkeleton, SkeletonCards } from '@/components/skeleton';

export default function TenantLoading() {
  return (
    <PageSkeleton label="Loading…" actions={1}>
      <SkeletonCards count={3} lines={2} chips={2} />
    </PageSkeleton>
  );
}
