import { PageSkeleton, SkeletonTable } from '@/components/skeleton';

export default function AdminAccessLoading() {
  return (
    <PageSkeleton label="Loading access…">
      <SkeletonTable rows={6} columns={5} />
    </PageSkeleton>
  );
}
