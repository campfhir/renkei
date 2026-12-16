import React from 'react';
import { redirect } from 'next/navigation';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import SpaceTemplateForms from './space-template-forms';

/**
 * invariant: every tenant starts with a few seeded rows
 * (code_space_templates), and an operator can rename, rewrite or delete any
 * of them. Picking one only fills the instructions textarea on the
 * new-code-space form, which stays fully editable, so this catalog is a set
 * of starting points, not a policy that is enforced.
 */
export default async function AdminSpaceTemplatesPage(): Promise<React.ReactNode> {
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    redirect(`/admin`);
  }

  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 text-xl font-bold">Space templates</h1>
      <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
        What the instructions field offers to start from when someone creates a code space. Add,
        rewrite or delete any of these freely — whatever is picked stays fully editable on the space
        itself afterward.
      </p>
      <SpaceTemplateForms />
    </div>
  );
}
