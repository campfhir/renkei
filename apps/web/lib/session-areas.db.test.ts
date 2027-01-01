/**
 * @jest-environment node
 *
 * A session where its person may be: the two ways a guard reaches a
 * session turn away someone whose areas are listed from an address
 * outside them, as they turn away no session at all, and never ask
 * someone who has every area.
 */

jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn() }));

import { NextRequest } from 'next/server';
import { useTestDataStore } from '@renkei/db/testing';
import {
  createSession,
  getSessionAnywhere,
  getSessionForArea,
  getSessionFromCookies,
  getSessionFromRequest,
} from './session';

const mocks = jest.requireMock<{ cookies: jest.Mock; headers: jest.Mock }>('next/headers');

useTestDataStore();

async function signedIn(areas: string[] | null): Promise<string> {
  const session = await createSession('ann', ['renkei-user'], 3600, areas);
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
  it('is there anywhere for someone with every area', async () => {
    const id = await signedIn(null);
    expect((await asked(id, '/api/chat/chats'))?.subject).toBe('ann');
    expect((await asked(id, '/api/something-new'))?.areas).toBeNull();
  });

  it('is there in the person’s areas and their own account, and nowhere else', async () => {
    const id = await signedIn(['projects']);
    expect((await asked(id, '/api/projects/1'))?.subject).toBe('ann');
    expect((await asked(id, '/api/preferences'))?.subject).toBe('ann');
    expect(await asked(id, '/api/chat/chats')).toBeNull();
    expect(await asked(id, '/api/admin/access/bob')).toBeNull();
    expect(await asked(id, '/api/mcp/oauth/authorize')).toBeNull();
  });
});

describe('a page’s session', () => {
  it('is read off the address the proxy gave, for someone whose areas are listed', async () => {
    const id = await signedIn(['projects']);
    onPage(id, '/projects/1?tab=board');
    expect((await getSessionFromCookies())?.subject).toBe('ann');
    onPage(id, '/library');
    expect(await getSessionFromCookies()).toBeNull();
  });

  it('is refused when no address came with the request', async () => {
    const id = await signedIn(['projects']);
    onPage(id, null);
    expect(await getSessionFromCookies()).toBeNull();
  });

  it('does not read the address at all for someone with every area', async () => {
    const id = await signedIn(null);
    onPage(id, null);
    mocks.headers.mockClear();
    expect((await getSessionFromCookies())?.subject).toBe('ann');
    expect(mocks.headers).not.toHaveBeenCalled();
  });

  it('is still known to the layout, to send them to a page of theirs', async () => {
    const id = await signedIn(['projects']);
    onPage(id, '/library');
    expect((await getSessionAnywhere())?.areas).toEqual(['projects']);
  });
});

describe('a server action’s session', () => {
  it('goes by the area the action names, whatever page it was posted to', async () => {
    const id = await signedIn(['projects']);
    onPage(id, '/projects');
    expect(await getSessionForArea('library')).toBeNull();
    expect((await getSessionForArea('projects'))?.subject).toBe('ann');
  });

  it('is there for someone with every area', async () => {
    onPage(await signedIn(null), '/projects');
    expect((await getSessionForArea('library'))?.subject).toBe('ann');
  });
});
