import { FramedSectionsSkeleton } from '../../chat/_components/frame-skeleton';

/**
 * why: this is the heaviest page in the frame, and the one most often reached
 * by a click from the Code index.
 */
export default function CodeSpaceLoading() {
  return <FramedSectionsSkeleton label="Loading space…" sections={5} aside />;
}
