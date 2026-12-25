/**
 * The delegate against a test database: the key ops answer a resource's
 * key exactly as @renkei/user-keys would, person-only values round-trip,
 * and the proxy attaches a stored grant's token to a request bound for
 * the provider's own host — and to nowhere else. The people in it enroll
 * the way a browser would (user-keys' test support), so every key op runs
 * through a delegation sealed to the test's own instance; no master is
 * involved.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { instanceListMessage, parseEncryptionKey, verifyEd25519 } from '@renkei/crypto';
import {
  setGrant,
  ATLASSIAN_ADMIN_TOKEN,
  GITHUB,
  SALESFORCE,
  SALESFORCE_ADMIN,
} from '@renkei/provider-grants';
import { invalidateConnectorConfigCache, setConnectorConfig } from '@renkei/connector-config';
import { createInstance, deleteInstance, upsertConnection } from '@renkei/connector-mirth';
import {
  createShare,
  upsertConnection as upsertShareConnection,
} from '@renkei/connector-fileshares';
import { sealForSubject } from '@renkei/user-keys';
import { Readable } from 'node:stream';
import { setKeyVault } from '@renkei/user-keys';
import {
  enrollTestPerson,
  registerTestInstance,
  sealDelegations,
  type BrowserKeys,
  type TestInstance,
} from '@renkei/user-keys/test-support';
import { createDelegateServer } from './server';
import type { GitDialer } from './git';
import { loadOrCreateSigningKey } from './signing';
import { isRecord } from '@renkei/guards';

function errorType(json: Record<string, unknown>): string | null {
  return isRecord(json.error) && typeof json.error.type === 'string' ? json.error.type : null;
}

// What the tests seal with, unless the environment names a key.
process.env.TOKEN_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
useTestDataStore({ per: 'file' });

describe('worker-delegate', () => {
  const API_KEY = 'test-delegate-key';
  const AGENTS_KEY = 'test-agents-key';
  const WORKER_KEY = 'test-worker-key';
  const owner = `owner-${randomUUID()}@example.com`;
  const friend = `friend-${randomUUID()}@example.com`;
  const leaver = `leaver-${randomUUID()}@example.com`;
  const people = [owner, friend, leaver];
  let friendSessionId = '';
  let server: Server;
  let base = '';
  let instance: TestInstance;
  let ownerSessionId = '';
  let ownerKeys: BrowserKeys | null = null;
  const upstreamCalls: {
    url: string;
    authorization: string | null;
    method: string;
    body: string;
    headers: Record<string, string>;
    redirect: RequestInit['redirect'] | null;
  }[] = [];
  const gitCalls: { url: string; method: string; headers: Record<string, string>; body: string }[] =
    [];
  /** A test may script the next upstream answers; the default is a 200 with a small JSON body. */
  const scriptedAnswers: ((url: string, init: RequestInit | undefined) => Response | null)[] = [];

  beforeAll(async () => {
    const key = parseEncryptionKey(process.env.TOKEN_ENCRYPTION_KEY || '');
    if (!key.ok) throw new Error('bad key');
    instance = await registerTestInstance();
    const targets = [{ id: instance.id, publicKey: instance.pair.publicKey }];
    const enrolledOwner = await enrollTestPerson({
      subject: owner,
      instances: targets,
    });
    ownerSessionId = enrolledOwner.sessionId;
    ownerKeys = enrolledOwner.keys;
    friendSessionId = (await enrollTestPerson({ subject: friend, instances: targets })).sessionId;
    await enrollTestPerson({ subject: leaver, instances: targets });
    const fetchImpl: typeof fetch = async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      const body = init?.body;
      upstreamCalls.push({
        url,
        authorization: headers.get('authorization'),
        method: init?.method ?? 'GET',
        body: body
          ? Buffer.from(body instanceof Uint8Array ? body : String(body)).toString('utf8')
          : '',
        headers: Object.fromEntries(headers.entries()),
        redirect: init?.redirect ?? null,
      });
      const scripted = scriptedAnswers.shift();
      const answer = scripted ? scripted(url, init) : null;
      if (answer) return answer;
      return new Response(JSON.stringify({ hello: 'world' }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-upstream': 'yes',
          'set-cookie': 'nope=1',
        },
      });
    };
    const gitDialer: GitDialer = async (target, init) => {
      const chunks: Buffer[] = [];
      if (init.body) for await (const chunk of init.body) chunks.push(Buffer.from(chunk));
      gitCalls.push({
        url: target.toString(),
        method: init.method,
        headers: init.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      return {
        status: 200,
        headers: {
          'content-type': 'application/x-git-upload-pack-advertisement',
          'transfer-encoding': 'chunked',
          'x-git-upstream': 'yes',
        },
        body: Readable.from([Buffer.from('001e# service=git-upload-pack\n0000')]),
      };
    };
    server = createDelegateServer({
      encryptionKey: key.val,
      signer: loadOrCreateSigningKey(key.val, {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      }),
      // The plain string is the web app's key (the shared-key form from before);
      // the named ones are the workers'.
      apiKeys: [API_KEY, { name: 'agents', key: AGENTS_KEY }, { name: 'worker', key: WORKER_KEY }],
      fetchImpl,
      gitDialer,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    setKeyVault(null);
    // The people are this run's own (random subjects); what is cleared is
    // what would otherwise stay usable: the instance, the grants, the keys.
    // Git tickets expire on their own and are swept like any other.
    const store = getDataStore();
    await store.userKeys.deleteInstance(instance.id);
    for (const person of people) {
      for (const grant of await store.providerGrants.listForSubject(person)) {
        await store.providerGrants.delete(grant.provider, grant.accountId);
      }
      for (const agent of await store.agents.list(person)) {
        await store.agents.delete(person, agent.id);
      }
      await store.userKeys.shred(person);
    }
  });

  async function op(
    name: string,
    body: unknown,
    apiKey = API_KEY
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    const response = await fetch(`${base}/v1/${name}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json: unknown = await response.json().catch(() => ({}));
    return {
      status: response.status,
      json:
        typeof json === 'object' && json !== null ? Object.fromEntries(Object.entries(json)) : {},
    };
  }

  it('refuses without the bearer key and names an unknown op', async () => {
    expect((await op('resource-key/has', {}, 'wrong')).status).toBe(401);
    expect((await op('nope', {})).status).toBe(404);
  });

  it('lets each caller run only its own ops: the bots key is refused a shred the web key may do', async () => {
    const startedAt = Date.now();
    const refused = await op('keys/shred', { subject: leaver }, AGENTS_KEY);
    expect(refused.status).toBe(403);
    expect(errorType(refused.json)).toBe('forbidden');
    expect((await op('keys/shred', { subject: leaver }, WORKER_KEY)).status).toBe(403);
    expect((await op('keys/status', { subject: leaver })).json.enrolled).toBe(true);

    const shredded = await op('keys/shred', { subject: leaver });
    expect(shredded.status).toBe(200);
    expect(shredded.json.shredded).toBe(true);
    expect((await op('keys/status', { subject: leaver })).json.enrolled).toBe(false);

    // The shred left an access row naming the caller, not the key or the person. A
    // refusal is answered before its row is written, so the rows are waited for.
    const shreds = async () =>
      (await getDataStore().delegateAccessEvents.recent(500)).filter(
        (event) => event.op === 'keys/shred' && event.createdAt.getTime() >= startedAt - 1_000
      );
    let events = await shreds();
    for (let tries = 0; events.length < 3 && tries < 100; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      events = await shreds();
    }
    expect(events.map((event) => [event.caller, event.outcome, event.status])).toEqual(
      expect.arrayContaining([
        ['web', 'ok', 200],
        ['agents', 'refused', 403],
        ['worker', 'refused', 403],
      ])
    );
    expect(JSON.stringify(events)).not.toContain(leaver);
  });

  it('gives an admin the organization key at the web app’s word, and takes it back', async () => {
    // The database is shared with other suites, so another admin may hold the key already.
    const joined = await op('org-key/join', { subject: owner });
    expect(joined.status).toBe(200);
    expect(['created', 'joined', 'waiting']).toContain(joined.json.outcome);
    if (joined.json.outcome !== 'waiting') {
      expect((await op('org-key/join', { subject: owner })).json.outcome).toBe('held');
      const status = await op('org-key/status', {});
      expect(status.json.exists).toBe(true);
      expect(status.json.holders).toContain(owner);
      expect(status.json.available).toContain(owner);
      expect(JSON.stringify(status.json)).not.toMatch(/"key"/);
    }
    expect((await op('org-key/join', { subject: friend }, AGENTS_KEY)).status).toBe(403);
    expect((await op('org-key/join', { subject: `nobody-${randomUUID()}` })).status).toBe(423);
    const left = await op('org-key/leave', { subject: owner });
    expect(left.json.left).toBe(joined.json.outcome !== 'waiting');
    expect((await op('org-key/status', {})).json.holders).not.toContain(owner);
  });

  it("binds an op to the session it names: another session of the same person, or anyone else's, is refused", async () => {
    const chatId = randomUUID();
    const ref = { kind: 'chat', resourceId: chatId };
    expect((await op('resource-key/ensure', { ...ref, ownerSubject: owner })).status).toBe(200);
    const bound = await op('resource-key/open', {
      ...ref,
      subject: owner,
      sessionId: ownerSessionId,
    });
    expect(bound.status).toBe(200);
    const mismatched = await op('resource-key/open', {
      ...ref,
      subject: owner,
      sessionId: friendSessionId,
    });
    expect(mismatched.status).toBe(403);
    expect(errorType(mismatched.json)).toBe('SESSION_MISMATCH');
    const madeUp = await op('keys/status', { subject: owner, sessionId: randomUUID() });
    expect(madeUp.status).toBe(403);
    expect(errorType(madeUp.json)).toBe('SESSION_MISMATCH');
    // A delegation for a session that is not the person's binds nothing.
    const stolen = await op('keys/delegate', {
      subject: owner,
      sessionId: friendSessionId,
      session: [],
      automation: [],
    });
    expect(stolen.status).toBe(403);
    expect(errorType(stolen.json)).toBe('SESSION_MISMATCH');
    // The owner's other session, once it exists and is theirs, opens through its own delegation only.
    const secondSession = randomUUID();
    await getDataStore().sessions.create({
      id: secondSession,
      subject: owner,
      roles: [],
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const undelegated = await op('resource-key/open', {
      ...ref,
      subject: owner,
      sessionId: secondSession,
    });
    // Only the automation ring is reachable through that session: the owner's
    // own wrapping needs the person present, so the op says NEEDS_SESSION.
    expect(undelegated.status).toBe(423);
    expect(errorType(undelegated.json)).toBe('NEEDS_SESSION');
    await op('resource-key/delete', ref);
  });

  it('never opens a session ring for a worker, and makes the bots worker name its run', async () => {
    // The queue worker mints a chat note's key: wrapped under the owner's
    // automation key, since the session key is not the worker's to hold.
    const chatId = randomUUID();
    const ref = { kind: 'chat', resourceId: chatId };
    const minted = await op('resource-key/ensure', { ...ref, ownerSubject: owner }, WORKER_KEY);
    expect(minted.status).toBe(200);
    const holders = await op('resource-key/holders', ref);
    expect(
      (Array.isArray(holders.json.holders) ? holders.json.holders : []).map((holder) =>
        isRecord(holder) ? holder.holderKind : null
      )
    ).toEqual(['automation']);
    // A value under the user key alone is out of a worker's reach, whatever op it tries.
    expect((await op('user-sealed/open', { subject: owner, stored: [] }, WORKER_KEY)).status).toBe(
      403
    );

    // The agents worker asks about a run's owner: without the run, or with
    // somebody else's run, it is refused; with the owner's run it is answered.
    const agentId = randomUUID();
    const runId = randomUUID();
    const createdAgent = await getDataStore().agents.create({
      id: agentId,
      ownerSubject: owner,
      name: `r24-${agentId.slice(0, 8)}`,
      instructions: 'Go.',
      tools: [],
      llmModelId: null,
      enabled: true,
      guardrails: null,
      canAskQuestions: false,
      allowedActions: [],
    });
    expect(createdAgent).toBe('CREATED');
    // A run started by hand, as the run route queues it.
    await getDataStore().agentRuns.createQueued({
      id: runId,
      agentId,
      ownerSubject: owner,
      triggerId: null,
      triggerKind: 'manual',
      triggeredBySubject: owner,
      parentRunId: null,
      lineage: [],
      definitionSnapshot: { instructions: 'Go.', tools: [] },
      llmModelId: null,
      initialState: null,
    });
    const unnamed = await op('keys/status', { subject: owner }, AGENTS_KEY);
    expect(unnamed.status).toBe(403);
    expect(errorType(unnamed.json)).toBe('RUN_MISMATCH');
    const wrongOwner = await op('keys/status', { subject: friend, runId }, AGENTS_KEY);
    expect(wrongOwner.status).toBe(403);
    const named = await op('keys/status', { subject: owner, runId }, AGENTS_KEY);
    expect(named.status).toBe(200);
    expect(named.json.enrolled).toBe(true);
    await op('resource-key/delete', ref);
  });

  it('mints, opens, shares and revokes a resource key', async () => {
    const chatId = randomUUID();
    const ref = { kind: 'chat', resourceId: chatId };
    const minted = await op('resource-key/ensure', { ...ref, ownerSubject: owner });
    expect(minted.status).toBe(200);
    expect(typeof minted.json.id).toBe('string');
    expect(Buffer.from(String(minted.json.key), 'base64').byteLength).toBe(32);

    const again = await op('resource-key/open', { ...ref, subject: owner });
    expect(again.json.key).toBe(minted.json.key);

    const stranger = await op('resource-key/open', { ...ref, subject: friend });
    expect(stranger.status).toBe(403);
    expect(errorType(stranger.json)).toBe('NO_ACCESS');

    expect(
      (await op('resource-key/share', { ...ref, fromSubject: owner, toSubject: friend })).status
    ).toBe(200);
    const shared = await op('resource-key/open', { ...ref, subject: friend });
    expect(shared.json.key).toBe(minted.json.key);

    const many = await op('resource-key/open-many', {
      kind: 'chat',
      entries: [
        { resourceId: chatId, subject: friend },
        { resourceId: randomUUID(), subject: friend },
      ],
    });
    expect(Object.keys(isRecord(many.json.keys) ? many.json.keys : {})).toEqual([chatId]);

    expect((await op('resource-key/revoke', { ...ref, subject: friend })).json.revoked).toBe(true);
    expect((await op('resource-key/open', { ...ref, subject: friend })).status).toBe(403);
    expect((await op('resource-key/has', ref)).json.exists).toBe(true);
    expect((await op('resource-key/delete', ref)).status).toBe(200);
    expect((await op('resource-key/has', ref)).json.exists).toBe(false);
  });

  it('seals and opens person-only values, null where one will not open', async () => {
    const sealed = await op('user-sealed/seal', {
      subject: owner,
      values: ['one', 'two'],
    });
    expect(sealed.status).toBe(200);
    const list = Array.isArray(sealed.json.sealed) ? sealed.json.sealed : [];
    const a = String(list[0]);
    const b = String(list[1]);
    expect(a.startsWith('uenc1:')).toBe(true);
    const opened = await op('user-sealed/open', {
      subject: owner,
      stored: [b, a, 'uenc1:garbage'],
    });
    expect(opened.json.opened).toEqual(['two', 'one', null]);
    const other = await op('user-sealed/open', { subject: friend, stored: [a] });
    expect(other.json.opened).toEqual([null]);
  });

  it('reports enrollment and delegations, takes fresh ones, and revokes automation', async () => {
    const instances = await op('keys/instances', {});
    expect(instances.json.instances).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: instance.id,
          publicKey: instance.pair.publicKey.toString('base64'),
        }),
      ])
    );
    // The list is signed by the deployment's key, over the canonical message
    // a browser rebuilds; a list with one more instance is not.
    const listed = Array.isArray(instances.json.instances) ? instances.json.instances : [];
    const signed = listed.flatMap((item) =>
      isRecord(item) && typeof item.id === 'string' && typeof item.publicKey === 'string'
        ? [{ id: item.id, publicKey: item.publicKey }]
        : []
    );
    const signingKey = Buffer.from(String(instances.json.signingKey), 'base64');
    const signature = Buffer.from(String(instances.json.signature), 'base64');
    expect(signingKey.byteLength).toBe(32);
    expect(verifyEd25519(signingKey, Buffer.from(instanceListMessage(signed)), signature)).toBe(
      true
    );
    const planted = [
      ...signed,
      { id: randomUUID(), publicKey: randomBytes(32).toString('base64') },
    ];
    expect(verifyEd25519(signingKey, Buffer.from(instanceListMessage(planted)), signature)).toBe(
      false
    );
    // The same key on the next boot: one row per deployment.
    const again = await op('keys/instances', {});
    expect(again.json.signingKey).toBe(instances.json.signingKey);
    const status = await op('keys/status', { subject: owner, sessionId: ownerSessionId });
    expect(status.json.enrolled).toBe(true);
    expect(status.json.legacy).toBe(false);
    expect(status.json.sessionInstances).toEqual([instance.id]);
    expect(status.json.thisSessionInstances).toEqual([instance.id]);
    expect(status.json.automationInstances).toEqual([instance.id]);
    expect(typeof status.json.wrappedAutomationKey).toBe('string');
    expect(JSON.stringify(status.json)).not.toContain('"privateKey"');

    const nobody = await op('keys/status', { subject: 'nobody@example.com' });
    expect(nobody.json.enrolled).toBe(false);
    expect(nobody.json.legacy).toBe(false);

    expect((await op('keys/revoke-automation', { subject: owner })).json.revoked).toBe(1);
    const revoked = await op('keys/status', { subject: owner });
    expect(revoked.json.automationInstances).toEqual([]);
    expect(revoked.json.automationUntil).toBeNull();

    // A delegation for an instance nobody runs is dropped; a malformed one is refused.
    const stale = await op('keys/delegate', {
      subject: owner,
      sessionId: ownerSessionId,
      session: [{ instanceId: randomUUID(), sealedKey: 'sbox1:x:y' }],
      automation: [],
    });
    expect(stale.status).toBe(200);
    const bad = await op('keys/delegate', {
      subject: owner,
      sessionId: ownerSessionId,
      session: [{ instanceId: instance.id, sealedKey: 'sbox1:not:real' }],
      automation: [],
    });
    expect(bad.status).toBe(400);
    expect(errorType(bad.json)).toBe('BAD_DELEGATION');
    // The stale call replaced this session's delegations with none: nothing opens for the owner now.
    const closed = await op('resource-key/ensure', {
      kind: 'chat',
      resourceId: randomUUID(),
      ownerSubject: owner,
    });
    expect(closed.status).toBe(423);
    expect(errorType(closed.json)).toBe('NEEDS_DELEGATION');
    // The census is organization-wide, so other suites' people count too.
    const census = await op('keys/census', {});
    expect(census.json.held).toBeGreaterThanOrEqual(2);
    expect(census.json).toMatchObject({ managed: expect.any(Number), own: expect.any(Number) });

    // The browser seals again, and the owner is back for the tests below.
    if (!ownerKeys) throw new Error('owner not enrolled');
    const sealed = sealDelegations(ownerKeys, {
      instances: [{ id: instance.id, publicKey: instance.pair.publicKey }],
    });

    // A session cookie alone cannot replace the automation rows: without the
    // session blob they are refused, and an automation blob of some other
    // key is refused even beside a valid session blob. Nothing changed.
    const cookieOnly = await op('keys/delegate', {
      subject: owner,
      sessionId: ownerSessionId,
      session: [{ instanceId: randomUUID(), sealedKey: 'sbox1:x:y' }],
      automation: sealed.automation,
    });
    expect(cookieOnly.status).toBe(423);
    expect(errorType(cookieOnly.json)).toBe('NEEDS_SESSION');
    const forgedAutomation = sealDelegations(
      { ...ownerKeys, automationKey: randomBytes(32) },
      { instances: [{ id: instance.id, publicKey: instance.pair.publicKey }] }
    );
    const forged = await op('keys/delegate', {
      subject: owner,
      sessionId: ownerSessionId,
      session: sealed.session,
      automation: forgedAutomation.automation,
    });
    expect(forged.status).toBe(400);
    expect(errorType(forged.json)).toBe('BAD_DELEGATION');
    expect((await op('keys/status', { subject: owner })).json.automationInstances).toEqual([]);
    // An empty session list stores nothing and drops this session's rows only on request.
    const empty = await op('keys/delegate', {
      subject: owner,
      sessionId: ownerSessionId,
      session: [],
      automation: [],
    });
    expect(empty.status).toBe(400);
    expect(errorType(empty.json)).toBe('BAD_DELEGATION');
    expect(
      (
        await op('keys/delegate', {
          subject: owner,
          sessionId: ownerSessionId,
          session: [],
          automation: [],
          revokeSession: true,
        })
      ).status
    ).toBe(200);

    const restored = await op('keys/delegate', {
      subject: owner,
      sessionId: ownerSessionId,
      session: sealed.session,
      automation: sealed.automation,
    });
    expect(restored.status).toBe(200);
    expect((await op('keys/status', { subject: owner })).json.sessionInstances).toEqual([
      instance.id,
    ]);
  });

  it('proxies a request on a stored grant with the token attached, and only to the provider', async () => {
    const accountId = `gh-${randomUUID().slice(0, 8)}`;
    const saved = await setGrant(GITHUB, {
      accountId,
      clientId: 'client',
      displayName: 'Octo',
      accessToken: 'gho_secret',
      refreshToken: 'ghr_secret',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      requestedScopes: ['repo'],
      grantedScopes: null,
      metadata: { login: 'octo' },
      subject: owner,
    });
    expect(saved.ok).toBe(true);

    const grant = { provider: GITHUB, subject: owner };
    const proxied = await fetch(`${base}/v1/api`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${API_KEY}`,
        'x-delegate-grant': JSON.stringify(grant),
        'x-delegate-url': 'https://api.github.com/user/repos?per_page=1',
        'x-delegate-method': 'POST',
        'x-delegate-headers': JSON.stringify({
          accept: 'application/vnd.github+json',
          authorization: 'Bearer forged',
        }),
      },
      body: '{"name":"x"}',
    });
    expect(proxied.status).toBe(200);
    expect(proxied.headers.get('x-upstream')).toBe('yes');
    expect(proxied.headers.get('set-cookie')).toBeNull();
    expect(await proxied.json()).toEqual({ hello: 'world' });
    const call = upstreamCalls.at(-1);
    expect(call?.url).toBe('https://api.github.com/user/repos?per_page=1');
    expect(call?.authorization).toBe('Bearer gho_secret');
    expect(call?.method).toBe('POST');
    expect(call?.body).toBe('{"name":"x"}');

    const elsewhere = await fetch(`${base}/v1/api`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${API_KEY}`,
        'x-delegate-grant': JSON.stringify(grant),
        'x-delegate-url': 'https://evil.example.com/steal',
        'x-delegate-method': 'GET',
      },
    });
    expect(elsewhere.status).toBe(403);
    expect(elsewhere.headers.get('x-delegate-error')).toBe('host_not_allowed');

    // A caller's cookie, host and framing headers never reach the provider;
    // fetch is never allowed to follow a redirect on its own.
    const stripped = await fetch(`${base}/v1/api`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${API_KEY}`,
        'x-delegate-grant': JSON.stringify(grant),
        'x-delegate-url': 'https://api.github.com/user',
        'x-delegate-method': 'GET',
        'x-delegate-headers': JSON.stringify({
          cookie: 'session=stolen',
          host: 'evil.example.com',
          'content-length': '999',
          connection: 'close',
          'x-fine': 'yes',
        }),
      },
    });
    expect(stripped.status).toBe(200);
    const strippedCall = upstreamCalls.at(-1);
    expect(strippedCall?.redirect).toBe('manual');
    expect(strippedCall?.headers['x-fine']).toBe('yes');
    for (const name of ['cookie', 'host', 'content-length', 'connection']) {
      expect(strippedCall?.headers[name]).toBeUndefined();
    }

    // A redirect to the provider's own host is followed with the token; one
    // to anywhere else is handed back as the 3xx it is, and never dialed.
    scriptedAnswers.push(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://github.com/elsewhere' },
        })
    );
    const followed = await fetch(`${base}/v1/api`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${API_KEY}`,
        'x-delegate-grant': JSON.stringify(grant),
        'x-delegate-url': 'https://api.github.com/redirecting',
        'x-delegate-method': 'POST',
      },
      body: '{"name":"x"}',
    });
    expect(followed.status).toBe(200);
    expect(await followed.json()).toEqual({ hello: 'world' });
    const hop = upstreamCalls.at(-1);
    expect(hop?.url).toBe('https://github.com/elsewhere');
    expect(hop?.authorization).toBe('Bearer gho_secret');
    // 302 on a POST becomes a GET without a body, the way fetch would.
    expect(hop?.method).toBe('GET');
    expect(hop?.body).toBe('');

    const dialedBefore = upstreamCalls.length;
    scriptedAnswers.push(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example.com/steal' },
        })
    );
    const offsite = await fetch(`${base}/v1/api`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${API_KEY}`,
        'x-delegate-grant': JSON.stringify(grant),
        'x-delegate-url': 'https://api.github.com/redirecting',
        'x-delegate-method': 'GET',
      },
      redirect: 'manual',
    });
    expect(offsite.status).toBe(302);
    expect(offsite.headers.get('location')).toBe('https://evil.example.com/steal');
    expect(upstreamCalls.length).toBe(dialedBefore + 1);
    expect(upstreamCalls.some((call) => new URL(call.url).hostname === 'evil.example.com')).toBe(
      false
    );

    // The chain stops after five hops, whichever host they stay on.
    for (let i = 0; i < 7; i += 1) {
      scriptedAnswers.push(
        () =>
          new Response(null, {
            status: 307,
            headers: { location: `https://api.github.com/hop/${i}` },
          })
      );
    }
    const dialedBeforeChain = upstreamCalls.length;
    const chain = await fetch(`${base}/v1/api`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${API_KEY}`,
        'x-delegate-grant': JSON.stringify(grant),
        'x-delegate-url': 'https://api.github.com/redirecting',
        'x-delegate-method': 'GET',
      },
      redirect: 'manual',
    });
    expect(chain.status).toBe(307);
    expect(upstreamCalls.length).toBe(dialedBeforeChain + 6);
    scriptedAnswers.length = 0;

    const described = await op('grant/describe', grant);
    expect(described.json.accountId).toBe(accountId);
    expect(JSON.stringify(described.json)).not.toContain('gho_secret');

    expect((await op('grant/delete', { provider: GITHUB, accountId })).status).toBe(200);
    expect((await op('grant/describe', grant)).status).toBe(404);
  });

  it('stores a typed-in Atlassian API token and sends it as Basic, to api.atlassian.com only', async () => {
    // grant/store: the one way a credential nobody exchanged gets in. A
    // provider without `credential` refuses it, so an OAuth token can never
    // be planted around the exchange.
    const accountId = `token-${randomUUID().slice(0, 8)}`;
    const refused = await fetch(`${base}/v1/grant/store`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: GITHUB,
        subject: owner,
        accountId,
        displayName: 'Octo',
        secret: 'ghp_planted',
        metadata: {},
      }),
    });
    expect(refused.status).toBe(400);

    const stored = await fetch(`${base}/v1/grant/store`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: ATLASSIAN_ADMIN_TOKEN,
        subject: owner,
        accountId,
        displayName: 'Dana Admin',
        secret: 'ATATT3x-secret',
        metadata: { email: 'dana@example.com', cloudId: 'cloud-1' },
      }),
    });
    expect(stored.status).toBe(200);

    const grant = { provider: ATLASSIAN_ADMIN_TOKEN, subject: owner };
    const described = await fetch(`${base}/v1/grant/describe`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(grant),
    });
    expect(described.status).toBe(200);
    const description: unknown = await described.json();
    expect(isRecord(description) ? description.metadata : null).toEqual({
      email: 'dana@example.com',
      cloudId: 'cloud-1',
    });
    // Never the secret, and nothing to refresh.
    expect(JSON.stringify(description)).not.toContain('ATATT3x-secret');

    const proxied = await fetch(`${base}/v1/api`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${API_KEY}`,
        'x-delegate-grant': JSON.stringify(grant),
        'x-delegate-url':
          'https://api.atlassian.com/automation/public/jira/cloud-1/rest/v1/rule/summary?limit=1',
        'x-delegate-method': 'GET',
      },
    });
    expect(proxied.status).toBe(200);
    const call = upstreamCalls.at(-1);
    expect(call?.authorization).toBe(
      `Basic ${Buffer.from('dana@example.com:ATATT3x-secret').toString('base64')}`
    );

    const elsewhere = await fetch(`${base}/v1/api`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${API_KEY}`,
        'x-delegate-grant': JSON.stringify(grant),
        'x-delegate-url': 'https://acme.atlassian.net/rest/api/3/myself',
        'x-delegate-method': 'GET',
      },
    });
    expect(elsewhere.status).toBe(403);
    expect(elsewhere.headers.get('x-delegate-error')).toBe('host_not_allowed');
  });

  it("keeps a Salesforce token to its own connector's org: exchange, identity, commit, proxy, revoke", async () => {
    const key = parseEncryptionKey(process.env.TOKEN_ENCRYPTION_KEY || '');
    if (!key.ok) throw new Error('bad key');
    const PROD = 'acme-e2e.my.salesforce.com';
    const UAT = 'acme-e2e--uat.sandbox.my.salesforce.com';
    // The organization's one Salesforce row, put back as it was afterwards.
    const before = await getDataStore().connectorConfigs.get(SALESFORCE);
    const configured = await setConnectorConfig(
      SALESFORCE,
      {
        enabled: true,
        // Two Salesforce connectors, one per org, each its own app.
        settings: {
          orgs: [
            { key: 'production', name: 'Production', myDomain: PROD, clientId: 'prod-client' },
            { key: 'uat', name: 'UAT', myDomain: UAT, sandbox: true, clientId: 'uat-client' },
          ],
        },
        secrets: { 'clientSecret:production': 'prod-secret', 'clientSecret:uat': 'uat-secret' },
      },
      key.val
    );
    expect(configured.ok).toBe(true);
    invalidateConnectorConfigCache(SALESFORCE);
    const proxy = (grant: Record<string, unknown>, target: string) =>
      fetch(`${base}/v1/api`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${API_KEY}`,
          'x-delegate-grant': JSON.stringify(grant),
          'x-delegate-url': target,
          'x-delegate-method': 'GET',
        },
      });
    try {
      // The code is traded at the sandbox's own token endpoint, with the
      // sandbox's own app; the answer's instance and identity URLs are
      // relayed — never the tokens.
      scriptedAnswers.push(
        () =>
          new Response(
            JSON.stringify({
              access_token: '00D!uat_access',
              refresh_token: 'uat_refresh',
              instance_url: `https://${UAT}`,
              id: 'https://test.salesforce.com/id/00D000000000063EAA/005000000000001AAA',
              issued_at: '1760000000000',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
      );
      const exchanged = await op('oauth/exchange', {
        provider: SALESFORCE,
        org: 'uat',
        form: {
          code: 'the-code',
          redirect_uri: 'https://renkei.example/api/oauth/callback',
          code_verifier: 'v',
        },
      });
      expect(exchanged.status).toBe(200);
      const tokenCall = upstreamCalls.at(-1);
      expect(tokenCall?.url).toBe(`https://${UAT}/services/oauth2/token`);
      expect(tokenCall?.body).toContain('code_verifier=v');
      expect(tokenCall?.body).toContain('client_id=uat-client');
      expect(tokenCall?.body).toContain('client_secret=uat-secret');
      expect(exchanged.json.instanceUrl).toBe(`https://${UAT}`);
      expect(JSON.stringify(exchanged.json)).not.toContain('uat_access');
      const handle = String(exchanged.json.handle);

      // The identity call rides the pending handle to the sandbox — and
      // only the sandbox, though production is registered too.
      const identity = await proxy(
        { provider: SALESFORCE, pending: handle },
        `https://${UAT}/services/oauth2/userinfo`
      );
      expect(identity.status).toBe(200);
      expect(upstreamCalls.at(-1)?.authorization).toBe('Bearer 00D!uat_access');
      const crossed = await proxy(
        { provider: SALESFORCE, pending: handle },
        `https://${PROD}/services/oauth2/userinfo`
      );
      expect(crossed.status).toBe(403);

      const accountId = '00D000000000063EAA/005000000000001AAA';
      const committed = await op('grant/commit', {
        provider: SALESFORCE,
        handle,
        subject: owner,
        accountId,
        displayName: 'Ada Admin',
        requestedScopes: ['sf-records-read'],
        metadata: {
          orgId: '00D000000000063EAA',
          userId: '005000000000001AAA',
          instanceUrl: `https://${UAT}`,
          connector: 'uat',
        },
      });
      expect(committed.status).toBe(200);

      // The same Salesforce user signed in as the organization's account
      // would take Ada's own connection from her: refused, hers unchanged.
      const taken = await op('grant/commit', {
        provider: SALESFORCE,
        handle: 'any',
        subject: 'org:accounts',
        accountId,
        displayName: 'Ada Admin',
        requestedScopes: [],
        metadata: {},
      });
      expect(taken.status).toBe(409);
      expect(errorType(taken.json)).toBe('ACCOUNT_TAKEN');
      expect((await op('grant/describe', { provider: SALESFORCE, accountId })).json.subject).toBe(
        owner
      );

      const grant = { provider: SALESFORCE, accountId };
      const proxied = await proxy(grant, `https://${UAT}/services/data/v68.0/sobjects`);
      expect(proxied.status).toBe(200);
      expect(upstreamCalls.at(-1)?.authorization).toBe('Bearer 00D!uat_access');

      // Another org — production included — never gets the sandbox's token.
      for (const elsewhere of [
        `https://${PROD}/services/data/v68.0/sobjects`,
        'https://other-org.my.salesforce.com/services/data/v68.0/sobjects',
        `https://${UAT}.evil.example/x`,
        'https://login.salesforce.com/services/oauth2/userinfo',
      ]) {
        const refused = await proxy(grant, elsewhere);
        expect(refused.status).toBe(403);
        expect(refused.headers.get('x-delegate-error')).toBe('host_not_allowed');
      }

      // Disconnect revokes the refresh token at the sandbox, then deletes the grant.
      const revoked = await op('grant/revoke', { provider: SALESFORCE, accountId });
      expect(revoked.status).toBe(200);
      expect(revoked.json.revokedAtProvider).toBe(true);
      const revokeCall = upstreamCalls.at(-1);
      expect(revokeCall?.url).toBe(`https://${UAT}/services/oauth2/revoke`);
      expect(revokeCall?.body).toBe('token=uat_refresh');
      expect((await op('grant/describe', grant)).status).toBe(404);
    } finally {
      scriptedAnswers.length = 0;
      if (before) {
        await getDataStore().connectorConfigs.upsert({
          connector: SALESFORCE,
          enabled: before.enabled,
          settings: before.settings,
          encryptedSecrets: before.encryptedSecrets,
        });
      } else {
        // Nothing was configured: leave it switched off with nothing in it.
        await setConnectorConfig(
          SALESFORCE,
          { enabled: false, settings: {}, secrets: {} },
          key.val
        );
      }
      invalidateConnectorConfigCache(SALESFORCE);
    }
  });

  it("puts an admin grant's session in a readMetadata envelope, and nothing else it may send to SOAP", async () => {
    const key = parseEncryptionKey(process.env.TOKEN_ENCRYPTION_KEY || '');
    if (!key.ok) throw new Error('bad key');
    const UAT = 'acme-soap--uat.sandbox.my.salesforce.com';
    const before = await getDataStore().connectorConfigs.get(SALESFORCE_ADMIN);
    const configured = await setConnectorConfig(
      SALESFORCE_ADMIN,
      {
        enabled: true,
        settings: {
          orgs: [{ key: 'uat', name: 'UAT', myDomain: UAT, sandbox: true, clientId: 'uat-admin' }],
        },
        secrets: { 'clientSecret:uat': 'uat-admin-secret' },
      },
      key.val
    );
    expect(configured.ok).toBe(true);
    invalidateConnectorConfigCache(SALESFORCE_ADMIN);
    const READ =
      '<readMetadata xmlns="http://soap.sforce.com/2006/04/metadata"><type>ReportType</type><fullNames>Referrals</fullNames></readMetadata>';
    const soap = (
      grant: Record<string, unknown>,
      body: string,
      target = `https://${UAT}/services/Soap/m/68.0`
    ) =>
      fetch(`${base}/v1/api`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${API_KEY}`,
          'x-delegate-grant': JSON.stringify(grant),
          'x-delegate-url': target,
          'x-delegate-method': 'POST',
          'x-delegate-headers': JSON.stringify({ 'content-type': 'text/xml' }),
        },
        body,
      });
    const accountId = '00D000000000064EAA/005000000000002AAA';
    try {
      scriptedAnswers.push(
        () =>
          new Response(
            JSON.stringify({
              access_token: '00D!admin_access',
              refresh_token: 'admin_refresh',
              instance_url: `https://${UAT}`,
              id: `https://test.salesforce.com/id/${accountId}`,
              issued_at: '1760000000000',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
      );
      const exchanged = await op('oauth/exchange', {
        provider: SALESFORCE_ADMIN,
        org: 'uat',
        form: {
          code: 'c',
          redirect_uri: 'https://renkei.example/api/oauth/callback',
          code_verifier: 'v',
        },
      });
      expect(exchanged.status).toBe(200);
      const committed = await op('grant/commit', {
        provider: SALESFORCE_ADMIN,
        handle: String(exchanged.json.handle),
        subject: owner,
        accountId,
        displayName: 'Ada Admin',
        requestedScopes: ['sfa-read'],
        metadata: {
          orgId: '00D000000000064EAA',
          userId: '005000000000002AAA',
          instanceUrl: `https://${UAT}`,
          connector: 'uat',
        },
      });
      expect(committed.status).toBe(200);
      const grant = { provider: SALESFORCE_ADMIN, accountId };

      // The envelope is the delegate's: the session in its header, the
      // caller's readMetadata in its body, and no Authorization header.
      scriptedAnswers.push(
        () =>
          new Response('<soapenv:Envelope><soapenv:Body>ok</soapenv:Body></soapenv:Envelope>', {
            status: 200,
          })
      );
      const read = await soap(grant, READ);
      expect(read.status).toBe(200);
      expect(await read.text()).toContain('ok');
      const sent = upstreamCalls.at(-1);
      expect(sent?.url).toBe(`https://${UAT}/services/Soap/m/68.0`);
      expect(sent?.authorization).toBeNull();
      expect(sent?.headers.soapaction).toBe('""');
      expect(sent?.body).toContain('<met:sessionId>00D!admin_access</met:sessionId>');
      expect(sent?.body).toContain('<met:fullNames>Referrals</met:fullNames>');

      // An expired session is a SOAP fault, not a 401: it starts a refresh
      // rather than coming back as the fault. (The refresh dials the org's
      // token endpoint itself, which this test does not stand in for, so it
      // ends there; a 401 on REST takes the same path.)
      scriptedAnswers.push(
        () => new Response('<faultcode>sf:INVALID_SESSION_ID</faultcode>', { status: 500 })
      );
      const expired = await soap(grant, READ);
      expect(expired.headers.get('x-delegate-error')).toBe('REFRESH_FAILED');

      // Anything else to SOAP is refused before the token is opened into a body.
      const calls = upstreamCalls.length;
      for (const refused of [
        soap(grant, '<deployRequest/>'),
        soap(grant, READ, `https://${UAT}/services/Soap/u/68.0`),
        soap({ provider: SALESFORCE, accountId }, READ),
      ]) {
        const answer = await refused;
        expect([400, 404]).toContain(answer.status);
      }
      expect(upstreamCalls.length).toBe(calls);
    } finally {
      scriptedAnswers.length = 0;
      await op('grant/delete', { provider: SALESFORCE_ADMIN, accountId });
      if (before) {
        await getDataStore().connectorConfigs.upsert({
          connector: SALESFORCE_ADMIN,
          enabled: before.enabled,
          settings: before.settings,
          encryptedSecrets: before.encryptedSecrets,
        });
      } else {
        await setConnectorConfig(
          SALESFORCE_ADMIN,
          { enabled: false, settings: {}, secrets: {} },
          key.val
        );
      }
      invalidateConnectorConfigCache(SALESFORCE_ADMIN);
    }
  });

  it('relays a workspace git exchange on a ticket with the token attached, and never a write on a read ticket', async () => {
    const accountId = `gh-${randomUUID().slice(0, 8)}`;
    const saved = await setGrant(GITHUB, {
      accountId,
      clientId: 'client',
      displayName: 'Octo',
      accessToken: 'gho_git_secret',
      refreshToken: 'ghr_secret',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      requestedScopes: ['repo'],
      grantedScopes: null,
      metadata: { login: 'octo' },
      subject: owner,
    });
    expect(saved.ok).toBe(true);

    // Nobody but GitHub and Bitbucket; nobody without a grant.
    expect(
      errorType(
        (await op('grant/git-ticket', { provider: 'webex', subject: owner, repo: 'acme/demo' }))
          .json
      )
    ).toBe('host_not_allowed');
    expect(
      (await op('grant/git-ticket', { provider: GITHUB, subject: friend, repo: 'acme/demo' }))
        .status
    ).toBe(404);
    // A ticket names its repository.
    expect((await op('grant/git-ticket', { provider: GITHUB, subject: owner })).status).toBe(400);
    expect(
      (await op('grant/git-ticket', { provider: GITHUB, subject: owner, repo: '../etc' })).status
    ).toBe(400);

    const read = await op('grant/git-ticket', {
      provider: GITHUB,
      subject: owner,
      repo: 'acme/demo',
    });
    expect(read.status).toBe(200);
    expect(read.json.host).toBe('github.com');
    expect(read.json.insteadOf).toBe('https://github.com/');
    const ticket = typeof read.json.ticket === 'string' ? read.json.ticket : '';
    expect(ticket).toMatch(/^[0-9a-f-]{36}\.[0-9a-f]{48}$/);
    expect(JSON.stringify(read.json)).not.toContain('gho_git_secret');

    // The route takes no bearer key: the ticket is the credential.
    const refs = await fetch(
      `${base}/git/${ticket}/github.com/acme/demo.git/info/refs?service=git-upload-pack`,
      { headers: { 'git-protocol': 'version=2', authorization: 'Basic forged' } }
    );
    expect(refs.status).toBe(200);
    expect(refs.headers.get('x-git-upstream')).toBe('yes');
    expect(await refs.text()).toContain('# service=git-upload-pack');
    const advertised = gitCalls.at(-1);
    expect(advertised?.url).toBe(
      'https://github.com/acme/demo.git/info/refs?service=git-upload-pack'
    );
    expect(advertised?.method).toBe('GET');
    expect(advertised?.headers.authorization).toBe(
      `Basic ${Buffer.from('x-access-token:gho_git_secret').toString('base64')}`
    );
    expect(advertised?.headers['git-protocol']).toBe('version=2');
    expect(advertised?.headers.host).toBeUndefined();

    const fetchPack = await fetch(
      `${base}/git/${ticket}/github.com/acme/demo.git/git-upload-pack`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-git-upload-pack-request' },
        body: '0032want deadbeef',
      }
    );
    expect(fetchPack.status).toBe(200);
    expect(gitCalls.at(-1)?.body).toBe('0032want deadbeef');

    // A read ticket stops at receive-pack, before anything is dialed.
    const dialed = gitCalls.length;
    const pushRefs = await fetch(
      `${base}/git/${ticket}/github.com/acme/demo.git/info/refs?service=git-receive-pack`
    );
    expect(pushRefs.status).toBe(403);
    const push = await fetch(`${base}/git/${ticket}/github.com/acme/demo.git/git-receive-pack`, {
      method: 'POST',
      body: '0000',
    });
    expect(push.status).toBe(403);
    expect(errorType(Object(await push.json()))).toBe('read_only_ticket');
    expect(gitCalls.length).toBe(dialed);

    // The ticket is good for its host, nothing else, and not for a guessed secret.
    expect(
      (
        await fetch(
          `${base}/git/${ticket}/bitbucket.org/acme/demo.git/info/refs?service=git-upload-pack`
        )
      ).status
    ).toBe(404);
    const [id] = ticket.split('.');
    expect(
      (
        await fetch(
          `${base}/git/${id}.${'0'.repeat(48)}/github.com/acme/demo.git/info/refs?service=git-upload-pack`
        )
      ).status
    ).toBe(404);
    expect((await fetch(`${base}/git/${ticket}/github.com/acme/demo.git/HEAD`)).status).toBe(404);
    expect(gitCalls.length).toBe(dialed);

    // ...and for its repository, nothing else the person's token reaches.
    expect(
      (
        await fetch(
          `${base}/git/${ticket}/github.com/acme/other.git/info/refs?service=git-upload-pack`
        )
      ).status
    ).toBe(404);
    expect(
      (
        await fetch(
          `${base}/git/${ticket}/github.com/elsewhere/demo.git/info/refs?service=git-upload-pack`
        )
      ).status
    ).toBe(404);
    expect(gitCalls.length).toBe(dialed);

    // A write ticket pushes.
    const write = await op('grant/git-ticket', {
      provider: GITHUB,
      subject: owner,
      write: true,
      repo: 'acme/demo',
    });
    const writeTicket = typeof write.json.ticket === 'string' ? write.json.ticket : '';
    const pushed = await fetch(
      `${base}/git/${writeTicket}/github.com/acme/demo.git/git-receive-pack`,
      { method: 'POST', body: '0000' }
    );
    expect(pushed.status).toBe(200);
    expect(gitCalls.at(-1)?.url).toBe('https://github.com/acme/demo.git/git-receive-pack');

    expect((await op('grant/delete', { provider: GITHUB, accountId })).status).toBe(200);
  });

  it("streams a piece of a file to the share worker with the person's own credential", async () => {
    process.env.FILESHARES_WORKER_URL = 'http://shares.test';
    process.env.FILESHARES_WORKER_API_KEY = 'shares-worker-key';
    const share = await createShare({
      name: `Scans ${randomUUID().slice(0, 8)}`,
      protocol: 'sftp',
      host: 'nas.example.test',
      port: null,
      shareName: null,
      rootPath: '/srv/scans',
      caseInsensitive: false,
      enabled: true,
      hostKeyFingerprint: null,
    });
    if (!share.ok) throw new Error('share not created');
    const sealed = await sealForSubject(
      owner,
      JSON.stringify({ protocol: 'sftp', username: 'alice', password: 'pw-secret' })
    );
    if (!sealed.ok) throw new Error('credential not sealed');
    const stored = await upsertShareConnection(share.val, owner, {
      encryptedCredentials: sealed.val,
      username: 'alice',
      toolAccess: 'read_write',
      allowDelete: false,
    });
    if (!stored.ok) throw new Error('connection not stored');

    // The worker's stand-in reads the body it is handed as a stream and
    // answers with how much arrived: the piece was never one buffer here.
    const MIB = 1_048_576;
    let streamed = false;
    scriptedAnswers.push((_url, init) => {
      const body = init?.body;
      streamed = body instanceof ReadableStream;
      const counted = new ReadableStream<Uint8Array>({
        async start(controller) {
          let received = 0;
          if (body instanceof ReadableStream) {
            for await (const part of body) received += part.byteLength;
          }
          controller.enqueue(
            new TextEncoder().encode(JSON.stringify({ offset: 4 * MIB + received, done: false }))
          );
          controller.close();
        },
      });
      return new Response(counted, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const query = new URLSearchParams({
      shareId: share.val,
      subject: owner,
      path: '/in/scan.bin',
      offset: String(4 * MIB),
      total: String(64 * MIB),
    });
    const piece = await fetch(`${base}/v1/forward/fileshares/write-part?${query}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(6 * MIB),
    });
    expect(piece.status).toBe(200);
    expect(await piece.json()).toEqual({ offset: 10 * MIB, done: false });
    expect(streamed).toBe(true);
    const call = upstreamCalls.at(-1);
    expect(call?.url).toBe(`http://shares.test/v1/write-part?${query}`);
    expect(call?.authorization).toBe('Bearer shares-worker-key');
    expect(JSON.parse(call?.headers['x-fileshare-credentials'] ?? '{}')).toMatchObject({
      username: 'alice',
      password: 'pw-secret',
    });

    // The worker's "starts elsewhere" answer reaches the caller as it is.
    scriptedAnswers.push(
      () =>
        new Response(JSON.stringify({ error: { type: 'offset_mismatch' }, offset: 123 }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        })
    );
    const moved = await fetch(`${base}/v1/forward/fileshares/write-part?${query}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}` },
      body: new Uint8Array(10),
    });
    expect(moved.status).toBe(409);
    expect(await moved.json()).toMatchObject({ offset: 123 });

    // Somebody who has not connected the share sends nothing on.
    const before = upstreamCalls.length;
    const stranger = new URLSearchParams(query);
    stranger.set('subject', friend);
    const refused = await fetch(`${base}/v1/forward/fileshares/write-part?${stranger}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}` },
      body: new Uint8Array(10),
    });
    expect(refused.status).toBe(403);
    expect(upstreamCalls.length).toBe(before);
  });

  it("forwards a Mirth op to its worker with the person's credential attached, never a stored one", async () => {
    process.env.MIRTH_WORKER_URL = 'http://mirth.test';
    process.env.MIRTH_WORKER_API_KEY = 'mirth-worker-key';
    const instance = await createInstance({
      name: `Dev ${randomUUID().slice(0, 8)}`,
      environment: 'dev',
      baseUrl: 'https://mirth.example.com',
      tlsVerify: true,
      caPem: null,
      allowInsecureHttp: false,
      enabled: true,
    });
    if (!instance.ok) throw new Error('instance not created');
    const sealed = await sealForSubject(
      owner,
      JSON.stringify({ username: 'alice', password: 'pw-secret' })
    );
    if (!sealed.ok) throw new Error('credential not sealed');
    const stored = await upsertConnection(instance.val, owner, {
      encryptedCredentials: sealed.val,
      username: 'alice',
      permissions: ['channels.read'],
    });
    if (!stored.ok) throw new Error('connection not stored');

    const forwarded = await op('forward/mirth/api', {
      instanceId: instance.val,
      subject: owner,
      method: 'GET',
      path: '/channels/statuses',
      credentials: { username: 'forged', password: 'forged' },
    });
    expect(forwarded.status).toBe(200);
    expect(forwarded.json).toEqual({ hello: 'world' });
    const call = upstreamCalls.at(-1);
    expect(call?.url).toBe('http://mirth.test/v1/api');
    expect(call?.authorization).toBe('Bearer mirth-worker-key');
    const sent: unknown = JSON.parse(call?.body ?? '{}');
    expect(isRecord(sent) ? sent.credentials : null).toEqual({
      username: 'alice',
      password: 'pw-secret',
    });
    expect(isRecord(sent) ? sent.subject : null).toBe(owner);

    // Somebody else: the connection is not theirs.
    const stranger = await op('forward/mirth/api', {
      instanceId: instance.val,
      subject: friend,
      method: 'GET',
      path: '/channels/statuses',
    });
    expect(stranger.status).toBe(403);
    expect(errorType(stranger.json)).toBe('not_connected');

    // A pass-through op carries no credential and reaches the worker as sent.
    const probe = await op('forward/mirth/probe', { instanceId: instance.val });
    expect(probe.status).toBe(200);
    expect(upstreamCalls.at(-1)?.url).toBe('http://mirth.test/v1/probe');

    // test-connection tries an UNSAVED credential: it must reach the worker.
    const tried = await op('forward/mirth/test-connection', {
      instanceId: instance.val,
      credentials: { username: 'bob', password: 'typed-pw' },
    });
    expect(tried.status).toBe(200);
    expect(upstreamCalls.at(-1)?.url).toBe('http://mirth.test/v1/test-connection');
    const triedBody: unknown = JSON.parse(upstreamCalls.at(-1)?.body ?? '{}');
    expect(isRecord(triedBody) ? triedBody.credentials : null).toEqual({
      username: 'bob',
      password: 'typed-pw',
    });

    expect((await op('forward/mirth/nope', {})).status).toBe(404);
    expect((await op('forward/elsewhere/api', {})).status).toBe(404);

    expect((await deleteInstance(instance.val)).ok).toBe(true);
  });
});
