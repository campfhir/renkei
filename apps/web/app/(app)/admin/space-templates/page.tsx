import React from 'react';
import { redirect } from 'next/navigation';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import SpaceTemplateForms from './space-template-forms';

/**
 * The org's catalog of code-space templates (code_space_templates):
 * starting instructions offered on the new-code-space form. Every
 * tenant starts with a few seeded rows; an operator can rename, rewrite
 * or delete any of them. Picking one only fills the instructions
 * textarea there — it stays fully editable, so this catalog is a set of
 * starting points, not a policy that is enforced.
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
