'use client';

/**
 * "Thinks with" on a bot's What it knows tab: the model it works on. Its owner
 * picks another from the organization's models and the choice saves at
 * once, the way the On switch does (components/agent-enabled-toggle.tsx):
 * the bot as it stands with its model changed. The first choice is the
 * organization's default, which is what a bot with no model of its own
 * follows, whatever the default later becomes.
 */

import { useState } from 'react';
import { Select } from '@renkei/ui';
import { saveRefusal } from '@/lib/agents/save-refusal';
import { savePayloadOf } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';
import { sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';

export interface ModelChoice {
  id: string;
  label: string;
  isDefault: boolean;
}

/** What the first choice says: the organization's default, by name when there is one. */
function defaultLabel(models: readonly ModelChoice[]): string {
  const standard = models.find((model) => model.isDefault);
  return standard ? `The organization’s default (${standard.label})` : 'The organization’s default';
}

export default function ThinksWith({
  agent,
  models,
  canEdit,
}: {
  agent: StoredAgent;
  models: ModelChoice[];
  canEdit: boolean;
}): React.ReactNode {
  const { refresh, pending } = useRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = models.find((model) => model.id === agent.llmModelId);

  const choose = async (llmModelId: string | null) => {
    setBusy(true);
    setError(null);
    const result = await sendJsonFull(
      `/api/agents/${agent.id}`,
      'PUT',
      savePayloadOf(agent, { llmModelId })
    );
    setBusy(false);
    if (result.error) {
      setError(
        `${saveRefusal(result.data, 'Its model could not be changed.')} Nothing was changed.`
      );
      return;
    }
    refresh();
  };

  if (!canEdit || models.length === 0) {
    return (
      <p className="text-sm text-gray-800 dark:text-gray-200">
        {current?.label ?? defaultLabel(models)}
      </p>
    );
  }

  return (
    <>
      <Select
        aria-label="The model it thinks with"
        uiSize="sm"
        className="w-full"
        value={current ? current.id : ''}
        disabled={busy || pending}
        onChange={(event) => void choose(event.target.value || null)}
      >
        <option value="">{defaultLabel(models)}</option>
        {models.map((model) => (
          <option key={model.id} value={model.id}>
            {model.label}
          </option>
        ))}
      </Select>
      {error ? (
        <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </>
  );
}
