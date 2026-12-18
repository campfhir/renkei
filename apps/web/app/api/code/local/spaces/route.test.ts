/**
 * Finding the local code space of a folder again (GET
 * /api/code/local/spaces?label=…&root=…), on a test database: the CLI,
 * having lost its own note of which space a folder is, gets the space the
 * person last connected from that folder of that machine, and nothing for
 * another machine, another folder or another person's connection.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { GET } from './route';

const { getSessionFromRequest: mockGetSession } = jest.requireMock<{
  getSessionFromRequest: jest.Mock;
}>('@/lib/session');

const ME = 'member@example.com';
const SOMEONE = 'someone@example.com';
const LAPTOP = 'ann-laptop';
const ROOT = '/home/ann/app';

useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ subject: ME, roles: ['renkei-user'] });
});

function space(name: string, local = true): Promise<string> {
  return getDataStore().spaces.create({
    ownerSubject: ME,
    name,
    description: null,
    toolConfig: null,
    local,
  });
}

/** The CLI connected from the folder at `now`, and went. */
async function connected(spaceId: string, now: Date, subject = ME, label = LAPTOP) {
  const machines = getDataStore().codeMachines;
  const connection = randomUUID();
  const machine = await machines.connect({
    spaceId,
    subject,
    label,
    root: ROOT,
    connection,
    sendsQueue: true,
    now,
  });
  await machines.disconnect(machine.id, connection, now);
}

function find(query: Record<string, string>) {
  return GET(
    new NextRequest(`http://test.local/api/code/local/spaces?${new URLSearchParams(query)}`)
  );
}

describe('GET /api/code/local/spaces?label=&root=', () => {
  it('answers the space the person last connected from that folder of that machine', async () => {
    const older = await space('app');
    const newer = await space('app again');
    await connected(older, new Date('2026-01-01T00:00:00Z'));
    await connected(newer, new Date('2026-02-01T00:00:00Z'));

    const response = await find({ label: LAPTOP, root: ROOT });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ spaceId: newer, name: 'app again' });
  });

  it('answers none for another machine, another folder, or someone else’s connection', async () => {
    const mine = await space('app');
    await connected(mine, new Date('2026-01-01T00:00:00Z'), SOMEONE);
    await connected(mine, new Date('2026-01-01T00:00:00Z'), ME, 'ann-desktop');

    const none = { spaceId: null, name: null };
    expect(await (await find({ label: LAPTOP, root: ROOT })).json()).toEqual(none);
    expect(await (await find({ label: 'ann-desktop', root: '/home/ann' })).json()).toEqual(none);
  });

  it('answers none when the space was deleted', async () => {
    const gone = await space('app');
    await connected(gone, new Date('2026-01-01T00:00:00Z'));
    await getDataStore().spaces.delete(ME, gone);
    expect(await (await find({ label: LAPTOP, root: ROOT })).json()).toEqual({
      spaceId: null,
      name: null,
    });
  });

  it('asks for both the machine and the folder', async () => {
    expect((await find({ root: ROOT })).status).toBe(400);
    expect((await find({ label: LAPTOP })).status).toBe(400);
  });
});
