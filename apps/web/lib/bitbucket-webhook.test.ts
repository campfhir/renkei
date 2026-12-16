import { createHmac } from 'node:crypto';
import {
  BITBUCKET_ACTED_EVENTS,
  BITBUCKET_WEBHOOK_EVENTS,
  verifyBitbucketSignature,
  workspaceOfDelivery,
} from './bitbucket-webhook';

describe('verifyBitbucketSignature', () => {
  const body = '{"repository":{"full_name":"acme/site"}}';
  const signed = (secret: string) =>
    'sha256=' + createHmac('sha256', secret).update(body, 'utf8').digest('hex');

  it('accepts the HMAC of the raw body under the secret', () => {
    expect(verifyBitbucketSignature(body, signed('correct-secret'), 'correct-secret')).toBe(true);
  });

  it('rejects a signature made with another secret, or over another body', () => {
    expect(verifyBitbucketSignature(body, signed('wrong-secret'), 'correct-secret')).toBe(false);
    expect(verifyBitbucketSignature(body + ' ', signed('correct-secret'), 'correct-secret')).toBe(
      false
    );
  });

  it('agrees with the example in Bitbucket’s own documentation', () => {
    // vendor: "Testing the webhook payload validation", Manage webhooks.
    expect(
      verifyBitbucketSignature(
        'Hello World!',
        'sha256=a4771c39fbe90f317c7824e83ddef3caae9cb3d976c214ace1f2937e133263c9',
        "It's a Secret to Everybody"
      )
    ).toBe(true);
  });

  it('rejects a missing signature or a missing configured secret', () => {
    expect(verifyBitbucketSignature(body, null, 'correct-secret')).toBe(false);
    expect(verifyBitbucketSignature(body, signed(''), '')).toBe(false);
  });
});

describe('the events', () => {
  it('everything acted on is asked for, beside the rest of a pull request’s life', () => {
    for (const key of BITBUCKET_ACTED_EVENTS) expect(BITBUCKET_WEBHOOK_EVENTS).toContain(key);
    expect(BITBUCKET_WEBHOOK_EVENTS).toContain('pullrequest:updated');
    expect(BITBUCKET_ACTED_EVENTS).not.toContain('pullrequest:updated');
  });

  it('a merge, a decline and a comment are acted on: the watching chat is told', () => {
    expect(BITBUCKET_ACTED_EVENTS).toContain('pullrequest:fulfilled');
    expect(BITBUCKET_ACTED_EVENTS).toContain('pullrequest:rejected');
    expect(BITBUCKET_ACTED_EVENTS).toContain('pullrequest:comment_created');
  });

  it('asks for nothing twice', () => {
    expect(new Set(BITBUCKET_WEBHOOK_EVENTS).size).toBe(BITBUCKET_WEBHOOK_EVENTS.length);
  });
});

describe('the workspace a delivery names', () => {
  it('is the repository’s workspace, or the owner in its full name', () => {
    expect(
      workspaceOfDelivery(
        JSON.stringify({ repository: { full_name: 'acme/site', workspace: { slug: 'acme' } } })
      )
    ).toBe('acme');
    expect(workspaceOfDelivery(JSON.stringify({ repository: { full_name: 'labs/api' } }))).toBe(
      'labs'
    );
  });

  it('is nothing for a body that names no repository, or is not JSON', () => {
    expect(workspaceOfDelivery(JSON.stringify({ actor: {} }))).toBeNull();
    expect(workspaceOfDelivery(JSON.stringify({ repository: { full_name: 'site' } }))).toBeNull();
    expect(workspaceOfDelivery('not json')).toBeNull();
  });
});
