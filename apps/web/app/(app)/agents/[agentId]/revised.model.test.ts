import type { StoredAgent } from '@/lib/agents/store';
import {
  INITIAL,
  reducer,
  requestBody,
  type RevisedAction,
  type RevisedState,
} from './revised.model';

const AGENT: StoredAgent = {
  id: 'bot-1',
  name: 'Inbox helper',
  description: null,
  descriptionStatus: 'ok',
  reviewNotes: null,
  instructions: '## Goal\n\nSort the mail.',
  tools: ['outlook_list_messages'],
  revision: 3,
  llmModelId: null,
  enabled: true,
  guardrails: null,
  canAskQuestions: true,
  allowedActions: [],
  connectorInstances: [],
  teammates: [],
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  triggers: [],
};

const DRAFT = {
  draft: { status: 'succeeded', result: { instructions: '## Goal\n\nSort it faster.', tools: [] } },
};

function after(...actions: RevisedAction[]): RevisedState {
  return actions.reduce(reducer, INITIAL);
}

describe('the revised instructions an Improve report drafted', () => {
  it('are read before they are shown', () => {
    expect(after({ type: 'opened' }).phase).toBe('loading');
    const shown = after({ type: 'opened' }, { type: 'arrived', answer: DRAFT });
    expect(shown.phase).toBe('shown');
    expect(shown.instructions).toBe('## Goal\n\nSort it faster.');
  });

  it('say so when the draft is gone or holds nothing', () => {
    for (const answer of [null, { draft: null }, { draft: { result: { instructions: ' ' } } }]) {
      const state = after({ type: 'opened' }, { type: 'arrived', answer });
      expect(state.phase).toBe('closed');
      expect(state.error).toBe('The revised instructions could not be read.');
    }
  });

  it('are saved over the bot’s own, with its tools left alone', () => {
    const shown = after({ type: 'opened' }, { type: 'arrived', answer: DRAFT });
    expect(requestBody(AGENT, shown)).toMatchObject({
      instructions: '## Goal\n\nSort it faster.',
      tools: ['outlook_list_messages'],
      refreshDescription: true,
    });
  });

  it('change nothing when left', () => {
    expect(
      after({ type: 'opened' }, { type: 'arrived', answer: DRAFT }, { type: 'closed' })
    ).toEqual(INITIAL);
  });

  it('stay on screen when the save is refused, and say why', () => {
    const state = after(
      { type: 'opened' },
      { type: 'arrived', answer: DRAFT },
      { type: 'saveStarted' },
      { type: 'saveFailed', message: 'The instructions are too long.' }
    );
    expect(state.phase).toBe('shown');
    expect(state.error).toBe('The instructions are too long. Nothing was changed.');
  });

  it('are not offered again once used', () => {
    const used = after(
      { type: 'opened' },
      { type: 'arrived', answer: DRAFT },
      { type: 'saveStarted' },
      { type: 'saved' }
    );
    expect(used.used).toBe(true);
    expect(reducer(used, { type: 'opened' })).toBe(used);
  });
});
