import { PageSkeleton, SkeletonForm } from '@/components/skeleton';
import { cardClass } from '@renkei/ui';

/** Preferences: one card per group of settings. */
export default function PreferencesLoading() {
  return (
    <PageSkeleton label="Loading preferences…" width="5xl">
      <div aria-hidden="true" className="space-y-6">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className={`${cardClass('none')} p-5`}>
            <SkeletonForm fields={2} />
          </div>
        ))}
      </div>
    </PageSkeleton>
  );
}
