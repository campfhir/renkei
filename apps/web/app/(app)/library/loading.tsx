import { PageSkeleton, Skeleton, SkeletonText } from '@/components/skeleton';

/** The Library: the search box and the first results. */
export default function LibraryLoading() {
  return (
    <PageSkeleton label="Loading your library…">
      <Skeleton className="h-10 w-full rounded-md" />
      <SkeletonText lines={3} className="mt-4" />
    </PageSkeleton>
  );
}
