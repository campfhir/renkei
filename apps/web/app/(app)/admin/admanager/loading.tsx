import { PageSkeleton, SkeletonRows } from '@/components/skeleton';

export default function AdManagerInstancesLoading() {
  return (
    <PageSkeleton label="Loading ADManager Plus instances…">
      <SkeletonRows count={3} pill={false} />
    </PageSkeleton>
  );
}
