import { redirect } from 'next/navigation';

/**
 * why: grants are now the Access page. Kept as a redirect so bookmarks and
 * muscle memory land somewhere useful.
 */
export default async function GrantsPage(): Promise<never> {
  redirect(`/admin/access`);
}
