import { PageSkeleton, SkeletonForm } from '@/components/skeleton';

export default function MirthInstanceLoading() {
  return (
    <PageSkeleton label="Loading Mirth instance…">
      <SkeletonForm fields={5} />
    </PageSkeleton>
  );
}
