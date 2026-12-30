import { redirect } from 'next/navigation';

/** Sources are a sheet of the Library, which this opens. */
export default function KnowledgeSourcesPage(): never {
  redirect('/library?sources=open');
}
