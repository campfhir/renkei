import { PageSkeleton, SkeletonForm } from '@/components/skeleton';

export default function AgentsNewLoading() {
  return (
    <PageSkeleton label="Loading…" actions={0}>
      <SkeletonForm fields={4} />
    </PageSkeleton>
  );
}
