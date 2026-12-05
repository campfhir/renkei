import { createHmac } from 'node:crypto';
import {
  BITBUCKET_WEBHOOK_SECRET_HEADER,
  presentedBitbucketSecret,
  verifyBitbucketSecret,
  verifyBitbucketSignature,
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
    // "Testing the webhook payload validation", Manage webhooks.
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

describe('verifyBitbucketSecret', () => {
  it('accepts a matching secret', () => {
    expect(verifyBitbucketSecret('correct-secret', 'correct-secret')).toBe(true);
  });

  it('rejects a wrong secret', () => {
    expect(verifyBitbucketSecret('wrong-secret', 'correct-secret')).toBe(false);
  });

  it('rejects a missing query parameter or a missing configured secret', () => {
    expect(verifyBitbucketSecret(null, 'correct-secret')).toBe(false);
    expect(verifyBitbucketSecret('correct-secret', '')).toBe(false);
  });
});

describe('presentedBitbucketSecret', () => {
  it('prefers the X-Renkei-Webhook-Secret header', () => {
    const headers = new Headers({ [BITBUCKET_WEBHOOK_SECRET_HEADER]: 'from-header' });
    expect(presentedBitbucketSecret(headers, new URLSearchParams('secret=from-query'))).toBe(
      'from-header'
    );
  });

  it('falls back to the legacy ?secret= query parameter', () => {
    expect(presentedBitbucketSecret(new Headers(), new URLSearchParams('secret=from-query'))).toBe(
      'from-query'
    );
  });

  it('is null when neither carries a secret', () => {
    expect(presentedBitbucketSecret(new Headers(), new URLSearchParams(''))).toBeNull();
    expect(
      presentedBitbucketSecret(
        new Headers({ [BITBUCKET_WEBHOOK_SECRET_HEADER]: '' }),
        new URLSearchParams('')
      )
    ).toBeNull();
  });
});
