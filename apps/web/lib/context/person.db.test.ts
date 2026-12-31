/* eslint-disable @typescript-eslint/consistent-type-assertions -- a fake model and a bare context for tools that read only the subject and where the chat is */
/**
 * What a person has told Renkei about themselves, against a real database
 * and the in-process delegate: kept sealed, read back as written, carried
 * by the prompt as written when short and as its shorter version when
 * long, until the document changes; and the one ask to say something about
 * themselves, on their third prompt.
 */

import { randomUUID } from 'node:crypto';
import { ok } from '@campfhir/safe-functions/helpers';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import type { ResolvedLlm } from '@renkei/agent-llm';
import {
  aboutPersonForPrompt,
  readPersonContext,
  writeCondensedPersonContext,
} from '@renkei/agents/person-context';
import { useTestDelegate } from '@/lib/test-support/delegate';
import { createLocalToolSet, type LocalToolContext } from '@/lib/chat/local-tools';
import { myContextTools } from '@/lib/chat/platform-tools/my-context';
import { condenseContext } from './condense';
import { aboutSurveyOffered, claimAboutSurvey, dismissAboutSurvey, saveMyContext } from './person';
import { GET_MY_CONTEXT_TOOL, SET_MY_CONTEXT_TOOL } from './tool-names';

useTestDataStore({ per: 'file' });

const SHORT = '# Role\nI run finance operations.\n\n# Answers\nBrief, with the numbers first.';
const LONG = `# Role\nI run finance operations.\n\n${'I close the books each month. '.repeat(80)}`;

