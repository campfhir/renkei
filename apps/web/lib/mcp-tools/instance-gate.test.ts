/**
 * invariant: a Mirth or ADManager Plus server is a connector of its own: the
 * tools are one set that names the server per call, and whether a call may
 * reach that server is decided here, by the server, on every call.
 */
import { createProjection, OPEN_ORG_POLICY } from '@renkei/capability-registry';
import { onAllowedInstances, NO_SUCH_INSTANCE, type MirthAuth } from './mirth/mirth-auth';
import { instanceAllowed } from './registry';

const connectedTo = (ids: string[]): MirthAuth => ({
  kind: 'user',
  target: () => ({ subject: 'ada' }),
  listConnected: async () =>
    ids.map((id) => ({
      instance: {
        id,
        name: id,
        environment: 'prod',
        baseUrl: `https://${id}.example`,
        tlsVerify: true,
        hasCustomCa: false,
        allowInsecureHttp: false,
        enabled: true,
      },
      connection: { username: 'ada', permissions: [] },
    })),
  connection: async () => ({ username: 'ada', permissions: [] }),
});

const provisioned = ['mirth', 'mirth:prod', 'mirth:test'];

describe('reaching one server of a product', () => {
  it('a connected server the organization left on is reachable', () => {
    const allowed = instanceAllowed(
      createProjection(OPEN_ORG_POLICY, {
        provisionedConnectors: provisioned,
        hiddenCapabilities: [],
      }),
      'mirth'
    );
    expect(allowed('prod')).toBe(true);
    expect(allowed('test')).toBe(true);
  });

  it('a server switched off is not, and the others still are', () => {
    const allowed = instanceAllowed(
      createProjection(
        { ...OPEN_ORG_POLICY, disabledConnectors: ['mirth:prod'] },
        { provisionedConnectors: provisioned, hiddenCapabilities: [] }
      ),
      'mirth'
    );
    expect(allowed('prod')).toBe(false);
    expect(allowed('test')).toBe(true);
  });

  it('a server kept to an audience is only for those in it', () => {
    const org = { ...OPEN_ORG_POLICY, restrictedConnectors: ['mirth:prod'] };
    const user = { provisionedConnectors: provisioned, hiddenCapabilities: [] };
    expect(instanceAllowed(createProjection(org, user), 'mirth')('prod')).toBe(false);
    expect(
      instanceAllowed(
        createProjection(org, { ...user, allowedConnectors: ['mirth:prod'] }),
        'mirth'
      )('prod')
    ).toBe(true);
  });

  it('a server the caller never connected is not reachable', () => {
    const allowed = instanceAllowed(
      createProjection(OPEN_ORG_POLICY, {
        provisionedConnectors: ['mirth', 'mirth:test'],
        hiddenCapabilities: [],
      }),
      'mirth'
    );
    expect(allowed('prod')).toBe(false);
  });

  it('a read-only organization can still reach its servers', () => {
    const allowed = instanceAllowed(
      createProjection(
        { ...OPEN_ORG_POLICY, readOnly: true },
        { provisionedConnectors: provisioned, hiddenCapabilities: [] }
      ),
      'mirth'
    );
    expect(allowed('prod')).toBe(true);
  });
});

describe('the tools’ view of the caller’s servers', () => {
  const auth = onAllowedInstances(connectedTo(['prod', 'test']), (id) => id !== 'prod');

  it('lists only the servers the caller may reach', async () => {
    const listed = await auth.listConnected();
    expect(typeof listed === 'string' ? listed : listed.map((entry) => entry.instance.id)).toEqual([
      'test',
    ]);
  });

  it('answers for a server switched off as for one never connected', async () => {
    expect(await auth.connection('prod')).toBe(NO_SUCH_INSTANCE);
    expect(await auth.connection('test')).toEqual({ username: 'ada', permissions: [] });
  });
});
