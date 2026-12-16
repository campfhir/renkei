import { PageSkeleton, SkeletonRows } from '@/components/skeleton';

export default function FileSharesLoading() {
  return (
    <PageSkeleton label="Loading file shares…">
      <SkeletonRows count={3} pill={false} />
    </PageSkeleton>
  );
}
