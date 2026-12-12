import { FramedIndexSkeleton } from '../chat/_components/frame-skeleton';

/** Spaces: mine, then the ones shared with me. */
export default function SpacesLoading() {
  return <FramedIndexSkeleton label="Loading spaces…" />;
}
