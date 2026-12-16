import { FramedSectionsSkeleton } from '../../_components/frame-skeleton';

export default function PromptLibraryLoading() {
  return <FramedSectionsSkeleton label="Loading library…" sections={3} actions={2} />;
}
