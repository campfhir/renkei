import { PageSkeleton, SkeletonRows } from '@/components/skeleton';

export default function MirthInstancesLoading() {
  return (
    <PageSkeleton label="Loading Mirth instances…">
      <SkeletonRows count={3} pill={false} />
    </PageSkeleton>
  );
}
