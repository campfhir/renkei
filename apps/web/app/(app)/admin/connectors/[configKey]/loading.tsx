import { PageSkeleton, SkeletonForm } from '@/components/skeleton';
import { cardClass } from '@renkei/ui';

/** One connector's settings form. */
export default function AdminConnectorsConfigkeyLoading() {
  return (
    <PageSkeleton label="Loading connector…" back>
      <div aria-hidden="true" className={cardClass()}>
        <SkeletonForm fields={4} />
      </div>
    </PageSkeleton>
  );
}
