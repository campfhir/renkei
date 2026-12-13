import { FramedSectionsSkeleton } from '../../chat/_components/frame-skeleton';

/** One space: its sections, from About down to the chats inside it. */
export default function SpaceLoading() {
  return <FramedSectionsSkeleton label="Loading space…" sections={4} actions={3} />;
}
