import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));

function request(n: number, minute: number, client = 'cli-a') {
  return {
    id: id(n),
    client_id: client,
    session_id: id(50),
    subject: 'ann',
    redirect_uri: 'http://127.0.0.1:3000/cb',
    state: `state-${n}`,
    scope: n === 2 ? null : 'openid',
    code_challenge: 'challenge',
    code_challenge_method: 'S256',
    expires_at: at(minute),
  };
}

const fixture = {
  sessions: [{ id: id(50), subject: 'ann', expires_at: at(500) }],
  oauth_clients: [
    {
      client_id: 'cli-a',
      client_name: 'Desktop client',
      client_secret_hash: 'h',
      redirect_uris: ['http://127.0.0.1:3000/cb'],
      created_at: at(0),
    },
    {
      client_id: 'cli-b',
      client_name: null,
      client_secret_hash: 'h',
      redirect_uris: [],
      created_at: at(1),
    },
  ],
  oauth_consent_requests: [request(1, 10), request(2, 30, 'cli-b'), request(3, 20)],
};

export const oauthConsentScenarios: Scenario<DataStore>[] = [
  {
    method: 'oauthConsents.getClient',
    name: 'by client id',
    fixture,
    run: async (store) => [
      await store.oauthConsents.getClient('cli-a'),
      await store.oauthConsents.getClient('cli-b'),
    ],
  },
  {
    method: 'oauthConsents.getRequest',
    name: 'with the client name and registration; unknown ids',
    fixture,
    run: async (store) => [
      await store.oauthConsents.getRequest(id(1)),
      await store.oauthConsents.getRequest(id(2)),
      await store.oauthConsents.getRequest(id(9)),
    ],
  },
  {
    method: 'oauthConsents.sweepExpired',
    name: 'strictly before now',
    fixture,
    run: async (store) => [
      await store.oauthConsents.sweepExpired(at(20)),
      (await store.oauthConsents.getRequest(id(1)))?.id ?? null,
      (await store.oauthConsents.getRequest(id(3)))?.id ?? null,
      await store.oauthConsents.sweepExpired(at(0)),
    ],
  },
  {
    method: 'oauthConsents.createRequest',
    name: 'readable after',
    fixture,
    run: async (store) => {
      const fresh = {
        id: id(7),
        clientId: 'cli-a',
        sessionId: id(50),
        subject: 'ann',
        redirectUri: 'http://127.0.0.1:3000/cb',
        state: 's',
        scope: 'openid profile email',
        codeChallenge: 'c',
        codeChallengeMethod: 'S256',
        expiresAt: at(40),
      };
      await store.oauthConsents.createRequest(fresh);
      return { read: await store.oauthConsents.getRequest(id(7)) };
    },
  },
  {
    method: 'oauthConsents.takeRequest',
    name: 'spent on the first answer',
    fixture,
    run: async (store) => [
      await store.oauthConsents.takeRequest(id(1)),
      await store.oauthConsents.takeRequest(id(1)),
      await store.oauthConsents.getRequest(id(1)),
    ],
  },
  {
    method: 'oauthConsents.insertAuthorizationCode',
    name: 'stored, then readable by its code',
    fixture,
    run: async (store) => {
      const code = {
        code: 'code_1',
        clientId: 'cli-a',
        subject: 'ann',
        scope: 'openid',
        redirectUri: 'http://127.0.0.1:3000/cb',
        codeChallenge: 'c',
        codeChallengeMethod: 'S256',
        roles: ['renkei-user'],
        expiresAt: at(60),
      };
      await store.oauthConsents.insertAuthorizationCode(code);
      return store.oauthConsents.getAuthorizationCode('code_1');
    },
  },
  {
    method: 'oauthConsents.registerClient',
    name: 'registers a client readable by id',
    fixture,
    run: async (store) => {
      const client = {
        clientId: 'client_new',
        clientSecretHash: 'digest',
        clientName: 'New tool',
        redirectUris: ['http://127.0.0.1:4000/cb', 'https://tool.test/cb'],
        responseTypes: ['code'],
        grantTypes: ['authorization_code', 'refresh_token'],
      };
      await store.oauthConsents.registerClient(client);
      await store.oauthConsents.registerClient({
        ...client,
        clientId: 'client_unnamed',
        clientName: null,
      });
      const read = async (id: string) => {
        const found = await store.oauthConsents.getClient(id);
        return found && { ...found, createdAt: undefined };
      };
      return {
        created: await read('client_new'),
        unnamed: await read('client_unnamed'),
        existing: await read('cli-a'),
      };
    },
  },
  {
    method: 'oauthConsents.getClientCredentials',
    name: 'the digest by client id; unknown client is null',
    fixture,
    run: async (store) => [await store.oauthConsents.getClientCredentials('cli-a')],
  },
  {
    method: 'oauthConsents.registerClient',
    name: 'readable after with the default timestamps left out',
    fixture,
    run: async (store) => {
      const client = {
        clientId: 'client_new',
        clientSecretHash: 'digest',
        clientName: 'Fresh',
        redirectUris: ['http://127.0.0.1:9/cb'],
        responseTypes: ['code'],
        grantTypes: ['authorization_code', 'refresh_token'],
      };
      await store.oauthConsents.registerClient(client);
      const read = await store.oauthConsents.getClient('client_new');
      return {
        credentials: await store.oauthConsents.getClientCredentials('client_new'),
        read: read ? { ...read, createdAt: undefined } : null,
      };
    },
  },
  {
    method: 'oauthConsents.getAuthorizationCode',
    name: 'by code, expired or not; unknown is null',
    fixture: {
      ...fixture,
      oauth_authorization_codes: [
        {
          code: 'c1',
          client_id: 'cli-a',
          subject: 'ann',
          scope: null,
          redirect_uri: 'http://127.0.0.1:3000/cb',
          code_challenge: null,
          code_challenge_method: null,
          roles: ['renkei-user'],
          expires_at: at(5),
        },
      ],
    },
    run: async (store) => [
      await store.oauthConsents.getAuthorizationCode('c1'),
      await store.oauthConsents.getAuthorizationCode('c2'),
    ],
  },
  {
    method: 'oauthConsents.deleteAuthorizationCode',
    name: 'once; gone after, other codes kept',
    fixture: {
      ...fixture,
      oauth_authorization_codes: ['c1', 'c2'].map((code) => ({
        code,
        client_id: 'cli-a',
        subject: 'ann',
        scope: 'openid',
        redirect_uri: 'http://127.0.0.1:3000/cb',
        code_challenge: 'x',
        code_challenge_method: 'S256',
        expires_at: at(5),
      })),
    },
    run: async (store) => [
      await store.oauthConsents.deleteAuthorizationCode('c1'),
      await store.oauthConsents.deleteAuthorizationCode('c1'),
      await store.oauthConsents.getAuthorizationCode('c1'),
      (await store.oauthConsents.getAuthorizationCode('c2'))?.code ?? null,
    ],
  },
  {
    method: 'oauthConsents.takeAuthorizationCode',
    name: 'returned once and kept, marked used; a second take finds nothing, other codes kept',
    fixture: {
      ...fixture,
      oauth_authorization_codes: ['c1', 'c2'].map((code) => ({
        code,
        client_id: 'cli-a',
        subject: 'ann',
        scope: 'openid',
        redirect_uri: 'http://127.0.0.1:3000/cb',
        code_challenge: 'x',
        code_challenge_method: 'S256',
        roles: ['renkei-user'],
        expires_at: at(5),
      })),
    },
    run: async (store) => [
      await store.oauthConsents.takeAuthorizationCode('c1', at(1)),
      await store.oauthConsents.takeAuthorizationCode('c1', at(2)),
      await store.oauthConsents.takeAuthorizationCode('nope', at(1)),
      await store.oauthConsents.getAuthorizationCode('c1'),
      await store.oauthConsents.getAuthorizationCode('c2'),
    ],
  },
  {
    method: 'oauthConsents.markAuthorizationCodeReplayed',
    name: 'stamps a spent code; an unknown code is false',
    fixture: {
      ...fixture,
      oauth_authorization_codes: [
        {
          code: 'c1',
          client_id: 'cli-a',
          subject: 'ann',
          scope: 'openid',
          redirect_uri: 'http://127.0.0.1:3000/cb',
          code_challenge: 'x',
          code_challenge_method: 'S256',
          roles: ['renkei-user'],
          expires_at: at(5),
          used_at: at(1),
        },
      ],
    },
    run: async (store) => [
      await store.oauthConsents.markAuthorizationCodeReplayed('c1', at(2)),
      await store.oauthConsents.markAuthorizationCodeReplayed('nope', at(2)),
      await store.oauthConsents.getAuthorizationCode('c1'),
    ],
  },
];
