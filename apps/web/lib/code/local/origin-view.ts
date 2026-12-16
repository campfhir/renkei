/**
 * invariant: nothing of it is stored; it is read when the pane asks. What the
 * host says is what the person's own connected account sees there, and only
 * when origin is on GitHub or Bitbucket.
 */

import type { HostPipelineRun, HostPullRequest } from '@/lib/code/repo-host';
import type { OriginHost } from './origin-host';

export interface OriginView {
  repo: boolean;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** security: origin's URL without any secret in it; null with no origin. */
  origin: string | null;
  /** invariant: null when origin is not on a host the server knows. */
  host:
    | (OriginHost & {
        reachable: boolean;
        /** invariant: in the host's words. */
        error: string | null;
        /** invariant: the open pull request from this branch; null when there is none. */
        pullRequest: HostPullRequest | null;
        openPullRequests: number;
        /** invariant: the newest CI run on this branch. */
        run: HostPipelineRun | null;
      })
    | null;
}
