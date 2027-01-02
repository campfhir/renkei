/* eslint-disable @typescript-eslint/consistent-type-assertions -- a fake model, a pass-through cipher and message rows with only what the suggestions read */
/**
 * A chat's suggested prompts against a real database: a set is written
 * after the last reply, kept for the next look, written anew once the chat
 * has moved on, and never asked for while the person has the last word.
 */

// The ceiling a person's roles put on projects and spaces is its own test (lib/ceilings.db.test.ts).
jest.mock('@/lib/held', () => ({ heldBy: async () => ['*'] }));

import { randomUUID } from 'node:crypto';
import { ok } from '@campfhir/safe-functions/helpers';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import type { ResolvedLlm } from '@renkei/agent-llm';
import type { ContentCipher } from './content-crypto';
import type { StoredMessage } from './messages';
import {
  chatSuggestions,
  cleanSuggestions,
  conversationTail,
  keptSuggestions,
} from './suggested-prompts';

useTestDataStore({ per: 'file' });

const subject = `suggest-${randomUUID().slice(0, 8)}`;

const cipher = {
  keyId: null,
  unavailable: null,
  seal: (text: string) => ok(`sealed:${text}`),
  open: (stored: string) => stored.replace(/^sealed:/, ''),
} as unknown as ContentCipher;

const said = (seq: number, role: 'user' | 'assistant', text: string, status = 'complete') =>
  ({
    id: `message-${seq}`,
    seq,
    role,
    kind: role === 'user' ? 'prompt' : 'assistant',
    status,
    blocks: [{ type: 'text', text }],
  }) as unknown as StoredMessage;

const newChat = () =>
  getDataStore().chats.create({
    ownerSubject: subject,
    spaceId: null,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
  });

/** A model that suggests `prompts`, and counts its calls. */
const modelSuggesting = (prompts: unknown) => {
  const complete = jest.fn(async () =>
    ok({
      usage: { inputTokens: 300, outputTokens: 20 },
      content: [
        { type: 'tool_use' as const, id: 'toolu_1', name: 'suggest_prompts', input: { prompts } },
      ],
    })
  );
  const llm = {
    provider: { complete },
    providerName: 'stub',
    model: 'stub-1',
  } as unknown as ResolvedLlm;
  return { llm: async () => llm, complete };
};

const talk = [
  said(1, 'user', 'What changed in the Q3 budget?'),
  said(2, 'assistant', 'Travel went up 12% and hiring was frozen.'),
];

describe('a chat’s suggested prompts', () => {
  it('are written after the last reply, and kept: a second look asks no model', async () => {
    const chatId = await newChat();
    const { llm, complete } = modelSuggesting(['Why did travel go up?', 'Who froze hiring?']);

    const first = await chatSuggestions({ subject, chatId, messages: talk, cipher, llm });
    const again = await chatSuggestions({ subject, chatId, messages: talk, cipher, llm });

    expect(first).toEqual(['Why did travel go up?', 'Who froze hiring?']);
    expect(again).toEqual(first);
    expect(complete).toHaveBeenCalledTimes(1);
    // Stored sealed, beside the reply it follows.
    const stored = await getDataStore().chatThreads.getSuggestions(chatId);
    expect(stored?.afterSeq).toBe(2);
    expect(stored?.sealed.startsWith('sealed:')).toBe(true);
  });

  it('come with the chat’s page once written, and not before', async () => {
    const chatId = await newChat();
    const { llm } = modelSuggesting(['Why did travel go up?']);

    expect(await keptSuggestions({ chatId, messages: talk, cipher })).toBeNull();
    await chatSuggestions({ subject, chatId, messages: talk, cipher, llm });

    expect(await keptSuggestions({ chatId, messages: talk, cipher })).toEqual([
      'Why did travel go up?',
    ]);
    const movedOn = [...talk, said(3, 'user', 'Thanks'), said(4, 'assistant', 'Anything else?')];
    expect(await keptSuggestions({ chatId, messages: movedOn, cipher })).toBeNull();
  });

  it('are asked of the model once when the chat is opened again while they are being written', async () => {
    const chatId = await newChat();
    const { llm, complete } = modelSuggesting(['Why did travel go up?']);
    const ask = () => chatSuggestions({ subject, chatId, messages: talk, cipher, llm });

    expect(await Promise.all([ask(), ask()])).toEqual([
      ['Why did travel go up?'],
      ['Why did travel go up?'],
    ]);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('are written anew once the chat has moved on', async () => {
    const chatId = await newChat();
    const before = modelSuggesting(['Why did travel go up?']);
    await chatSuggestions({ subject, chatId, messages: talk, cipher, llm: before.llm });

    const after = modelSuggesting(['Draft a note to finance']);
    const later = [...talk, said(3, 'user', 'Thanks'), said(4, 'assistant', 'Anything else?')];
    const prompts = await chatSuggestions({
      subject,
      chatId,
      messages: later,
      cipher,
      llm: after.llm,
    });

    expect(prompts).toEqual(['Draft a note to finance']);
    expect((await getDataStore().chatThreads.getSuggestions(chatId))?.afterSeq).toBe(4);
  });

  it('are not asked for while the person has the last word, or a reply is still being written', async () => {
    const chatId = await newChat();
    const { llm, complete } = modelSuggesting(['Anything']);
    const waiting = [...talk, said(3, 'user', 'And marketing?')];
    const streaming = [...waiting, said(4, 'assistant', 'Marketing', 'streaming')];

    expect(await chatSuggestions({ subject, chatId, messages: [], cipher, llm })).toEqual([]);
    expect(await chatSuggestions({ subject, chatId, messages: waiting, cipher, llm })).toEqual([]);
    expect(await chatSuggestions({ subject, chatId, messages: streaming, cipher, llm })).toEqual(
      []
    );
    expect(complete).not.toHaveBeenCalled();
  });

  it('a model with nothing to suggest is not asked again for the same reply', async () => {
    const chatId = await newChat();
    const { llm, complete } = modelSuggesting([]);
    await chatSuggestions({ subject, chatId, messages: talk, cipher, llm });
    expect(await chatSuggestions({ subject, chatId, messages: talk, cipher, llm })).toEqual([]);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('go on the ledger as suggestions, which count against nobody’s limit', async () => {
    const chatId = await newChat();
    const ledger = jest.spyOn(getDataStore().usage, 'recordLlmCall');
    const { llm } = modelSuggesting(['Why did travel go up?']);
    await chatSuggestions({ subject, chatId, messages: talk, cipher, llm });
    expect(ledger).toHaveBeenCalledWith(
      expect.objectContaining({ subject, chatId, purpose: 'suggestions', inputTokens: 300 })
    );
    ledger.mockRestore();
  });
});

describe('what the model gave, made fit to show', () => {
  it('keeps at most three one-line prompts, without blanks, repeats or anything too long', () => {
    expect(
      cleanSuggestions([' One\n line ', '', 'one line', 7, 'x'.repeat(121), 'Two', 'Three', 'Four'])
    ).toEqual(['One line', 'Two', 'Three']);
    expect(cleanSuggestions('not a list')).toEqual([]);
  });

  it('the model reads who said what, without tool traffic', () => {
    const rows = [
      ...talk,
      { ...said(3, 'user', 'ignored'), kind: 'tool_results' } as StoredMessage,
    ];
    expect(conversationTail(rows)).toBe(
      'Person: What changed in the Q3 budget?\n\nAssistant: Travel went up 12% and hiring was frozen.'
    );
  });
});
