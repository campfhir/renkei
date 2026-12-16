/**
 * What a local chat's pane shows of the repository its folder pushes to:
 * where the branch stands on the machine (git_state), and, when origin is
 * on GitHub or Bitbucket, what the person's own connected account sees of
 * it there — the pull request open from this branch, and its latest CI
 * run. Nothing of it is stored: it is read when the pane asks.
 */

import type { HostPipelineRun, HostPullRequest } from '@/lib/code/repo-host';
import type { OriginHost } from './origin-host';

export interface OriginView {
  /** The folder is a git repository. */
  repo: boolean;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** origin's URL, without any secret in it; null with no origin. */
  origin: string | null;
  /** The host origin is on, when the server knows it. */
  host:
    | (OriginHost & {
        /** The person's account read the repository. */
        reachable: boolean;
        /** Why it could not, in the host's words. */
        error: string | null;
        /** The open pull request from this branch, if there is one. */
        pullRequest: HostPullRequest | null;
        openPullRequests: number;
        /** The newest CI run on this branch. */
        run: HostPipelineRun | null;
      })
    | null;
}
