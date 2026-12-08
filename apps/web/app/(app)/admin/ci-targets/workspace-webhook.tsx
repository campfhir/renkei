'use client';

import { useCallback, useEffect, useReducer } from 'react';
import { Badge, Button } from '@renkei/ui';
import Modal from '@/components/modal';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import {
  busyLabel,
  eventRows,
  initialWorkspaceWebhook,
  onBitbucket,
  pressOffered,
  problem,
  sentCount,
  statusBadge,
  workspaceWebhookReducer,
  type WorkspaceWebhook as Webhook,
} from './workspace-webhook.model';

/**
 * The pull request webhook of one Bitbucket workspace, under that
 * workspace's service account: a line saying where it stands, and a
 * dialog showing the registration — where it delivers, what it asks
 * Bitbucket for, what Bitbucket has — with the press that registers it.
 * What it says and offers is workspace-webhook.model.ts.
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
  const webhook = state.webhook;
  return (
    <div
      className="flex flex-wrap items-center gap-2 border-t border-gray-200 pt-2 dark:border-gray-800"
      data-testid="workspace-webhook"
    >
      <h4 className="min-w-0 flex-1 text-sm font-medium">Pull request webhook</h4>
      {state.loading ? <span className="text-xs text-gray-500">Checking…</span> : null}
      {badge ? <Badge tone={badge.tone}>{badge.label}</Badge> : null}
      <Button variant="secondary" size="sm" onClick={() => dispatch({ type: 'opened' })}>
        {offered?.action === 'register' ? offered.label : 'View registration'}
      </Button>

      {state.open ? (
        <Modal
          title="Pull request webhook"
          subtitle={webhook ? `Bitbucket workspace ${webhook.workspace}` : undefined}
          size="lg"
          onClose={() => dispatch({ type: 'closed' })}
        >
          <div className="space-y-4">
            <p className="text-sm text-gray-600 dark:text-gray-400">
              Chats watching a pull request hear about its pipeline and reviews through one webhook
              on the workspace, covering every repository in it; registering it here is the only way
              to set it up. Bitbucket signs this workspace’s updates with a secret of its own, made
              when it is registered. The service account registers it, so it needs the Webhooks
              permission with read access to repositories and pull requests, and an owner’s standing
              on the workspace.
            </p>

            {webhook ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-gray-500">Status</dt>
                <dd>{badge ? <Badge tone={badge.tone}>{badge.label}</Badge> : null}</dd>
                <dt className="text-gray-500">Delivers to</dt>
                <dd className="min-w-0 break-all font-mono text-xs">{webhook.url}</dd>
                <dt className="text-gray-500">On Bitbucket</dt>
                <dd>
                  {onBitbucket(webhook)}
                  {sentCount(webhook) ? ` · ${sentCount(webhook)}` : ''}
                </dd>
                <dt className="text-gray-500">Signed</dt>
                <dd>
                  With the Bitbucket connector’s webhook secret; one is made at the first
                  registration. An unsigned delivery is refused.
                </dd>
              </dl>
            ) : state.loading ? (
              <p className="text-sm text-gray-500">Checking…</p>
            ) : null}

            {webhook ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm" data-testid="webhook-events">
                  <caption className="pb-1 text-left text-xs text-gray-500">
                    The events the registration asks Bitbucket for
                  </caption>
                  <thead className="text-xs text-gray-500">
                    <tr>
                      <th className="py-1 pr-3 font-medium">Event</th>
                      <th className="py-1 pr-3 font-medium">Here</th>
                      <th className="py-1 font-medium">On Bitbucket</th>
                    </tr>
                  </thead>
                  <tbody>
                    {eventRows(webhook).map((row) => (
                      <tr key={row.key} className="border-t border-gray-200 dark:border-gray-800">
                        <td className="py-1.5 pr-3">
                          <span className="font-mono text-xs">{row.key}</span>
                          {row.description ? (
                            <span className="block text-xs text-gray-500">{row.description}</span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap py-1.5 pr-3">{row.use}</td>
                        <td className="whitespace-nowrap py-1.5">
                          {row.sent === null ? '—' : row.sent ? 'Sent' : 'Not sent'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {trouble ? (
              <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                {trouble}
              </p>
            ) : null}

            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" onClick={() => dispatch({ type: 'closed' })}>
                Close
              </Button>
              {offered ? (
                <Button
                  variant={offered.action === 'register' ? 'primary' : 'secondary'}
                  disabled={state.busy !== null}
                  onClick={() => void press(offered.action)}
                >
                  {busyLabel(state) ?? offered.label}
                </Button>
              ) : null}
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
