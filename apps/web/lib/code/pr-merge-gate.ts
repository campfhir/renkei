/**
 * invariant: a chat may merge only a pull request that is open, not a draft,
 * without conflicts, with no reviewer asking for changes, and with every check
 * on the head commit finished green. A pull request with no checks at all is
 * not "green" (nothing says it is), so the chat leaves that merge to the
 * person. The host's own branch rules apply on top.
 *
 * why: this is the deterministic half of "merge it when it passes": the model
 * decides when to try, and these rules decide whether it may. Pure;
 * pr-merge-gate.test.ts.
 */

export type CheckState = 'success' | 'failure' | 'running' | 'pending' | 'neutral';

export interface PrCheck {
  name: string;
  state: CheckState;
}

export interface PrReview {
  reviewer: string;
  /** invariant: lower-cased: approved, changes_requested, commented, dismissed. */
  state: string;
}

export interface PrSnapshot {
  number: number;
  title: string;
  url: string;
  state: 'open' | 'merged' | 'closed';
  draft: boolean;
  sourceBranch: string;
  destinationBranch: string;
  headSha: string;
  /**
   * invariant: false when the host says it cannot merge cleanly; null when it
   * has not worked it out.
   */
  mergeable: boolean | null;
  checks: PrCheck[];
  /** invariant: each reviewer's latest standing. */
  reviews: PrReview[];
}

export type PipelineVerdict = 'green' | 'failing' | 'running' | 'none';

export function pipelineVerdict(checks: PrCheck[]): PipelineVerdict {
  if (checks.length === 0) return 'none';
  if (checks.some((check) => check.state === 'failure')) return 'failing';
  if (checks.some((check) => check.state === 'running' || check.state === 'pending')) {
    return 'running';
  }
  return checks.some((check) => check.state === 'success') ? 'green' : 'none';
}

function names(checks: PrCheck[], states: CheckState[]): string {
  return checks
    .filter((check) => states.includes(check.state))
    .map((check) => `“${check.name}”`)
    .join(', ');
}

/** invariant: in words for the model to pass on; null when the chat may merge. */
export function mergeRefusal(pr: PrSnapshot): string | null {
  if (pr.state === 'merged') return `Pull request #${pr.number} is already merged.`;
  if (pr.state === 'closed') return `Pull request #${pr.number} is closed.`;
  if (pr.draft) return `Pull request #${pr.number} is a draft; it is not merged from a chat.`;
  if (pr.mergeable === false) {
    return `Pull request #${pr.number} has conflicts with ${pr.destinationBranch}; resolve them first.`;
  }
  const blocking = pr.reviews.filter((review) => review.state === 'changes_requested');
  if (blocking.length > 0) {
    return `Changes were requested by ${blocking.map((review) => review.reviewer).join(', ')}; address them and have the review updated first.`;
  }
  switch (pipelineVerdict(pr.checks)) {
    case 'failing':
      return `Checks failed on the head commit: ${names(pr.checks, ['failure'])}. It is not merged until they pass.`;
    case 'running':
      return `Checks are still running on the head commit: ${names(pr.checks, ['running', 'pending'])}. Try again once they finish.`;
    case 'none':
      return 'No checks have reported on the head commit, so nothing says it passes; a chat does not merge it. Ask the person to merge it themselves.';
    case 'green':
      return null;
  }
}
