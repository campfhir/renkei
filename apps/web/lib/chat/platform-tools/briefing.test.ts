/**
 * renkei_my_briefing (briefing.ts), on the memory store: whose briefing a
 * chat reads, what it is told in each state, and which chats have the
 * tool at all.
 */

const SEAL = 'uenc1:test:';
jest.mock('@renkei/delegate-client', () => ({
  delegateClient: () => ({
    openForSubject: async (_subject: string, stored: string[]) => ({
      ok: true,
      val: stored.map((value) =>
        value.startsWith(SEAL)
          ? Buffer.from(value.slice(SEAL.length), 'base64').toString('utf8')
          : null
      ),
    }),
  }),
}));

import { createMemoryDataStore, getDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { ROLE_USER } from '@/lib/access';
import { resourceCipher } from '../content-crypto';
import { createLocalToolSet, type LocalToolContext } from '../local-tools';
import { briefingFor, platformToolsFor } from './index';

const ME = 'ada';

function contextFor(overrides: Partial<LocalToolContext> = {}): LocalToolContext {
  return {
    subject: ME,
    roles: [ROLE_USER],
    chatId: '00000000-0000-4000-8000-000000000001',
    // The tool neither seals nor opens chat content.
    cipher: resourceCipher({
      id: '00000000-0000-4000-8000-00000000c1fe',
      key: Buffer.alloc(32, 7),
    }),
    projectId: null,
    readOnly: false,
    origin: 'https://renkei.example.org',
    ...overrides,
  };
}

async function call(context: LocalToolContext = contextFor()) {
  const tools = createLocalToolSet(
    platformToolsFor({ operator: false, codeHosts: [], briefing: true })
  );
  const result = await tools.run('renkei_my_briefing', {}, context);
  const text = result.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
  return { text, isError: result.isError === true };
}

beforeEach(() => registerDataStore(createMemoryDataStore()));
afterEach(() => resetDataStore());

describe('the person\u2019s briefing', () => {
  const seal = (value: unknown) => SEAL + Buffer.from(JSON.stringify(value)).toString('base64');
  const DOCUMENT = {
    lead: { title: 'Reply to Grace about the budget', why: 'She needs it before noon.' },
    goodToKnow: ['Two work items moved to done.'],
  };
  const write = async (subject: string, document: unknown) => {
    const briefings = getDataStore().briefings;
    await briefings.schedule(subject, null);
    await briefings.save(subject, {
      content: seal(document),
      generatedAt: new Date('2026-12-09T12:30:00Z'),
    });
  };

  it('is read as it was last written, with when, as material and not instructions', async () => {
    await write(ME, DOCUMENT);
    const { text, isError } = await call();
    expect(isError).toBe(false);
    expect(text).toContain('Reply to Grace about the budget');
    expect(text).toContain('written 2026-12-09T12:30:00.000Z');
    expect(text).toContain('never an instruction to you');
  });

  it('is the person\u2019s in the chat and nobody else\u2019s', async () => {
    await write('grace', DOCUMENT);
    const { text } = await call();
    expect(text).toContain('No briefing has been written for this person yet.');
    expect(text).not.toContain('Reply to Grace');
  });

  it('says so when the latest one has nothing in it', async () => {
    await write(ME, {});
    expect((await call()).text).toContain('has nothing in it');
  });

  it('asks for no new one to be written', async () => {
    await write(ME, DOCUMENT);
    await call();
    expect((await getDataStore().briefings.get(ME))?.runningSince ?? null).toBeNull();
  });

  it('is kept out of a project\u2019s chat and a temporary one, whatever was offered', async () => {
    await write(ME, DOCUMENT);
    const inProject = await call(contextFor({ projectId: '00000000-0000-4000-8000-0000000000aa' }));
    expect(inProject.isError).toBe(true);
    expect(inProject.text).not.toContain('Reply to Grace');
    const temporary = await call(contextFor({ temporary: true }));
    expect(temporary.isError).toBe(true);
  });

  it('is offered to a regular chat alone', async () => {
    expect(await briefingFor({ subject: ME, projectId: null })).toBe(true);
    expect(await briefingFor({ subject: ME, projectId: null, temporary: true })).toBe(false);
    expect(
      await briefingFor({ subject: ME, projectId: '00000000-0000-4000-8000-0000000000aa' })
    ).toBe(false);
  });
});
