/**
 * @jest-environment node
 *
 * The app as a client of the message service: the assertion it signs,
 * the token it keeps, and what a send carries, against a service played
 * by the test.
 */

import { exportPKCS8, generateKeyPair, jwtVerify, type CryptoKey } from 'jose';
import { messageService, messageServiceConfig, type EmailToSend } from './client';
import { emailCodesBy, invitesBy } from './mail';

const URL_ = 'https://mail.example.test';
const EMAIL: EmailToSend = {
  to: 'ann@partner.test',
  subject: 'Hello {{{name}}}',
  template: '<p>{{name}}</p>',
  data: { name: 'Ann' },
};

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

let privateKey: string;
let publicKey: CryptoKey;
beforeAll(async () => {
  const pair = await generateKeyPair('RS256', { extractable: true });
  privateKey = await exportPKCS8(pair.privateKey);
  publicKey = pair.publicKey;
});

/** A service that answers each request with the next of `answers`, and keeps what it was sent. */
function service(answers: [number, unknown][]) {
  const calls: Call[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(String(init?.body)),
    });
    const [status, body] = answers.shift() ?? [500, {}];
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, fetcher };
}

const TOKEN: [number, unknown] = [
  200,
  { access_token: 'tok-1', token_type: 'Bearer', expires_in: 3600 },
];
const ACCEPTED: [number, unknown] = [202, { success: true, messageId: 'm1', status: 'pending' }];
const config = (over: Record<string, string> = {}) => {
  const made = messageServiceConfig({
    MESSAGE_SERVICE_URL: `${URL_}/`,
    MESSAGE_SERVICE_CLIENT_ID: 'client_abc',
    MESSAGE_SERVICE_PRIVATE_KEY: privateKey,
    ...over,
  });
  if (!made) throw new Error('not configured');
  return made;
};

describe('the deployment’s configuration', () => {
  it('is nothing until the address, the client and its key are all set', () => {
    expect(messageServiceConfig({})).toBeNull();
    expect(
      messageServiceConfig({ MESSAGE_SERVICE_URL: URL_, MESSAGE_SERVICE_CLIENT_ID: 'client_abc' })
    ).toBeNull();
    expect(config()).toMatchObject({ url: URL_, algorithm: 'RS256', keyId: null, from: null });
  });

  it('reads a key kept on one line', () => {
    const oneLine = privateKey.replace(/\n/g, '\\n');
    expect(config({ MESSAGE_SERVICE_PRIVATE_KEY: oneLine }).privateKey).toBe(privateKey.trim());
  });
});

describe('sending an email', () => {
  it('signs an assertion as the client, for the token address, good for five minutes', async () => {
    const { calls, fetcher } = service([TOKEN, ACCEPTED]);
    const now = Date.parse('2030-01-01T00:00:00Z');
    const sent = await messageService(
      config({ MESSAGE_SERVICE_KEY_ID: 'k1' }),
      fetcher,
      () => now
    ).sendEmail(EMAIL);

    expect(sent).toEqual({ ok: true, messageId: 'm1' });
    expect(calls[0].url).toBe(`${URL_}/api/auth/token`);
    expect(calls[0].body.grant_type).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const { payload, protectedHeader } = await jwtVerify(
      String(calls[0].body.assertion),
      publicKey,
      {
        audience: `${URL_}/api/auth/token`,
        currentDate: new Date(now),
      }
    );
    expect(protectedHeader).toMatchObject({ alg: 'RS256', kid: 'k1' });
    expect(payload).toMatchObject({
      iss: 'client_abc',
      sub: 'client_abc',
      iat: now / 1000,
      exp: now / 1000 + 300,
    });
  });

  it('sends with the token, the template and its values apart', async () => {
    const { calls, fetcher } = service([TOKEN, ACCEPTED]);
    await messageService(
      config({ MESSAGE_SERVICE_FROM: 'Renkei <no-reply@example.test>' }),
      fetcher
    ).sendEmail({
      ...EMAIL,
      sensitive: true,
    });
    expect(calls[1].url).toBe(`${URL_}/api/message`);
    expect(calls[1].headers.authorization).toBe('Bearer tok-1');
    expect(calls[1].body).toEqual({
      type: 'email',
      to: 'ann@partner.test',
      subject: 'Hello {{{name}}}',
      template: '<p>{{name}}</p>',
      data: { name: 'Ann' },
      isHtml: true,
      from: 'Renkei <no-reply@example.test>',
      sensitive: true,
    });
  });

  it('keeps the token until five minutes before it ends', async () => {
    const { calls, fetcher } = service([TOKEN, ACCEPTED, ACCEPTED, TOKEN, ACCEPTED]);
    let now = Date.parse('2030-01-01T00:00:00Z');
    const mail = messageService(config(), fetcher, () => now);
    await mail.sendEmail(EMAIL);
    now += 54 * 60_000;
    await mail.sendEmail(EMAIL);
    expect(calls.map(({ url }) => url.split('/api/')[1])).toEqual([
      'auth/token',
      'message',
      'message',
    ]);
    now += 2 * 60_000;
    expect(await mail.sendEmail(EMAIL)).toMatchObject({ ok: true });
    expect(calls).toHaveLength(5);
  });

  it('a refused token is replaced once, and the send tried once more', async () => {
    const refused: [number, unknown] = [401, { success: false, error: 'Unauthorized' }];
    const again: [number, unknown] = [200, { access_token: 'tok-2', expires_in: 3600 }];
    const { calls, fetcher } = service([TOKEN, refused, again, ACCEPTED]);
    expect(await messageService(config(), fetcher).sendEmail(EMAIL)).toMatchObject({ ok: true });
    expect(calls[3].headers.authorization).toBe('Bearer tok-2');

    const twice = service([TOKEN, refused, again, refused]);
    expect(await messageService(config(), twice.fetcher).sendEmail(EMAIL)).toEqual({
      ok: false,
      reason: 'the send was answered 401 (Unauthorized)',
    });
    expect(twice.calls).toHaveLength(4);
  });

  it('never throws: no token, a refusal and a service that is down all say why', async () => {
    const noToken = service([[401, { error: 'invalid_client' }]]);
    expect(await messageService(config(), noToken.fetcher).sendEmail(EMAIL)).toEqual({
      ok: false,
      reason: 'the token request was answered 401 (invalid_client)',
    });
    const invalid = service([TOKEN, [400, { success: false, error: 'Invalid message request' }]]);
    expect(await messageService(config(), invalid.fetcher).sendEmail(EMAIL)).toEqual({
      ok: false,
      reason: 'the send was answered 400 (Invalid message request)',
    });
    const down: typeof fetch = () => Promise.reject(new Error('connect ECONNREFUSED'));
    expect(await messageService(config(), down).sendEmail(EMAIL)).toEqual({
      ok: false,
      reason: 'connect ECONNREFUSED',
    });
  });
});

