import { PageSkeleton, SkeletonRows } from '@/components/skeleton';

export default function CodeServicesLoading() {
  return (
    <PageSkeleton label="Loading image rules…">
      <SkeletonRows count={6} pill={false} />
    </PageSkeleton>
  );
}
