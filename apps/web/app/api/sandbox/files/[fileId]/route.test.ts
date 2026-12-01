/**
 * GET /api/sandbox/files/[fileId] — where a card's "Open the document" link
 * goes: the signed-in person's own staged file, as text a browser shows but
 * never runs.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));
jest.mock('@renkei/sandbox-client', () => ({
  ...jest.requireActual('@renkei/sandbox-client'),
  sbReadFile: jest.fn(),
}));

import { NextRequest } from 'next/server';
import { GET } from './route';

const { getSessionFromRequest } = jest.requireMock<{ getSessionFromRequest: jest.Mock }>(
  '@/lib/session'
);
const { sbReadFile } = jest.requireMock<{ sbReadFile: jest.Mock }>('@renkei/sandbox-client');

const XML = '<channel><id>c1</id><name>ADT In</name></channel>';

const open = (query = '') =>
  GET(new NextRequest(`https://renkei.example/api/sandbox/files/f1${query}`), {
    params: Promise.resolve({ fileId: 'f1' }),
  });

beforeEach(() => {
  jest.clearAllMocks();
  getSessionFromRequest.mockResolvedValue({ subject: 'auth0|ada' });
  sbReadFile.mockResolvedValue({
    ok: true,
    val: { filename: 'ADT In.xml', contentType: 'application/xml', bytes: Buffer.from(XML) },
  });
});

describe('opening a staged file', () => {
  it('answers the file to the person it was staged for, in the scratch space the link names', async () => {
    const response = await open('?scope=chat%3Ac1');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(XML);
    expect(sbReadFile).toHaveBeenCalledWith({ subject: 'auth0|ada', scope: 'chat:c1' }, 'f1');
  });

  it('reads an agent’s file under the person, on the instance the agent is served by', async () => {
    await open('?scope=chat%3Ac1&agent=a-1');
    expect(sbReadFile).toHaveBeenCalledWith(
      { subject: 'auth0|ada', scope: 'chat:c1', route: 'agent:a-1' },
      'f1'
    );
  });

  it('serves it as plain text the browser may neither sniff nor run, named as the file is', async () => {
    const response = await open();
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-disposition')).toBe(
      "inline; filename*=UTF-8''ADT%20In.xml"
    );
  });

  it('answers nobody who is not signed in, and reads nothing', async () => {
    getSessionFromRequest.mockResolvedValue(null);
    expect((await open()).status).toBe(401);
    expect(sbReadFile).not.toHaveBeenCalled();
  });

  it('refuses a link whose scope is not one, and reads nothing', async () => {
    expect((await open('?scope=everyone')).status).toBe(400);
    expect(sbReadFile).not.toHaveBeenCalled();
  });

  it('says a file that expired is gone', async () => {
    sbReadFile.mockResolvedValue({
      ok: false,
      err: { kind: 'op', type: 'not_found', status: 404 },
    });
    const response = await open();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe(
      'That file is no longer in your scratch space; staged files expire.'
    );
  });
});
