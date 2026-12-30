import { redirect } from 'next/navigation';

/** Knowledge is the Library now: its search is the Library's. */
export default function KnowledgePage(): never {
  redirect('/library');
}
