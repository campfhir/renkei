import { PageSkeleton, SkeletonRows } from '@/components/skeleton';

/** Space templates: a row per template. */
export default function SpaceTemplatesLoading() {
  return (
    <PageSkeleton label="Loading templates…">
      <SkeletonRows count={4} pill={false} />
    </PageSkeleton>
  );
}
