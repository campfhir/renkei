import { PageSkeleton, SkeletonForm } from '@/components/skeleton';

export default function AdminStorageLoading() {
  return (
    <PageSkeleton label="Loading storage…">
      <SkeletonForm fields={4} />
    </PageSkeleton>
  );
}
