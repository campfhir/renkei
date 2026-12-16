import { PageSkeleton, SkeletonRows } from '@/components/skeleton';

export default function CalendarsLoading() {
  return (
    <PageSkeleton label="Loading calendars…">
      <SkeletonRows count={3} pill={false} />
    </PageSkeleton>
  );
}
