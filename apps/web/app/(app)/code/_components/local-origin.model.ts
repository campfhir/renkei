/**
 * What a local chat's pane says of the repository its folder pushes to
 * (lib/code/local/origin-view.ts): the branch against its upstream, and,
 * when origin is on GitHub or Bitbucket, whether the person's account
 * there reaches it, the pull request open from the branch and its latest
 * CI run. Read whenever the machine says the folder changed.
 */

import type { BadgeTone } from '@renkei/ui';
import type { OriginView } from '@/lib/code/local/origin-view';

export interface LocalOriginState {
  view: OriginView | null;
  /** The last read failed and nothing was read before it. */
  error: string | null;
}

export type LocalOriginAction =
  { type: 'answered'; view: OriginView } | { type: 'failed'; error: string };

export const initialLocalOrigin: LocalOriginState = { view: null, error: null };

export function localOriginReducer(
  state: LocalOriginState,
  action: LocalOriginAction
): LocalOriginState {
  switch (action.type) {
    case 'answered':
      return { view: action.view, error: null };
    case 'failed':
      // A machine that drops off leaves what was last read on screen;
      // the heading says it is not connected.
      return state.view ? state : { view: null, error: action.error };
  }
}

/** The branch against its upstream, as a line. */
export function branchLine(view: OriginView): string | null {
  if (!view.repo) return null;
  const branch = view.branch || 'a detached HEAD';
  if (!view.origin) return `${branch} · no remote`;
  if (!view.upstream) return `${branch} · not pushed yet`;
  const moved = [
    view.ahead > 0 ? `${view.ahead} to push` : '',
    view.behind > 0 ? `${view.behind} to pull` : '',
  ].filter(Boolean);
  return `${branch} · ${moved.length ? moved.join(', ') : `up to date with ${view.upstream}`}`;
}

/** Where origin is, as the person reads it: the host's repository, or the remote. */
export function originLabel(view: OriginView): string | null {
  if (!view.repo || !view.origin) return null;
  return view.host ? `${view.host.hostName} · ${view.host.fullName}` : view.origin;
}

/** Why the person's account there could not read it, or null when it could (or there is no such host). */
export function reachNote(view: OriginView): string | null {
  const host = view.host;
  if (!host || host.reachable) return null;
  return `Your ${host.hostName} account here cannot read ${host.fullName}: ${host.error ?? 'no reason given'}. Pushing still goes through your machine's git.`;
}

export interface PullBadge {
  text: string;
  url: string;
  tone: BadgeTone;
}

export function pullBadge(view: OriginView): PullBadge | null {
  const pull = view.host?.pullRequest;
  if (!pull) return null;
  return {
    text: `#${pull.number} ${pull.title}${pull.draft ? ' (draft)' : ''}`,
    url: pull.url,
    tone: pull.draft ? 'neutral' : 'green',
  };
}

const RUN: Record<string, { text: string; tone: BadgeTone }> = {
  success: { text: 'CI passed', tone: 'green' },
  failure: { text: 'CI failed', tone: 'red' },
  running: { text: 'CI running', tone: 'blue' },
  pending: { text: 'CI waiting', tone: 'amber' },
};

export function runBadge(view: OriginView): PullBadge | null {
  const run = view.host?.run;
  if (!run) return null;
  const said = RUN[run.state] ?? { text: 'CI', tone: 'neutral' as const };
  return { ...said, url: run.url };
}
