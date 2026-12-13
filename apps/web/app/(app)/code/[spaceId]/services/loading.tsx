import { FramedSectionsSkeleton } from '../../../chat/_components/frame-skeleton';

/** A space's Services while the page's own data loads: what runs, what may. */
export default function CodeSpaceServicesLoading() {
  return <FramedSectionsSkeleton label="Loading services…" sections={2} />;
}
