import { createHmac } from 'node:crypto';
import { queuedGitHubEvent, verifyGitHubSignature } from './github-webhook';

function sign(body: string, secret: string): string {
  return 'sha256=' + createHmac('sha256', secret).update(body, 'utf8').digest('hex');
}

describe('verifyGitHubSignature', () => {
  it('accepts a correctly signed delivery', () => {
    const body = '{"action":"completed"}';
    const secret = 'a-webhook-secret';
    expect(verifyGitHubSignature(body, sign(body, secret), secret)).toBe(true);
  });

  it('rejects a wrong signature', () => {
    const body = '{"action":"completed"}';
    expect(verifyGitHubSignature(body, sign(body, 'wrong-secret'), 'a-webhook-secret')).toBe(false);
  });

  it('rejects a body that was tampered with after signing', () => {
    const secret = 'a-webhook-secret';
    const signature = sign('{"action":"completed"}', secret);
    expect(verifyGitHubSignature('{"action":"cancelled"}', signature, secret)).toBe(false);
  });

  it('rejects a missing signature, a missing secret, or a malformed header', () => {
    const body = '{"a":1}';
    const secret = 'a-webhook-secret';
    expect(verifyGitHubSignature(body, null, secret)).toBe(false);
    expect(verifyGitHubSignature(body, sign(body, secret), '')).toBe(false);
    expect(verifyGitHubSignature(body, 'not-a-real-signature', secret)).toBe(false);
    expect(
      verifyGitHubSignature(body, sign(body, secret).replace('sha256=', 'sha1='), secret)
    ).toBe(false);
  });
});

describe('queuedGitHubEvent', () => {
  it('queues workflow runs, reviews and a pull request being closed', () => {
    expect(queuedGitHubEvent('workflow_run', { action: 'in_progress' })).toBe(true);
    expect(queuedGitHubEvent('pull_request_review', { action: 'submitted' })).toBe(true);
    expect(queuedGitHubEvent('pull_request', { action: 'closed' })).toBe(true);
  });

  it('drops the rest of a pull request’s life, and every other event', () => {
    expect(queuedGitHubEvent('pull_request', { action: 'synchronize' })).toBe(false);
    expect(queuedGitHubEvent('push', {})).toBe(false);
    expect(queuedGitHubEvent(null, {})).toBe(false);
  });
});
