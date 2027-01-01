import { ok, err } from '@campfhir/safe-functions/helpers';
import { syncOrganizationKey } from './organization-key';
import type { DelegateClient } from '@renkei/delegate-client';
import type { Session } from '@/lib/session';

const recordAuditEvent = jest.fn();
jest.mock('@/lib/audit-events', () => ({
  recordAuditEvent: (event: unknown) => recordAuditEvent(event),
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('@renkei/delegate-client', () => ({ delegateClient: jest.fn() }));

const ACTOR = {
  subject: 'ada',
  displayName: 'Ada Lovelace',
  email: 'ada@example.com',
  label: 'Ada Lovelace (ada@example.com)',
};

function session(roles: string[]): Session {
  return {
    id: 'session-1',
    subject: 'ada',
    roles,
    permissions: ['*'],
    expiresAt: new Date('2027-01-01T00:00:00Z'),
    actor: ACTOR,
  };
}

function client(answers: {
  join?: Awaited<ReturnType<DelegateClient['joinOrganizationKey']>>;
  leave?: Awaited<ReturnType<DelegateClient['leaveOrganizationKey']>>;
}) {
  return {
    joinOrganizationKey: jest.fn(async () => answers.join ?? ok('held' as const)),
    leaveOrganizationKey: jest.fn(async () => answers.leave ?? ok(false)),
  };
}

describe('the organization key at sign-in', () => {
  beforeEach(() => recordAuditEvent.mockClear());

  it('an admin joins, and the first one to do so is recorded as having made the key', async () => {
    const keys = client({ join: ok('created' as const) });
    expect(await syncOrganizationKey(session(['renkei-user', 'renkei-operator']), keys)).toBe(
      'created'
    );
    expect(recordAuditEvent).toHaveBeenCalledWith({
      actorSubject: 'ada',
      action: 'organization-key.created',
    });
  });

  it('an admin given the key through another admin is recorded; one who already holds it is not', async () => {
    expect(
      await syncOrganizationKey(
        session(['renkei-operator']),
        client({ join: ok('joined' as const) })
      )
    ).toBe('joined');
    expect(recordAuditEvent).toHaveBeenCalledWith({
      actorSubject: 'ada',
      action: 'organization-key.joined',
    });
    recordAuditEvent.mockClear();
    expect(
      await syncOrganizationKey(session(['renkei-operator']), client({ join: ok('held' as const) }))
    ).toBe('held');
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it('an admin waits when nobody who holds the key is around, and nothing is recorded', async () => {
    expect(
      await syncOrganizationKey(
        session(['renkei-operator']),
        client({ join: ok('waiting' as const) })
      )
    ).toBe('waiting');
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it('a person who is not an admin is never joined, and loses a copy they held', async () => {
    const keys = client({ leave: ok(true) });
    expect(await syncOrganizationKey(session(['renkei-user']), keys)).toBe('left');
    expect(keys.joinOrganizationKey).not.toHaveBeenCalled();
    expect(recordAuditEvent).toHaveBeenCalledWith({
      actorSubject: 'ada',
      action: 'organization-key.left',
    });
    recordAuditEvent.mockClear();
    expect(await syncOrganizationKey(session(['renkei-user']), client({ leave: ok(false) }))).toBe(
      'none'
    );
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it('a key service that does not answer changes nothing and does not fail the sign-in', async () => {
    expect(
      await syncOrganizationKey(
        session(['renkei-operator']),
        client({ join: err('DELEGATE_UNREACHABLE' as const) })
      )
    ).toBe('none');
    expect(
      await syncOrganizationKey(
        session(['renkei-user']),
        client({ leave: err('DELEGATE_UNREACHABLE' as const) })
      )
    ).toBe('none');
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });
});
