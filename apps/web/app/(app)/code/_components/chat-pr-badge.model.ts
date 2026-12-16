/**
 * why: anything in the pr-summary answer that is not a pull request with a
 * number and a known state shows no badge rather than a wrong one.
 */

import { isRecord } from '@renkei/guards';

export interface ChatPullRequest {
  number: number;
  state: 'open' | 'merged';
}

export function chatPullRequestOf(answer: unknown): ChatPullRequest | null {
  if (!isRecord(answer) || !isRecord(answer.pullRequest)) return null;
  const { number, state } = answer.pullRequest;
  if (typeof number !== 'number' || !Number.isInteger(number) || number <= 0) return null;
  if (state !== 'open' && state !== 'merged') return null;
  return { number, state };
}

export function badgeOf(pullRequest: ChatPullRequest): {
  text: string;
  tone: 'purple' | 'green';
  title: string;
} {
  return {
    text: `#${pullRequest.number}`,
    tone: pullRequest.state === 'merged' ? 'purple' : 'green',
    title: `Pull request #${pullRequest.number} — ${pullRequest.state}`,
  };
}
