import type { BotWorkView } from '@/lib/projects/bots';
import {
  askBody,
  initWork,
  looksAgain,
  newestFirst,
  workReducer,
  type WorkAction,
} from './bot-work.model';

const item = (runId: string, phase: BotWorkView['phase']): BotWorkView => ({
  runId,
  agentId: 'writer',
  botName: 'Writer',
  askedBy: 'kat',
  task: 'Draft it',
  phase,
  status: '',
  reply: phase === 'replied' ? 'Here it is' : null,
  runPath: null,
  askedAt: '2026-12-01T10:00:00.000Z',
});

const after = (...actions: WorkAction[]) => actions.reduce(workReducer, initWork());

describe('asking the bot from a deliverable', () => {
  it('Ask is off until something is typed, and sends it trimmed', () => {
    expect(askBody(after())).toBeNull();
    expect(askBody(after({ type: 'typed', value: '   ' }))).toBeNull();
    expect(askBody(after({ type: 'typed', value: ' Draft the email ' }))).toEqual({
      task: 'Draft the email',
    });
  });

  it('does not send twice while one is on its way', () => {
    expect(askBody(after({ type: 'typed', value: 'Draft it' }, { type: 'sent' }))).toBeNull();
  });

  it('refuses more than a bot is handed in one go', () => {
    expect(askBody(after({ type: 'typed', value: 'x'.repeat(4001) }))).toBeNull();
  });

  it('once asked, the box is empty for the next one', () => {
    const state = after({ type: 'typed', value: 'Draft it' }, { type: 'sent' }, { type: 'asked' });
    expect(state).toMatchObject({ draft: '', sending: false, error: null });
  });

  it('a refused ask keeps what was typed and shows why, until they type again', () => {
    const refused = after(
      { type: 'typed', value: 'Draft it' },
      { type: 'sent' },
      { type: 'failed', error: 'This bot is switched off.' }
    );
    expect(refused).toMatchObject({ draft: 'Draft it', sending: false });
    expect(refused.error).toBe('This bot is switched off.');
    expect(workReducer(refused, { type: 'typed', value: 'Draft it!' }).error).toBeNull();
  });
});

describe('what the bot has done so far', () => {
  it('is shown newest first', () => {
    const state = after({ type: 'loaded', work: [item('a', 'replied'), item('b', 'working')] });
    expect(newestFirst(state).map((work) => work.runId)).toEqual(['b', 'a']);
    expect(newestFirst(after())).toEqual([]);
  });

  it('is looked at again only while the bot is still on something', () => {
    expect(looksAgain(after())).toBe(false);
    expect(looksAgain(after({ type: 'loaded', work: [item('a', 'replied')] }))).toBe(false);
    expect(
      looksAgain(after({ type: 'loaded', work: [item('a', 'replied'), item('b', 'queued')] }))
    ).toBe(true);
  });
});
