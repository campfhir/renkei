import { PageSkeleton, SkeletonForm } from '@/components/skeleton';

export default function AdManagerInstanceLoading() {
  return (
    <PageSkeleton label="Loading ADManager Plus instance…">
      <SkeletonForm fields={5} />
    </PageSkeleton>
  );
}
