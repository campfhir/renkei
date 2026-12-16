import { PageSkeleton, SkeletonForm } from '@/components/skeleton';

export default function AdminFileSharesShareidLoading() {
  return (
    <PageSkeleton label="Loading file share…" back>
      <SkeletonForm fields={5} />
    </PageSkeleton>
  );
}
