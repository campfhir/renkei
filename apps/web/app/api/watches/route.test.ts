/**
 * The Sources tab's two calls on the watch routes: the one read that lists
 * every provider's sources, and taking up again a source the person
 * stopped, and removing one from the person's knowledge. Rows are written the way the app writes them (upsertWatch,
 * disableWatch), on the memory store.
 */

jest.mock('@/lib/session', () => ({
  getSessionFromRequest: jest.fn(async () => ({ subject: 'subject-1' })),
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));
const resolveAtlassianUserAccess = jest.fn();
jest.mock('@/lib/atlassian-user-access', () => ({
  resolveAtlassianUserAccess: (...args: unknown[]) => resolveAtlassianUserAccess(...args),
}));

const deleteChunksByMetadata = jest.fn();
jest.mock('@renkei/knowledge', () => ({
  deleteChunksByMetadata: (...args: unknown[]) => deleteChunksByMetadata(...args),
}));
const discardPending = jest.fn();
jest.mock('@renkei/queue', () => ({
  embeddingJobsQueue: () => ({ purger: { discardPending } }),
}));

import { NextRequest } from 'next/server';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { disableWatch, upsertWatch } from '@/lib/mcp-tools/content-watches';
import { DELETE, GET, POST } from './route';

const OWNER = { subject: 'subject-1', accountId: 'acct-old' };

function get(query = ''): Promise<Response> {
  return GET(new NextRequest(`https://renkei.example.com/api/watches${query}`));
}

function post(body: Record<string, unknown>): Promise<Response> {
  return POST(
    new NextRequest('https://renkei.example.com/api/watches', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
}

function remove(query: string): Promise<Response> {
  return DELETE(
    new NextRequest(`https://renkei.example.com/api/watches${query}&remove=1`, { method: 'DELETE' })
  );
}

beforeEach(() => {
  registerDataStore(createMemoryDataStore());
  deleteChunksByMetadata.mockReset();
  deleteChunksByMetadata.mockResolvedValue({ ok: true, val: 12 });
  discardPending.mockReset();
  discardPending.mockResolvedValue({ ok: true, val: 3 });
  resolveAtlassianUserAccess.mockReset();
  resolveAtlassianUserAccess.mockResolvedValue({ accountId: 'acct-new', cloudId: 'cloud-1' });
});

afterEach(() => resetDataStore());

describe('GET /api/watches', () => {
  it('lists every provider’s sources in one answer, each naming its provider', async () => {
    await upsertWatch(OWNER, 'jira', 'project', 'ENG', 'Engineering');
    await upsertWatch(OWNER, 'confluence', 'space', '98311', 'Handbook');
    await upsertWatch(
      { ...OWNER, subject: 'someone-else' },
      'jira',
      'project',
      'OPS',
      'Operations'
    );

    const body = await (await get()).json();
    expect(
      body.watches.map((watch: { provider: string; scopeKey: string }) => [
        watch.provider,
        watch.scopeKey,
      ])
    ).toEqual([
      ['jira', 'ENG'],
      ['confluence', '98311'],
    ]);
  });

  it('still answers one provider’s when asked for it', async () => {
    await upsertWatch(OWNER, 'jira', 'project', 'ENG', 'Engineering');
    await upsertWatch(OWNER, 'confluence', 'space', '98311', 'Handbook');
    const body = await (await get('?provider=confluence')).json();
    expect(body.watches).toHaveLength(1);
    expect((await get('?provider=zoom')).status).toBe(400);
  });
});

describe('POST /api/watches { resume }', () => {
  it('takes a stopped source up again, its name kept, without asking the vendor about it', async () => {
    await upsertWatch(OWNER, 'jira', 'project', 'ENG', 'Engineering');
    await disableWatch(OWNER, 'jira', 'project', 'ENG');

    const response = await post({ provider: 'jira', scopeKey: 'ENG', resume: true });
    expect(response.status).toBe(200);
    const [watch] = (await (await get()).json()).watches;
    expect(watch).toMatchObject({ scopeKey: 'ENG', scopeLabel: 'Engineering', enabled: true });
  });

  it('refuses a source the person never had, or has not stopped', async () => {
    expect((await post({ provider: 'jira', scopeKey: 'ENG', resume: true })).status).toBe(404);
    await upsertWatch(OWNER, 'jira', 'project', 'ENG', 'Engineering');
    expect((await post({ provider: 'jira', scopeKey: 'ENG', resume: true })).status).toBe(404);
  });

  it('leaves it stopped when the person’s connection is gone, and says why', async () => {
    await upsertWatch(OWNER, 'jira', 'project', 'ENG', 'Engineering');
    await disableWatch(OWNER, 'jira', 'project', 'ENG');
    resolveAtlassianUserAccess.mockResolvedValue('Connect Jira first.');

    const response = await post({ provider: 'jira', scopeKey: 'ENG', resume: true });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('Connect Jira first.');
    const [watch] = (await (await get()).json()).watches;
    expect(watch.enabled).toBe(false);
  });
});

describe('DELETE /api/watches?remove=1', () => {
  const OTHER = { ...OWNER, subject: 'someone-else' };

  it('takes the source off the person’s list; with nobody left, Renkei’s copy and queued work go too', async () => {
    await upsertWatch(OWNER, 'jira', 'project', 'ENG', 'Engineering');

    const response = await remove('?provider=jira&scopeKey=ENG');
    expect(await response.json()).toEqual({ found: true });
    expect((await (await get()).json()).watches).toEqual([]);
    expect(deleteChunksByMetadata).toHaveBeenCalledWith('jira', 'projectKey', 'ENG');
    expect(discardPending).toHaveBeenCalledWith('ingest.object', [
      { path: ['provider'], value: 'jira' },
      { path: ['metadata', 'projectKey'], value: 'ENG' },
    ]);
  });

  it('keeps Renkei’s copy while someone else has the source, and answers the same', async () => {
    await upsertWatch(OWNER, 'jira', 'project', 'ENG', 'Engineering');
    await upsertWatch(OTHER, 'jira', 'project', 'ENG', 'Engineering');

    const response = await remove('?provider=jira&scopeKey=ENG');
    // Nothing in the answer says whether anyone else has it.
    expect(await response.json()).toEqual({ found: true });
    expect(deleteChunksByMetadata).not.toHaveBeenCalled();
    expect(discardPending).not.toHaveBeenCalled();
  });

  it('a stopped source someone else still has counts as theirs: the copy stays', async () => {
    await upsertWatch(OWNER, 'jira', 'project', 'ENG', 'Engineering');
    await upsertWatch(OTHER, 'jira', 'project', 'ENG', 'Engineering');
    await disableWatch(OTHER, 'jira', 'project', 'ENG');

    await remove('?provider=jira&scopeKey=ENG');
    expect(deleteChunksByMetadata).not.toHaveBeenCalled();
  });

  it('removes nothing for a source the person does not have, even one others do', async () => {
    await upsertWatch(OTHER, 'jira', 'project', 'ENG', 'Engineering');

    const response = await remove('?provider=jira&scopeKey=ENG');
    expect(await response.json()).toEqual({ found: false });
    expect(deleteChunksByMetadata).not.toHaveBeenCalled();
  });

  it('a copy that could not be cleared still leaves the source removed', async () => {
    await upsertWatch(OWNER, 'sharepoint', 'drive', 'drive-1', 'Site / Docs');
    deleteChunksByMetadata.mockResolvedValue({
      ok: false,
      err: { type: 'database', message: 'down' },
    });

    const response = await remove('?provider=sharepoint&scopeKey=drive-1');
    expect(await response.json()).toEqual({ found: true });
    expect((await (await get()).json()).watches).toEqual([]);
  });
});
