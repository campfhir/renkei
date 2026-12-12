import type { SpaceListItem } from '@/lib/chat/sidebar';
import {
  initialMoveChat,
  moveChatReducer,
  moveEmptyNote,
  moveTargets,
  type MoveChatAction,
  type MoveChatState,
} from './move-chat-dialog.model';

const space = (id: string, name: string): SpaceListItem => ({
  id,
  name,
  ownerSubject: 'alice',
  ownerName: 'Alice',
  role: 'owner',
  updatedAt: '2026-11-01T00:00:00.000Z',
  repoFullName: null,
  local: false,
  description: null,
});
const HIRING = space('p-hiring', 'Hiring');
const BUDGET = space('p-budget', 'Budget');

const fold = (state: MoveChatState, ...actions: MoveChatAction[]) =>
  actions.reduce(moveChatReducer, state);

describe('the Move to space dialog', () => {
  it('offers every space to a chat in none, with No space marked where it is', () => {
    const targets = moveTargets(initialMoveChat([HIRING, BUDGET]), null);
    expect(targets.map((target) => [target.label, target.current, target.disabled])).toEqual([
      ['No space', true, true],
      ['Hiring', false, false],
      ['Budget', false, false],
    ]);
  });

  it('offers taking a chat in a space back out, and not its own space again', () => {
    const targets = moveTargets(initialMoveChat([HIRING, BUDGET]), HIRING.id);
    expect(targets.find((target) => target.spaceId === null)?.disabled).toBe(false);
    expect(targets.find((target) => target.spaceId === HIRING.id)).toMatchObject({
      current: true,
      disabled: true,
    });
  });

  it('opened from the chat itself, loads its spaces before offering them', () => {
    const loading = initialMoveChat(null);
    expect(moveEmptyNote(loading)).toBe('Loading spaces…');
    expect(moveTargets(loading, null).map((target) => target.label)).toEqual(['No space']);
    const loaded = fold(loading, { type: 'spacesLoaded', spaces: [HIRING] });
    expect(moveEmptyNote(loaded)).toBeNull();
    expect(moveTargets(loaded, null).map((target) => target.label)).toEqual(['No space', 'Hiring']);
  });

  it('says how to get a space when there are none', () => {
    expect(moveEmptyNote(initialMoveChat([]))).toMatch(/no spaces yet/);
  });

  it('a list that fails to load says why, not that there are no spaces', () => {
    const state = fold(initialMoveChat(null), { type: 'spacesFailed', error: 'Offline' });
    expect(state.error).toBe('Offline');
    expect(moveEmptyNote(state)).toBeNull();
  });

  it('holds every choice while a move is in flight, and a second press sends nothing', () => {
    const moving = fold(initialMoveChat([HIRING, BUDGET]), {
      type: 'moveStarted',
      spaceId: HIRING.id,
    });
    expect(moveTargets(moving, null).every((target) => target.disabled)).toBe(true);
    expect(moveChatReducer(moving, { type: 'moveStarted', spaceId: BUDGET.id })).toBe(moving);
  });

  it('a refused move keeps the dialog open, says why, and lets the person choose again', () => {
    const state = fold(
      initialMoveChat([HIRING]),
      { type: 'moveStarted', spaceId: HIRING.id },
      { type: 'moveFailed', error: 'Wait for the current reply to finish first.' }
    );
    expect(state.error).toBe('Wait for the current reply to finish first.');
    expect(moveTargets(state, null).find((target) => target.spaceId === HIRING.id)?.disabled).toBe(
      false
    );
    expect(fold(state, { type: 'moveStarted', spaceId: HIRING.id }).error).toBeNull();
  });
});
