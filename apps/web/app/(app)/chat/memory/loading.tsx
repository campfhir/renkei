import { FramedIndexSkeleton } from '../_components/frame-skeleton';

export default function MemoryLoading() {
  return <FramedIndexSkeleton label="Loading memory…" groups={[6]} />;
}