describe('the mail the app sends', () => {
  it('a verification code: the code in the values, never in the subject', async () => {
    const { calls, fetcher } = service([TOKEN, ACCEPTED]);
    const delivered = await emailCodesBy(messageService(config(), fetcher)).deliver({
      email: 'ann@partner.test',
      code: '123456',
      name: 'Ann <b>Lee</b>',
      expiresAt: new Date(Date.now() + 15 * 60_000),
    });
    expect(delivered).toBe(true);
    const { body } = calls[1];
    expect(body).toMatchObject({
      to: 'ann@partner.test',
      subject: 'Your Renkei verification code',
      data: { name: 'Ann <b>Lee</b>', code: '123456', minutes: '15' },
      sensitive: true,
    });
    // What a person typed is a value the service escapes, not part of the template.
    expect(String(body.template)).not.toContain('Ann');
    expect(String(body.template)).not.toContain('123456');
  });

  it('an invite: who asked, onto what, and the link', async () => {
    const { calls, fetcher } = service([TOKEN, ACCEPTED]);
    const result = await invitesBy(messageService(config(), fetcher)).deliver({
      email: 'ann@partner.test',
      link: 'https://renkei.example.test/invite/tok',
      projectName: 'Clinic & Lab move',
      roleLabel: 'Stakeholder',
      invitedBy: 'Dana Cole',
      expiresAt: new Date('2030-01-08T00:00:00Z'),
    });
    expect(result).toEqual({ delivered: true });
    expect(calls[1].body).toMatchObject({
      to: 'ann@partner.test',
      subject: '{{{invitedBy}}} invited you to {{{projectName}}}',
      data: {
        invitedBy: 'Dana Cole',
        projectName: 'Clinic & Lab move',
        roleLabel: 'stakeholder',
        link: 'https://renkei.example.test/invite/tok',
        expires: 'January 8',
      },
      sensitive: true,
    });
  });

  it('mail that is not accepted is not delivered, and the inviter keeps the link', async () => {
    const { fetcher } = service([[403, { error: 'forbidden' }]]);
    const mail = messageService(config(), fetcher);
    expect(
      await emailCodesBy(mail).deliver({
        email: 'a@b.test',
        code: '1',
        name: 'A',
        expiresAt: new Date(),
      })
    ).toBe(false);
    const other = service([[403, { error: 'forbidden' }]]);
    expect(
      await invitesBy(messageService(config(), other.fetcher)).deliver({
        email: 'a@b.test',
        link: 'l',
        projectName: 'P',
        roleLabel: 'Follower',
        invitedBy: 'D',
        expiresAt: new Date(),
      })
    ).toEqual({ delivered: false, reason: 'the token request was answered 403 (forbidden)' });
  });
});
