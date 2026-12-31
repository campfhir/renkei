import {
  decideAllBar,
  decideAllReducer,
  initialDecideAll,
  pressFor,
  waiting,
  type DecideAllAction,
} from './decide-all.model';

const ORDER = ['a', 'b', 'c'];
const fold = (...actions: DecideAllAction[]) => actions.reduce(decideAllReducer, initialDecideAll);
const drawn = ORDER.map((id): DecideAllAction => ({ type: 'decidable', id }));

describe('deciding a reply\u2019s cards at once', () => {
  it('offers nothing for one card, and both presses from two', () => {
    expect(decideAllBar(fold(drawn[0]), ORDER)).toBeNull();
    expect(decideAllBar(fold(...drawn), ORDER)).toEqual({
      text: '3 waiting',
      buttons: { approve: 'Approve all 3', decline: 'Decline all' },
    });
  });

  it('counts only the cards still waiting, and goes away when one is left', () => {
    const one = fold(...drawn, { type: 'decided', id: 'b' });
    expect(waiting(one, ORDER)).toEqual(['a', 'c']);
    expect(
      decideAllBar(
        fold(...drawn, { type: 'decided', id: 'b' }, { type: 'decided', id: 'a' }),
        ORDER
      )
    ).toBeNull();
  });

  it('presses the cards one at a time, top to bottom, the next only when the one before is through', () => {
    let state = fold(...drawn, { type: 'start', decision: 'confirm', order: ORDER });
    expect(ORDER.map((id) => pressFor(state, id))).toEqual(['confirm', null, null]);
    expect(decideAllBar(state, ORDER)).toEqual({ text: 'Approving 1 of 3\u2026', buttons: null });

    // Something else settling does not move the run on.
    state = decideAllReducer(state, { type: 'settled', id: 'c' });
    expect(pressFor(state, 'a')).toBe('confirm');

    state = decideAllReducer(state, { type: 'decided', id: 'a' });
    state = decideAllReducer(state, { type: 'settled', id: 'a' });
    expect(ORDER.map((id) => pressFor(state, id))).toEqual([null, 'confirm', null]);
    expect(decideAllBar(state, ORDER)?.text).toBe('Approving 2 of 3\u2026');
  });

  it('a card whose press did not go through stays waiting, and the run goes on', () => {
    let state = fold(...drawn, { type: 'start', decision: 'confirm', order: ORDER });
    state = decideAllReducer(state, { type: 'settled', id: 'a' });
    state = decideAllReducer(state, { type: 'decided', id: 'b' });
    state = decideAllReducer(state, { type: 'settled', id: 'b' });
    state = decideAllReducer(state, { type: 'decided', id: 'c' });
    state = decideAllReducer(state, { type: 'settled', id: 'c' });
    expect(state.run).toBeNull();
    expect(waiting(state, ORDER)).toEqual(['a']);
    expect(decideAllBar(state, ORDER)).toBeNull();
  });

  it('passes over a card the person decided by hand while the run was on its way', () => {
    let state = fold(...drawn, { type: 'start', decision: 'cancel', order: ORDER });
    state = decideAllReducer(state, { type: 'decided', id: 'b' });
    state = decideAllReducer(state, { type: 'decided', id: 'a' });
    state = decideAllReducer(state, { type: 'settled', id: 'a' });
    expect(pressFor(state, 'c')).toBe('cancel');
    expect(decideAllBar(state, ORDER)?.text).toBe('Declining 2 of 3\u2026');
  });

  it('a second press while a run is on starts nothing', () => {
    const running = fold(...drawn, { type: 'start', decision: 'confirm', order: ORDER });
    expect(decideAllReducer(running, { type: 'start', decision: 'cancel', order: ORDER })).toBe(
      running
    );
  });
});
