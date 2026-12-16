import { FramedSectionsSkeleton } from '../../chat/_components/frame-skeleton';

export default function SpaceLoading() {
  return <FramedSectionsSkeleton label="Loading space…" sections={4} actions={3} />;
}
