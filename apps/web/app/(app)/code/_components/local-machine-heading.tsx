'use client';

/**
 * Over a local chat's code pane's tree, where a repository's chat has its
 * branch: which machine the files are on, its folder, whether its CLI is
 * on the line now, the repository the folder pushes to (the branch
 * against its upstream; on GitHub or Bitbucket, what the person's account
 * there sees of it: local-origin.model.ts), and the command that carries
 * the chat on in a terminal there (`renkei resume <code>`).
 */
import { useEffect, useReducer, useState } from 'react';
import { Badge } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import { getJson } from '@/lib/fetch-json';
import type { WatchedMachine } from '@/lib/code/local/files-watch';
import type { OriginView } from '@/lib/code/local/origin-view';
import {
  branchLine,
  initialLocalOrigin,
  localOriginReducer,
  originLabel,
  pullBadge,
  reachNote,
  runBadge,
} from './local-origin.model';

export default function LocalMachineHeading({
  machine,
  resumeCommand,
  originUrl,
  refreshKey,
}: {
  /** As the space's files watch last said; null before it says, or when none ever connected. */
  machine: WatchedMachine | null;
  resumeCommand: string;
  /** The pane's `origin` route (api/code/local/spaces/…/pane/…/origin). */
  originUrl: string;
  /** Bumped when the machine says the folder changed: read again. */
  refreshKey: number;
}) {
  const [copied, setCopied] = useState(false);
  const [origin, dispatch] = useReducer(localOriginReducer, initialLocalOrigin);
  const connected = machine?.connected ?? false;
  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    void getJson<OriginView>(originUrl).then((result) => {
      if (cancelled) return;
      if (result.data) dispatch({ type: 'answered', view: result.data });
      else dispatch({ type: 'failed', error: result.error ?? 'The repository could not be read.' });
    });
    return () => {
      cancelled = true;
    };
  }, [originUrl, refreshKey, connected]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(resumeCommand);
      setCopied(true);
    } catch {
      // No clipboard here: the command is on screen to select.
    }
  };
  return (
    <div className="mb-3 px-1" data-testid="pane-machine">
      <h3
        className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500"
        title={machine ? `${machine.label}: ${machine.root}` : undefined}
      >
        <Icon path={ICONS.computer} className="h-3 w-3 shrink-0" />
        <span className="truncate normal-case tracking-normal">
          {machine ? machine.label : 'Your machine'}
        </span>
        {machine ? (
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${machine.connected ? 'bg-green-500' : 'bg-gray-400'}`}
            title={machine.connected ? 'Connected' : 'Not connected'}
            aria-label={machine.connected ? 'Connected' : 'Not connected'}
          />
        ) : null}
      </h3>
      {machine ? (
        <p className="mt-0.5 truncate font-mono text-[11px] text-gray-500" title={machine.root}>
          {machine.root}
        </p>
      ) : null}
      {machine && !machine.connected ? (
        <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
          Not connected: start the Renkei CLI there to see and change the files.
        </p>
      ) : null}
      {origin.view ? <OriginLines view={origin.view} /> : null}
      <div
        className="mt-2 rounded-md border border-gray-200 bg-gray-50 px-2 py-1.5 text-[11px] text-gray-600 dark:border-gray-800 dark:bg-gray-900/40 dark:text-gray-400"
        data-testid="chat-resume-command"
      >
        <p>Carry on in a terminal in this folder:</p>
        <p className="mt-1 flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate font-mono text-gray-900 select-all dark:text-gray-100">
            {resumeCommand}
          </code>
          <button
            type="button"
            onClick={() => void copy()}
            className="shrink-0 font-medium text-blue-700 hover:underline dark:text-blue-400"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </p>
      </div>
    </div>
  );
}

function OriginLines({ view }: { view: OriginView }) {
  const branch = branchLine(view);
  const label = originLabel(view);
  const reach = reachNote(view);
  const pull = pullBadge(view);
  const run = runBadge(view);
  if (!branch) return null;
  return (
    <div
      className="mt-2 space-y-1 text-[11px] text-gray-600 dark:text-gray-400"
      data-testid="pane-origin"
    >
      <p className="flex items-center gap-1.5" data-testid="pane-branch">
        <Icon path={ICONS.gitBranch} className="h-3 w-3 shrink-0 text-gray-500" />
        <span className="truncate font-mono" title={branch}>
          {branch}
        </span>
      </p>
      {label ? (
        <p className="truncate" title={view.origin ?? undefined}>
          {view.host ? (
            <a
              href={view.host.url}
              target="_blank"
              rel="noreferrer"
              className="text-blue-700 hover:underline dark:text-blue-400"
            >
              {label}
            </a>
          ) : (
            <span className="font-mono">{label}</span>
          )}
        </p>
      ) : null}
      {pull || run ? (
        <p className="flex min-w-0 flex-wrap items-center gap-1">
          {pull ? (
            <a href={pull.url} target="_blank" rel="noreferrer" className="min-w-0 max-w-full">
              <Badge tone={pull.tone} size="xs" className="block truncate">
                {pull.text}
              </Badge>
            </a>
          ) : null}
          {run ? (
            <a href={run.url} target="_blank" rel="noreferrer">
              <Badge tone={run.tone} size="xs">
                {run.text}
              </Badge>
            </a>
          ) : null}
        </p>
      ) : null}
      {reach ? <p className="text-amber-800 dark:text-amber-300">{reach}</p> : null}
    </div>
  );
}
