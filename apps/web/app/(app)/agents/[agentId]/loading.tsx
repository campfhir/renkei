import { LoadingRegion, Skeleton, SkeletonRows, SkeletonText } from '@/components/skeleton';

/**
 * One bot: its face, name and status line with the buttons at the end,
 * the row of tabs, then the two columns — the tab in front (Tasks) on the
 * left and the About card on the right, which on a phone comes first.
 */
export default function AgentLoading() {
  return (
    <LoadingRegion label="Loading bot…" className="mx-auto max-w-5xl">
      <div aria-hidden="true" className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
          <Skeleton className="h-7 w-7 shrink-0" />
          <Skeleton className="h-12 w-12 shrink-0 rounded-full" />
          <div className="min-w-0">
            <Skeleton className="h-7 w-48 max-w-full" />
            <Skeleton className="mt-2 h-3.5 w-32" />
          </div>
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-9 w-28 rounded-md" />
          <Skeleton className="h-9 w-16 rounded-md" />
          <Skeleton className="h-9 w-11 rounded-md" />
        </div>
      </div>
      <div
        aria-hidden="true"
        className="mb-5 flex gap-5 border-b border-gray-200 pb-3 dark:border-gray-800"
      >
        {['w-12', 'w-24', 'w-28', 'w-20'].map((width) => (
          <Skeleton key={width} className={`h-4 ${width}`} />
        ))}
      </div>
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6">
        <aside
          aria-hidden="true"
          className="mb-5 space-y-4 rounded-lg border border-gray-200 p-4 lg:col-start-2 lg:row-start-1 lg:mb-0 dark:border-gray-800"
        >
          <Skeleton className="h-5 w-16" />
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index}>
              <Skeleton className="mb-2 h-3.5 w-20" />
              <SkeletonText lines={index === 0 ? 2 : 1} />
            </div>
          ))}
        </aside>
        <div
          aria-hidden="true"
          className="rounded-lg border border-gray-200 p-4 lg:col-start-1 lg:row-start-1 dark:border-gray-800"
        >
          <SkeletonRows count={5} />
        </div>
      </div>
    </LoadingRegion>
  );
}
