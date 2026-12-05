'use client';

import { useEffect, useReducer } from 'react';
import { Badge, Button, Notice } from '@renkei/ui';
import { getJson, sendJson } from '@/lib/fetch-json';
import { LoadingRegion, SkeletonForm } from '@/components/skeleton';
import { Card, hintClass } from './shared';
import {
  canRegister,
  initialWorkspaceWebhooks,
  registerLabel,
  statusBadge,
  workspaceNote,
  workspaceWebhooksReducer,
  type WorkspaceHook,
} from './workspace-webhooks.model';

const URL = '/api/admin/connectors/atlassian-bitbucket/webhooks';

/**
 * The Bitbucket workspaces the administrator belongs to, each with the
 * webhook pull request watches hear through and a press to register it.
 * What it shows and offers is workspace-webhooks.model.ts.
 */
export function WorkspaceWebhooks() {
  const [state, dispatch] = useReducer(workspaceWebhooksReducer, initialWorkspaceWebhooks);

  useEffect(() => {
    let cancelled = false;
    void getJson<{ workspaces: WorkspaceHook[] }>(URL).then(({ data, error }) => {
      if (cancelled) return;
      if (data) dispatch({ type: 'loaded', workspaces: data.workspaces });
      else dispatch({ type: 'load-failed', error: error ?? 'Could not read the workspaces' });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function register(slug: string) {
    dispatch({ type: 'registering', slug });
    const error = await sendJson(URL, 'POST', { workspace: slug });
    if (error) dispatch({ type: 'register-failed', slug, error });
    else dispatch({ type: 'registered', slug });
  }

  return (
    <Card title="Workspace webhooks" status={null}>
      <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">
        A chat watching a pull request hears about its pipeline and reviews through a webhook.
        Registering one on a workspace covers every repository in it, including ones added later. It
        is registered as you, so connect Bitbucket yourself with &quot;Register workspace
        webhooks&quot; allowed, and you must administer the workspace. A webhook secret has to be
        saved above first.
      </p>
      {state.loading ? (
        <LoadingRegion label="Loading workspaces…">
          <SkeletonForm fields={2} />
        </LoadingRegion>
      ) : state.loadError ? (
        <Notice tone="warning">{state.loadError}</Notice>
      ) : state.workspaces.length === 0 ? (
        <p className={hintClass}>Your Bitbucket connection belongs to no workspace.</p>
      ) : (
        <ul className="divide-y divide-gray-200 dark:divide-gray-800">
          {state.workspaces.map((workspace) => {
            const badge = statusBadge(workspace.status);
            const label = registerLabel(workspace);
            const note = workspaceNote(state, workspace);
            const busy = state.registering === workspace.slug;
            return (
              <li key={workspace.slug} className="py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {workspace.name}{' '}
                    <span className="font-mono text-xs font-normal text-gray-500">
                      {workspace.slug}
                    </span>
                  </span>
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                  {label && (
                    <Button
                      variant="secondary"
                      disabled={!canRegister(state)}
                      onClick={() => void register(workspace.slug)}
                      aria-label={`${label} the webhook for ${workspace.name}`}
                    >
                      {busy ? 'Registering…' : label}
                    </Button>
                  )}
                </div>
                {note && <p className="mt-1 text-sm text-red-700 dark:text-red-300">{note}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
