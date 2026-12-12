import { LoadingRegion, Skeleton, SkeletonRows } from '@/components/skeleton';

/**
 * One bot: its face, name and status line with the buttons at the end,
 * the row of tabs, then the tab in front (Tasks).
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
        {['w-12', 'w-14', 'w-20', 'w-28', 'w-24'].map((width) => (
          <Skeleton key={width} className={`h-4 ${width}`} />
        ))}
      </div>
      <div
        aria-hidden="true"
        className="rounded-lg border border-gray-200 p-4 dark:border-gray-800"
      >
        <SkeletonRows count={5} />
      </div>
    </LoadingRegion>
  );
}
