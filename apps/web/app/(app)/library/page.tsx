import { redirect } from 'next/navigation';
import { LIBRARY_PAGES } from '../nav.model';

/**
 * The Library's own address, where the menu's row leads: for now the
 * first of its three pages, which carry the strip that moves between them
 * (components/library-tabs.tsx). Each page guards itself, so a visitor
 * who is not signed in is sent to sign in from there.
 */
export default function LibraryPage(): never {
  redirect(LIBRARY_PAGES[0].href);
}
