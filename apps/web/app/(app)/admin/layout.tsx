import type { ReactNode } from 'react';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import AdminFrame from './admin-nav';

/**
 * why: anyone but an operator gets the page alone, without the sidebar: the
 * page tells them they lack the role or sends them to sign in.
 *
 * security: this is not the access check. A layout does not run again on a
 * client-side navigation, so every page keeps its own guard.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    return <div className="mx-auto max-w-4xl">{children}</div>;
  }
  return <AdminFrame>{children}</AdminFrame>;
}
