/**
 * A stored log line that names a space by id says which one in words: its
 * name, and a code space's repository.
 */

import type { LogAdapter, LogRecord } from '@campfhir/bored-logs';
import { namingSpaces, resetSpaceNames, spaceAttrs } from './space-log-attrs';
import { fakeDataStore, useTestDataStore } from './testing';
import { registerDataStore } from './store/registry';

const NOBODY = '00000000-0000-4000-8000-000000000000';

function sink() {
  const stored: Record<string, unknown>[] = [];
  const adapter: LogAdapter = { write: (record) => void stored.push(record.attrs) };
  return { stored, adapter: namingSpaces(adapter) };
}

const line = (attrs: Record<string, unknown>): LogRecord => ({
  level: 'info',
  message: 'something happened',
  template: 'something happened',
  secureMessage: false,
  attrs,
  timestamp: new Date(),
});

describe('a stored log line', () => {
  const db = useTestDataStore();
  let code: string;
  let chat: string;

  beforeEach(async () => {
    resetSpaceNames();
    code = await db.store.spaces.create({
      ownerSubject: 'ann',
      name: 'The app',
      description: null,
      toolConfig: {},
      repo: { provider: 'github', fullName: 'acme/app', branch: null },
    });
    chat = await db.store.spaces.create({
      ownerSubject: 'ann',
      name: 'Shared research',
      description: null,
      toolConfig: {},
    });
  });

  async function stored(attrs: Record<string, unknown>) {
    const { stored, adapter } = sink();
    void adapter.write(line(attrs));
    await adapter.flush?.();
    return stored[0];
  }

  it('names the space and its repository, by its id or by its sandbox’s scope', async () => {
    const names = { space: 'The app', repo: 'acme/app' };
    expect(await stored({ spaceId: code })).toEqual({ spaceId: code, ...names });
    expect(await stored({ scope: `code-space:${code}` })).toMatchObject(names);
    expect(await stored({ subject: `code-space:${code}` })).toMatchObject(names);
  });

  it('names a chat space, which has no repository', async () => {
    expect(await stored({ spaceId: chat })).toEqual({ spaceId: chat, space: 'Shared research' });
  });

  it('about a chat names the space the chat is in', async () => {
    const chatId = await db.store.chats.create({
      ownerSubject: 'ann',
      spaceId: code,
      llmModelId: null,
      toolConfig: null,
      thinkingEnabled: false,
      autoMode: false,
    });
    expect(await stored({ chatId })).toMatchObject({ space: 'The app', repo: 'acme/app' });
  });

  it('keeps what the call said itself, and is stored as it came when no space is known', async () => {
    expect(await stored({ spaceId: code, repo: 'acme/other' })).toMatchObject({
      space: 'The app',
      repo: 'acme/other',
    });
    expect(await stored({ spaceId: NOBODY })).toEqual({ spaceId: NOBODY });
    expect(await stored({ subject: 'ann' })).toEqual({ subject: 'ann' });
  });

  it('from the browser is left alone: the id in it is only the browser’s word', async () => {
    const attrs = { component: 'client/fetch', spaceId: code };
    expect(await stored(attrs)).toEqual(attrs);
  });

  it('is still stored when the space cannot be read', async () => {
    registerDataStore(
      fakeDataStore({ spaces: { get: () => Promise.reject(new Error('database down')) } })
    );
    expect(await stored({ spaceId: code })).toEqual({ spaceId: code });
    expect(await spaceAttrs(code)).toEqual({});
  });
});
