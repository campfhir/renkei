/**
 * The pass that ends a watch past its week, on a test database with the
 * host's read and the chat's key faked: a pull request that is over ends
 * its watch without a word; one still open, or unreadable, ends it with a
 * note in the chat and no turn; a watch with time left is not touched.
 */

jest.mock('./pr-snapshot', () => ({ readPrSnapshot: jest.fn() }));
jest.mock('@/lib/chat/chat-keys', () => ({
  chatCipherById: jest.fn(async () =>
    jest.requireActual('@/lib/chat/content-crypto').resourceCipher({
      id: '00000000-0000-4000-8000-00000000c1fe',
      key: Buffer.alloc(32, 7),
    })
  ),
}));

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { openBlocks, resourceCipher } from '@/lib/chat/content-crypto';
import { endExpiredPrWatches, expiryNoteText } from './pr-expiry';

const { readPrSnapshot } = jest.requireMock<{ readPrSnapshot: jest.Mock }>('./pr-snapshot');

const cipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});
const ANN = 'ann';
let PROJECT = '';
const NOW = new Date('2026-12-10T12:00:00.000Z');
const PAST = new Date('2026-12-10T11:00:00.000Z');
const LATER = new Date('2026-12-12T12:00:00.000Z');

useTestDataStore();

beforeEach(async () => {
  jest.clearAllMocks();
  readPrSnapshot.mockResolvedValue({ ok: true, pr: { state: 'open' } });
  // The code project the chats and the watches belong to.
  PROJECT = await getDataStore().chatProjects.create({
    ownerSubject: ANN,
    name: 'Site',
    description: null,
    toolConfig: null,
  });
});

function chatOf(owner: string): Promise<string> {
  return getDataStore().chats.create({
    ownerSubject: owner,
    projectId: PROJECT,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
  });
}

const keyOf = (prNumber: number, provider = GITHUB) => ({
  provider,
  repoFullName: 'acme/site',
  prNumber,
  subscriberSubject: ANN,
});

async function watch(chatId: string | null, prNumber: number, expiresAt: Date, provider = GITHUB) {
  await getDataStore().codeProjects.savePrSubscription({
    ...keyOf(prNumber, provider),
    projectId: PROJECT,
    chatId,
    watchPipelines: true,
    watchReviews: false,
    wakeChat: true,
    autoMerge: false,
    instructionSealed: null,
    expiresAt,
    sourceBranch: null,
  });
}

/** The notes in the chat, opened. */
async function notesIn(chatId: string): Promise<string[]> {
  const rows = await getDataStore().chatThreads.listMessages(chatId);
  return rows
    .filter((row) => row.kind === 'note')
    .map((row) =>
      openBlocks(row.content, cipher)
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('')
    );
}

describe('endExpiredPrWatches', () => {
  it('ends a watch past its week with the pull request still open, and says so in the chat', async () => {
    const chatId = await chatOf(ANN);
    await watch(chatId, 42, PAST);

    expect(await endExpiredPrWatches(NOW)).toBe(1);

    expect(await getDataStore().codeProjects.getActivePrSubscription(keyOf(42))).toBeNull();
    expect(await notesIn(chatId)).toEqual([
      'Stopped watching pull request #42 (acme/site): nothing arrived for it in a week. Ask here to watch it again.',
    ]);
    // Ended once: a second pass finds nothing.
    expect(await endExpiredPrWatches(NOW)).toBe(0);
    expect(await notesIn(chatId)).toHaveLength(1);
  });

  it('ends the watch of a pull request that is merged or closed without a word', async () => {
    const chatId = await chatOf(ANN);
    await watch(chatId, 42, PAST);
    readPrSnapshot.mockResolvedValue({ ok: true, pr: { state: 'merged' } });

    expect(await endExpiredPrWatches(NOW)).toBe(1);

    expect(await getDataStore().codeProjects.getActivePrSubscription(keyOf(42))).toBeNull();
    expect(await notesIn(chatId)).toEqual([]);
  });

  it('takes a pull request the host would not show as still open: the chat is told', async () => {
    const chatId = await chatOf(ANN);
    await watch(chatId, 42, PAST);
    readPrSnapshot.mockResolvedValue({ ok: false, error: 'GitHub is not connected.' });

    expect(await endExpiredPrWatches(NOW)).toBe(1);
    expect(await notesIn(chatId)).toHaveLength(1);
  });

  it('leaves a watch with time left alone', async () => {
    const chatId = await chatOf(ANN);
    await watch(chatId, 42, LATER);

    expect(await endExpiredPrWatches(NOW)).toBe(0);

    expect(await getDataStore().codeProjects.getActivePrSubscription(keyOf(42))).not.toBeNull();
    expect(readPrSnapshot).not.toHaveBeenCalled();
  });

  it('ends a watch with no chat left to tell', async () => {
    await watch(null, 42, PAST);
    expect(await endExpiredPrWatches(NOW)).toBe(1);
    expect(await getDataStore().codeProjects.getActivePrSubscription(keyOf(42))).toBeNull();
  });
});

describe('expiryNoteText', () => {
  it('names the repository webhook on Bitbucket, where a missing one is why nothing arrives', () => {
    const note = expiryNoteText({
      provider: ATLASSIAN_BITBUCKET,
      repoFullName: 'acme/site',
      prNumber: 7,
    });
    expect(note).toContain('Stopped watching pull request #7 (acme/site)');
    expect(note).toContain('Code projects → Targets');
    expect(
      expiryNoteText({ provider: GITHUB, repoFullName: 'acme/site', prNumber: 7 })
    ).not.toContain('webhook');
  });
});