describe('what a person told Renkei about themselves', () => {
  const delegate = useTestDelegate();
  const person = () => `about-${randomUUID().slice(0, 8)}`;
  /** Runs what was put off until after the response, when the test says so. */
  const deferred = () => {
    const tasks: (() => Promise<void>)[] = [];
    return { defer: (task: () => Promise<void>) => void tasks.push(task), tasks };
  };
  const modelAnswering = (text: string) => {
    const complete = jest.fn(async () =>
      ok({
        usage: { inputTokens: 900, outputTokens: 60 },
        content: [{ type: 'text' as const, text }],
      })
    );
    return {
      llm: {
        provider: { complete },
        providerName: 'stub',
        model: 'stub-1',
      } as unknown as ResolvedLlm,
      complete,
    };
  };

  it('is kept sealed and read back as written', async () => {
    const subject = person();
    await delegate.enroll(subject);
    const { defer, tasks } = deferred();

    const saved = await saveMyContext(subject, `  ${SHORT}\r\n`, defer);

    expect(saved).toEqual({ markdown: SHORT, version: 1 });
    expect((await readPersonContext(subject)).markdown).toBe(SHORT);
    const row = await getDataStore().personContext.get(subject);
    expect(row?.content).not.toContain('finance');
    // Short enough to be carried as written: no shorter version is asked for.
    expect(tasks).toHaveLength(0);
    expect(await aboutPersonForPrompt(subject)).toBe(SHORT);
  });

  it('a long document is carried by its shorter version, until the document changes', async () => {
    const subject = person();
    await delegate.enroll(subject);
    const { defer, tasks } = deferred();
    const saved = await saveMyContext(subject, LONG, defer);
    if (!saved) throw new Error('not saved');
    // The shorter version is written after the answer has gone back.
    expect(tasks).toHaveLength(1);
    // Until it is, the prompt carries the opening of the document.
    expect(await aboutPersonForPrompt(subject)).toContain('I run finance operations.');

    const { llm } = modelAnswering('Runs finance ops; closes the books monthly.');
    const condensed = await condenseContext({
      markdown: saved.markdown,
      ledger: { purpose: 'user_context', subject },
      llm,
    });
    expect(await writeCondensedPersonContext(subject, saved.version, condensed ?? '')).toBe(true);
    expect(await aboutPersonForPrompt(subject)).toBe('Runs finance ops; closes the books monthly.');
    // The page still shows what they wrote.
    expect((await readPersonContext(subject)).markdown).toBe(saved.markdown);

    await saveMyContext(subject, `${LONG}\nAlso payroll.`, defer);
    expect(await aboutPersonForPrompt(subject)).not.toBe(
      'Runs finance ops; closes the books monthly.'
    );
    // A shorter version written from the old document is not kept over the new one.
    expect(await writeCondensedPersonContext(subject, saved.version, 'stale')).toBe(false);
  });

  it('the shortening is on the ledger as the person’s, under user_context', async () => {
    const subject = person();
    const ledger = jest.spyOn(getDataStore().usage, 'recordLlmCall');
    const { llm } = modelAnswering('Short.');
    await condenseContext({ markdown: LONG, ledger: { purpose: 'user_context', subject }, llm });
    expect(ledger).toHaveBeenCalledWith(
      expect.objectContaining({ subject, purpose: 'user_context', inputTokens: 900 })
    );
    ledger.mockRestore();
  });

  it('an emptied document is cleared, and nothing is carried', async () => {
    const subject = person();
    await delegate.enroll(subject);
    await saveMyContext(subject, SHORT, () => {});
    expect(await saveMyContext(subject, '   ', () => {})).toEqual({ markdown: '', version: 2 });
    expect(await aboutPersonForPrompt(subject)).toBeNull();
  });

  it('someone who has said nothing is asked on their third prompt, and the offer stands until they take it up or say not now', async () => {
    const subject = person();
    const asked = [];
    for (let prompt = 1; prompt <= 5; prompt += 1) asked.push(await claimAboutSurvey(subject));
    expect(asked).toEqual([false, false, true, true, true]);
  });

  it('"not now" is asked again on the 30th, 90th and 240th prompt, and never after', async () => {
    const subject = person();
    const askedOn: number[] = [];
    for (let prompt = 1; prompt <= 260; prompt += 1) {
      if (await claimAboutSurvey(subject)) {
        askedOn.push(prompt);
        await dismissAboutSurvey(subject);
      }
    }
    expect(askedOn).toEqual([3, 30, 90, 240]);
    expect(await aboutSurveyOffered(subject)).toBe(false);
  });

  it('a "not now" given late waits for the next count still ahead', async () => {
    const subject = person();
    for (let prompt = 1; prompt <= 40; prompt += 1) await claimAboutSurvey(subject);
    await dismissAboutSurvey(subject);
    const askedOn: number[] = [];
    for (let prompt = 41; prompt <= 95; prompt += 1) {
      if (await claimAboutSurvey(subject)) askedOn.push(prompt);
    }
    expect(askedOn[0]).toBe(90);
  });

  it('someone who already wrote their document is never asked', async () => {
    const subject = person();
    await delegate.enroll(subject);
    await saveMyContext(subject, SHORT, () => {});
    const asked = [];
    for (let prompt = 1; prompt <= 4; prompt += 1) asked.push(await claimAboutSurvey(subject));
    expect(asked).toEqual([false, false, false, false]);
  });

  describe('from a chat', () => {
    const tools = createLocalToolSet(myContextTools());
    const inChat = (subject: string, where: Partial<LocalToolContext> = {}) =>
      ({
        subject,
        chatId: randomUUID(),
        spaceId: null,
        temporary: false,
        ...where,
      }) as LocalToolContext;
    const said = (result: { content: { text?: string }[] }) => result.content[0]?.text ?? '';

    it('the model saves the whole document and reads it back', async () => {
      const subject = person();
      await delegate.enroll(subject);
      const set = await tools.run(SET_MY_CONTEXT_TOOL, { markdown: SHORT }, inChat(subject));
      expect(set.isError).toBeFalsy();
      const got = await tools.run(GET_MY_CONTEXT_TOOL, {}, inChat(subject));
      expect(said(got)).toContain('Brief, with the numbers first.');
    });

    it('setting asks the person first; reading does not', () => {
      const byName = new Map(myContextTools().map((tool) => [tool.def.name, tool]));
      expect(byName.get(GET_MY_CONTEXT_TOOL)?.readOnly).toBe(true);
      expect(byName.get(SET_MY_CONTEXT_TOOL)?.readOnly).toBeFalsy();
    });

    it('neither works in a space’s chat or a temporary one, and nothing is saved', async () => {
      const subject = person();
      await delegate.enroll(subject);
      for (const where of [{ spaceId: randomUUID() }, { temporary: true }]) {
        const set = await tools.run(
          SET_MY_CONTEXT_TOOL,
          { markdown: SHORT },
          inChat(subject, where)
        );
        const got = await tools.run(GET_MY_CONTEXT_TOOL, {}, inChat(subject, where));
        expect(set.isError).toBe(true);
        expect(got.isError).toBe(true);
      }
      expect((await readPersonContext(subject)).markdown).toBe('');
    });

    it('an empty document is refused rather than clearing what is there', async () => {
      const subject = person();
      await delegate.enroll(subject);
      await saveMyContext(subject, SHORT, () => {});
      const set = await tools.run(SET_MY_CONTEXT_TOOL, { markdown: '  ' }, inChat(subject));
      expect(set.isError).toBe(true);
      expect((await readPersonContext(subject)).markdown).toBe(SHORT);
    });
  });
});
