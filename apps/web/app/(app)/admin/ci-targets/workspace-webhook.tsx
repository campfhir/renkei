'use client';

import { useCallback, useEffect, useReducer } from 'react';
import { Badge, Button } from '@renkei/ui';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import {
  busyLabel,
  initialWorkspaceWebhook,
  pressOffered,
  problem,
  statusBadge,
  workspaceWebhookReducer,
  type WorkspaceWebhook as Webhook,
} from './workspace-webhook.model';

/**
 * The pull request webhook of one Bitbucket workspace, under that
 * workspace's service account: where it stands, and the press that
 * registers it. What it says and
 * offers is workspace-webhook.model.ts.
 */
export function WorkspaceWebhook({ workspace }: { workspace: string }) {
  const [state, dispatch] = useReducer(workspaceWebhookReducer, initialWorkspaceWebhook);
  const url = `/api/admin/ci-accounts/bitbucket/webhook?workspace=${encodeURIComponent(workspace)}`;

  const read = useCallback(async () => {
    const { data, error } = await getJson<{ webhook: Webhook | null }>(url);
    if (data) dispatch({ type: 'loaded', webhook: data.webhook });
    else dispatch({ type: 'load-failed', error: error ?? 'The webhook could not be read.' });
  }, [url]);

  useEffect(() => {
    void read();
  }, [read]);

  async function press(action: 'register' | 'check') {
    if (action === 'check') {
      dispatch({ type: 'checking' });
      await read();
      return;
    }
    dispatch({ type: 'registering' });
    const result = await sendJsonFull<{ webhook: Webhook }>(url, 'POST');
    if (result.data && !result.error)
      dispatch({ type: 'registered', webhook: result.data.webhook });
    else dispatch({ type: 'register-failed', error: result.error ?? 'Not registered.' });
  }

  const badge = statusBadge(state);
  const offered = pressOffered(state);
  const trouble = problem(state);
  return (
    <div
      className="space-y-2 border-t border-gray-200 pt-2 dark:border-gray-800"
      data-testid="workspace-webhook"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="min-w-0 flex-1 text-sm font-medium">Pull request webhook</h4>
        {state.loading ? <span className="text-xs text-gray-500">Checking…</span> : null}
        {badge ? <Badge tone={badge.tone}>{badge.label}</Badge> : null}
      </div>
      <p className="text-xs text-gray-500">
        Chats watching a pull request hear about its pipeline and reviews through one webhook on the
        workspace, covering every repository in it; registering it here is the only way to set it
        up. Bitbucket signs this workspace’s updates with a secret of its own, made when it is
        registered. The account registers it, so it needs the Webhooks permission with read access
        to repositories and pull requests, and an owner’s standing on the workspace.
      </p>
      {trouble ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {trouble}
        </p>
      ) : null}
      {offered ? (
        <Button
          variant="secondary"
          disabled={state.busy !== null}
          onClick={() => void press(offered.action)}
        >
          {busyLabel(state) ?? offered.label}
        </Button>
      ) : null}
    </div>
  );
}
