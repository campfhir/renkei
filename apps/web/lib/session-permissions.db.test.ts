/**
 * @jest-environment node
 *
 * A session where its person may be: the ways a guard reaches a session
 * turn away someone who lacks the permission an address asks for, as they
 * turn away no session at all.
 */

jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn() }));

import { NextRequest } from 'next/server';
import { useTestDataStore } from '@renkei/db/testing';
import { can, checkAccess, requirePermissions, ROLE_OPERATOR, ROLE_USER } from './access';
import {
  createSession,
  getSessionAnywhere,
  getSessionFromCookies,
  getSessionFromRequest,
  getSessionWith,
} from './session';

const mocks = jest.requireMock<{ cookies: jest.Mock; headers: jest.Mock }>('next/headers');

useTestDataStore();

async function signedIn(permissions: string[]): Promise<string> {
  const session = await createSession('ann', permissions, 3600);
  if (!session.ok) throw new Error('no session');
  return session.val.id;
}

const asked = (id: string, path: string) =>
  getSessionFromRequest(
    new NextRequest(`http://test.local${path}`, { headers: { cookie: `renkei_session=${id}` } })
  );

/** A render on this address: the cookie jar, and the proxy's address header. */
function onPage(id: string, pathname: string | null) {
  mocks.cookies.mockResolvedValue({ get: () => ({ value: id }) });
  mocks.headers.mockResolvedValue({
    get: (name: string) => (name === 'x-renkei-pathname' ? pathname : null),
  });
}

describe('a route handler’s session', () => {
  it('is there anywhere for an administrator', async () => {
    const id = await signedIn(['*']);
    expect((await asked(id, '/api/chat/chats'))?.subject).toBe('ann');
    expect((await asked(id, '/api/something-new'))?.roles).toContain('renkei-operator');
  });

  it('is there where the person holds the permission and on their own account, and nowhere else', async () => {
    const id = await signedIn(['projects.use']);
    expect((await asked(id, '/api/projects/1'))?.subject).toBe('ann');
    expect((await asked(id, '/api/preferences'))?.subject).toBe('ann');
    expect(await asked(id, '/api/chat/chats')).toBeNull();
    expect(await asked(id, '/api/admin/access/bob')).toBeNull();
    expect(await asked(id, '/api/mcp/oauth/authorize')).toBeNull();
  });

  it('is nowhere but their own account for someone with no role', async () => {
    const id = await signedIn([]);
    expect(await asked(id, '/api/projects/1')).toBeNull();
    expect((await asked(id, '/api/preferences'))?.roles).toEqual([]);
  });
});

describe('a page’s session', () => {
  it('is read off the address the proxy gave', async () => {
    const id = await signedIn(['projects.use']);
    onPage(id, '/projects/1?tab=board');
    expect((await getSessionFromCookies())?.subject).toBe('ann');
    onPage(id, '/library');
    expect(await getSessionFromCookies()).toBeNull();
  });

  it('is refused when no address came with the request', async () => {
    onPage(await signedIn(['projects.use']), null);
    expect(await getSessionFromCookies()).toBeNull();
  });

  it('does not read the address at all for an administrator', async () => {
    onPage(await signedIn(['*']), null);
    mocks.headers.mockClear();
    expect((await getSessionFromCookies())?.subject).toBe('ann');
    expect(mocks.headers).not.toHaveBeenCalled();
  });

  it('is still known to the layout, to send them to a page of theirs', async () => {
    onPage(await signedIn(['projects.use']), '/library');
    expect((await getSessionAnywhere())?.permissions).toEqual(['projects.use']);
  });
});

describe('a server action’s session', () => {
  it('goes by the permission the action names, whatever page it was posted to', async () => {
    onPage(await signedIn(['projects.use']), '/projects');
    expect(await getSessionWith('library.use')).toBeNull();
    expect((await getSessionWith('projects.use'))?.subject).toBe('ann');
  });
});

describe('asking whether someone may do a thing', () => {
  it('takes every permission named, on an address they may be at', async () => {
    onPage(await signedIn(['projects.use', 'library.use']), '/projects');
    expect((await requirePermissions(['projects.use', 'library.use']))?.subject).toBe('ann');
    expect(await requirePermissions(['projects.use', 'chat.use'])).toBeNull();
    const session = await getSessionFromCookies();
    expect(can(session, 'library.use')).toBe(true);
    expect(can(session, 'organization.manage')).toBe(false);
    expect(can(null)).toBe(false);
  });

  it('still answers by the two old role names: an operator manages the organization', async () => {
    onPage(await signedIn(['projects.use']), '/projects');
    expect((await checkAccess([ROLE_USER]))?.subject).toBe('ann');
    expect(await checkAccess([ROLE_OPERATOR])).toBeNull();
    onPage(await signedIn(['organization.manage']), '/admin');
    expect((await checkAccess([ROLE_OPERATOR]))?.subject).toBe('ann');
  });
});
