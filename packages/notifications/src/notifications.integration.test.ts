/**
 * why: a test database of this file's own, because the VAPID row is a
 * deployment-wide singleton and a shared database may hold one this run's key
 * cannot open. The push goes to a throwaway local HTTPS server rather than a
 * mocked `web-push`: a mock would only restate what it does, while this proves
 * a send carries valid VAPID auth and Web Push encryption headers to whatever
 * endpoint a subscription names.
 */

import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, Agent, type Server } from 'node:https';
import { useTestDataStore } from '@renkei/db/testing';
import { getVapidKeys, invalidateVapidKeyCache } from './vapid';
import { saveSubscription, listSubscriptions, deleteSubscription } from './subscriptions';
import { sendPush } from './send';

describe('@renkei/notifications (store round-trips and a live push)', () => {
  const encryptionKey = randomBytes(32);
  const SUBJECT = 'itest-subject@example.com';

  useTestDataStore({ per: 'file' });

  beforeAll(() => {
    invalidateVapidKeyCache();
  });

  afterAll(() => {
    invalidateVapidKeyCache();
  });

  it('mints a VAPID pair once and reuses it', async () => {
    const first = await getVapidKeys(encryptionKey);
    expect(first.publicKey).toEqual(expect.any(String));
    expect(first.privateKey).toEqual(expect.any(String));

    // invariant: a fresh process (no in-memory cache) reading the same row must
    // land on the identical pair, not mint a second one that no subscription
    // was ever created against.
    invalidateVapidKeyCache();
    const second = await getVapidKeys(encryptionKey);
    expect(second).toEqual(first);
  });

  it('round-trips a subscription through save, list and delete', async () => {
    const subscription = {
      endpoint: 'https://push.example.test/abc123',
      keys: { p256dh: 'p256dh-value', auth: 'auth-value' },
    };
    await saveSubscription(SUBJECT, subscription);

    const listed = await listSubscriptions(SUBJECT);
    expect(listed).toEqual([subscription]);

    // invariant: the same (subject, endpoint) upserts, not inserts.
    await saveSubscription(SUBJECT, {
      ...subscription,
      keys: { p256dh: 'p256dh-value', auth: 'rotated-auth' },
    });
    const relisted = await listSubscriptions(SUBJECT);
    expect(relisted).toHaveLength(1);
    expect(relisted[0].keys.auth).toBe('rotated-auth');

    await deleteSubscription(SUBJECT, subscription.endpoint);
    expect(await listSubscriptions(SUBJECT)).toEqual([]);
  });

  it('sends a properly signed, encrypted push to the subscription endpoint', async () => {
    const vapidKeys = await getVapidKeys(encryptionKey);

    // why: a real subscription's p256dh/auth come from the browser's own ECDH
    // key pair. web-push needs something valid there to encrypt against, so
    // this uses its own key generator rather than bytes invented by hand.
    const webpush = (await import('web-push')).default;
    const deviceKeys = webpush.generateVAPIDKeys();

    // vendor: web-push always speaks HTTPS (it hardcodes node:https), so the
    // stand-in push service needs a real, if self-signed, certificate. A plain
    // HTTP server would fail the TLS handshake before a request lands.
    const certDir = mkdtempSync(path.join(tmpdir(), 'renkei-push-test-'));
    const keyPath = path.join(certDir, 'key.pem');
    const certPath = path.join(certDir, 'cert.pem');
    execFileSync('openssl', [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      // vendor: modern TLS verifies against the SAN, not the CN. Node's own
      // hostname check would reject a cert carrying only the latter.
      '-addext',
      'subjectAltName=IP:127.0.0.1',
    ]);
    const key = readFileSync(keyPath);
    const cert = readFileSync(certPath);

    let received: {
      headers: Record<string, string | string[] | undefined>;
      bodyLength: number;
    } | null = null;
    const server: Server = createServer({ key, cert }, (req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        received = {
          headers: req.headers,
          bodyLength: Buffer.concat(chunks).length,
        };
        res.writeHead(201);
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no server address');
    const endpoint = `https://127.0.0.1:${address.port}/push-endpoint`;
    // why: trusts only the cert this test just minted. Real callers never pass
    // an agent, which leaves web-push validating against the system CA store,
    // like any other HTTPS client.
    const agent = new Agent({ ca: cert });

    try {
      await saveSubscription(SUBJECT, {
        endpoint,
        // why: Web Push subscription keys are P-256 points and secrets,
        // base64url. Reusing a VAPID key pair's public key gives a real point
        // on the right curve without a separate ECDH keygen dependency.
        keys: { p256dh: vapidKeys.publicKey, auth: deviceKeys.publicKey.slice(0, 22) },
      });

      await sendPush(
        SUBJECT,
        encryptionKey,
        {
          title: 'Created a Jira issue OPS-1',
          body: 'Triage yesterday into tickets',
          tag: 'run-1:jira_create_issue',
          refUrl: 'https://example.atlassian.net/browse/OPS-1',
        },
        { agent }
      );

      expect(received).not.toBeNull();
      const headers = received!.headers;
      expect(String(headers.authorization)).toMatch(/^vapid /);
      expect(headers['content-encoding']).toBe('aes128gcm');
      // vendor: the plaintext payload is never sent as it is. The ciphertext
      // carries its own 16-byte auth tag and header overhead on top of the
      // JSON.
      expect(received!.bodyLength).toBeGreaterThan(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(certDir, { recursive: true, force: true });
    }
  });
});
