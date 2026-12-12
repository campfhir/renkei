import {
  canPress,
  confirmLabel,
  deleteBotReducer,
  initialDeleteBot,
  type DeleteBotAction,
} from './delete-bot.model';

const after = (...actions: DeleteBotAction[]) => actions.reduce(deleteBotReducer, initialDeleteBot);

describe('deleting a bot from its page', () => {
  it('asks first: the menu row opens a dialog and sends nothing', () => {
    const state = after({ type: 'asked' });
    expect(state).toMatchObject({ asking: true, sending: false, deleted: false });
    expect(canPress(state)).toBe(true);
    expect(confirmLabel(state)).toBe('Delete bot');
  });

  it('backing out closes the dialog', () => {
    expect(after({ type: 'asked' }, { type: 'cancelled' })).toEqual(initialDeleteBot);
  });

  it('once sent, neither button answers and the dialog stays', () => {
    const state = after({ type: 'asked' }, { type: 'sent' });
    expect(canPress(state)).toBe(false);
    expect(confirmLabel(state)).toBe('Deleting…');
    expect(deleteBotReducer(state, { type: 'cancelled' })).toBe(state);
    expect(deleteBotReducer(state, { type: 'sent' })).toBe(state);
  });

  it('a delete that went through leaves the page', () => {
    const state = after({ type: 'asked' }, { type: 'sent' }, { type: 'answered', error: null });
    expect(state.deleted).toBe(true);
    expect(canPress(state)).toBe(false);
  });

  it('a refused delete keeps the dialog open and says why, to try again or back out', () => {
    const state = after(
      { type: 'asked' },
      { type: 'sent' },
      { type: 'answered', error: 'Not found' }
    );
    expect(state).toMatchObject({ asking: true, deleted: false, error: 'Not found' });
    expect(canPress(state)).toBe(true);
    expect(deleteBotReducer(state, { type: 'sent' }).error).toBeNull();
  });

  it('asking again starts clean of the last refusal', () => {
    const state = after(
      { type: 'asked' },
      { type: 'sent' },
      { type: 'answered', error: 'Not found' },
      { type: 'cancelled' },
      { type: 'asked' }
    );
    expect(state.error).toBeNull();
  });

  it('nothing is sent without the dialog up', () => {
    expect(after({ type: 'sent' })).toEqual(initialDeleteBot);
  });
});
