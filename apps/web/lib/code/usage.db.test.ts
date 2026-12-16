import { randomUUID } from 'node:crypto';
import { closeDataStore, getDataStore } from '@renkei/db';
import { loadCodeSpaceUsage } from './usage';

const maybe = process.env.DATABASE_URL ? describe : describe.skip;

maybe('loadCodeSpaceUsage', () => {
  const suiteId = randomUUID();
  const subject = `owner-${suiteId.slice(0, 8)}`;
  let spaceId = '';
  let otherSpaceId = '';
  let chatA = '';
  let chatB = '';
  let chatOutside = '';

  const turn = async (chatId: string, inputTokens: number, outputTokens: number) => {
    const store = getDataStore().chatThreads;
    const turnId = await store.createTurn({
      chatId,
      kind: 'reply',
      llmModelId: null,
      thinkingBudget: null,
      runner: null,
    });
    await store.finishTurn(turnId, {
      status: 'completed',
      error: null,
      iterations: 1,
      inputTokens,
      outputTokens,
    });
  };

  const codeSpace = () =>
    getDataStore().spaces.create({
      ownerSubject: subject,
      name: 'p',
      description: null,
      toolConfig: null,
      repo: { provider: 'github', fullName: `acme/${suiteId}`, branch: null },
    });

  const chatIn = (spaceFk: string) =>
    getDataStore().chats.create({
      ownerSubject: subject,
      spaceId: spaceFk,
      llmModelId: null,
      toolConfig: null,
      thinkingEnabled: false,
      autoMode: false,
    });

  beforeAll(async () => {
    spaceId = await codeSpace();
    otherSpaceId = await codeSpace();
    chatA = await chatIn(spaceId);
    chatB = await chatIn(spaceId);
    chatOutside = await chatIn(otherSpaceId);
    // why: chat A's second turn has a total that also carries what its
    // sub-agents cost (turn-runner.ts folds code_delegate usage into the same
    // total before this row is written).
    await turn(chatA, 1_000, 200);
    await turn(chatA, 5_000, 900);

    await turn(chatB, 300, 50);
    // invariant: a chat in a different space is never counted here.
    await turn(chatOutside, 10_000, 10_000);
  });

  afterAll(async () => {
    const store = getDataStore();
    for (const chatId of [chatA, chatB, chatOutside]) await store.chats.delete(subject, chatId);
    for (const id of [spaceId, otherSpaceId]) await store.spaces.delete(subject, id);
    await closeDataStore();
  });
  it('sums every turn per chat, and the space total across every chat', async () => {
    const usage = await loadCodeSpaceUsage(spaceId);
    expect(usage.byChat[chatA]).toEqual({ inputTokens: 6_000, outputTokens: 1_100 });
    expect(usage.byChat[chatB]).toEqual({ inputTokens: 300, outputTokens: 50 });
    expect(usage.byChat[chatOutside]).toBeUndefined();
    expect(usage.total).toEqual({ inputTokens: 6_300, outputTokens: 1_150 });
  });

  it('answers empty for a space with no turns', async () => {
    const empty = await loadCodeSpaceUsage(randomUUID());
    expect(empty).toEqual({ total: { inputTokens: 0, outputTokens: 0 }, byChat: {} });
  });
});
