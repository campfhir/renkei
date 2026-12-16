import { PageSkeleton, SkeletonCards } from '@/components/skeleton';

export default function TutorialsLoading() {
  return (
    <PageSkeleton label="Loading tutorials…">
      <SkeletonCards count={4} />
    </PageSkeleton>
  );
}
