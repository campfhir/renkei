import {
  closedCombobox,
  comboboxKey,
  comboboxReducer,
  comboboxRows,
  type ComboboxAction,
  type ComboboxState,
} from './combobox.model';

const GRACE = { id: 'grace', label: 'Grace Hopper', note: 'grace@example.test' };
const ALAN = { id: 'alan', label: 'Alan Turing', note: 'alan@example.test' };
const SAM = { id: 'sam', label: 'sam@example.test' };
const people = [GRACE, ALAN, SAM];

const after = (actions: ComboboxAction[], from: ComboboxState = closedCombobox) =>
  actions.reduce(comboboxReducer, from);

describe('what the list holds', () => {
  it('is everyone until something is typed', () => {
    expect(comboboxRows(people, '  ')).toEqual({ rows: people, more: 0 });
  });

  it('finds by name or by note, any case, the words in any order', () => {
    expect(comboboxRows(people, 'HOPPER').rows).toEqual([GRACE]);
    expect(comboboxRows(people, 'alan@').rows).toEqual([ALAN]);
    expect(comboboxRows(people, 'hop gra').rows).toEqual([GRACE]);
    expect(comboboxRows(people, 'nobody').rows).toEqual([]);
  });

  it('is cut short when it is long, and says how many more there are', () => {
    expect(comboboxRows(people, '', 2)).toEqual({ rows: [GRACE, ALAN], more: 1 });
    expect(comboboxRows(people, 'sam', 2)).toEqual({ rows: [SAM], more: 0 });
  });
});

describe('opening and typing', () => {
  it('opens on an empty search with the choice lit', () => {
    expect(after([{ type: 'opened', active: 1 }])).toEqual({ open: true, query: '', active: 1 });
  });

  it('a second press on the box keeps the search', () => {
    const typed = after([{ type: 'typed', text: 'gra', shown: '' }]);
    expect(after([{ type: 'opened', active: -1 }], typed)).toBe(typed);
  });

  it('typing opens the list with the first match lit', () => {
    expect(after([{ type: 'typed', text: 'gra', shown: '' }])).toEqual({
      open: true,
      query: 'gra',
      active: 0,
    });
  });

  it('typing after the name the box shows starts a new search', () => {
    const state = after([{ type: 'typed', text: 'Grace Hoppera', shown: 'Grace Hopper' }]);
    expect(state.query).toBe('a');
    // Once open, what is typed is taken as it is.
    expect(
      after([{ type: 'typed', text: 'Grace Hopper', shown: 'Grace Hopper' }], state).query
    ).toBe('Grace Hopper');
  });

  it('emptying the search lights nobody, so Enter cannot choose by accident', () => {
    const state = after([
      { type: 'typed', text: 'g', shown: '' },
      { type: 'typed', text: '', shown: '' },
    ]);
    expect(state).toEqual({ open: true, query: '', active: -1 });
    expect(comboboxKey('Enter', state, 3)).toEqual({ type: 'nothing' });
  });

  it('closing forgets the search', () => {
    expect(after([{ type: 'typed', text: 'g', shown: '' }, { type: 'closed' }])).toEqual(
      closedCombobox
    );
  });
});

describe('keys', () => {
  const open = (active: number): ComboboxState => ({ open: true, query: '', active });

  it('an arrow opens a closed list; Enter and Escape there belong to the form around it', () => {
    expect(comboboxKey('ArrowDown', closedCombobox, 3)).toEqual({ type: 'open' });
    expect(comboboxKey('Enter', closedCombobox, 3)).toBeNull();
    expect(comboboxKey('Escape', closedCombobox, 3)).toBeNull();
  });

  it('the arrows walk the list, round both ends', () => {
    expect(comboboxKey('ArrowDown', open(-1), 3)).toEqual({ type: 'move', active: 0 });
    expect(comboboxKey('ArrowDown', open(2), 3)).toEqual({ type: 'move', active: 0 });
    expect(comboboxKey('ArrowUp', open(0), 3)).toEqual({ type: 'move', active: 2 });
    expect(comboboxKey('ArrowUp', open(-1), 3)).toEqual({ type: 'move', active: 2 });
    expect(comboboxKey('ArrowDown', open(-1), 0)).toEqual({ type: 'nothing' });
  });

  it('Enter chooses the lit row, and does nothing when nothing matches', () => {
    expect(comboboxKey('Enter', open(1), 3)).toEqual({ type: 'pick' });
    expect(comboboxKey('Enter', open(0), 0)).toEqual({ type: 'nothing' });
  });

  it('Escape closes the list alone; Tab closes it and moves on; letters are typed', () => {
    expect(comboboxKey('Escape', open(0), 3)).toEqual({ type: 'close', keep: true });
    expect(comboboxKey('Tab', open(0), 3)).toEqual({ type: 'close', keep: false });
    expect(comboboxKey('a', open(0), 3)).toBeNull();
  });
});
