import React from 'react';
import { redirect } from 'next/navigation';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import ModelForms from './model-forms';

/**
 * why: bring-your-own is the platform posture (Decision #8): this page holds
 * credentials to someone else's model, never a model.
 *
 * security: keys are write-only. The API reports presence, and a blank field
 * keeps the stored one.
 *
 * invariant: exactly one model is the org default, which agents fall back to
 * when they don't pin one.
 */
export default async function AdminLlmModelsPage(): Promise<React.ReactNode> {
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    redirect(`/admin`);
  }

  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 text-xl font-bold">Bot models</h1>
      <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
        The models user-drafted bots run on, with your organization&apos;s own API keys. Bots use
        the default model unless their owner picks another from this list. Without at least one
        enabled model, bots cannot run and no saved-bot summaries are generated.
      </p>
      <ModelForms />
    </div>
  );
}
