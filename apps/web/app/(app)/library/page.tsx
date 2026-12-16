import { redirect } from 'next/navigation';
import { LIBRARY_PAGES } from '../nav.model';

/**
 * why: the Library's own address, where the menu's row leads, is for now the
 * first of its three pages (components/library-tabs.tsx moves between them). No
 * guard here: each page guards itself, so a visitor who is not signed in is
 * sent to sign in from there.
 */
export default function LibraryPage(): never {
  redirect(LIBRARY_PAGES[0].href);
}
