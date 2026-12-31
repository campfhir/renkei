/**
 * Deciding several preview cards of one reply on one press: the bar under
 * the cards ("3 waiting · Decline all · Approve all") and the run it starts.
 *
 * A card says when it has drawn its confirm and cancel (`decidable`) and
 * when it was decided (`decided`). A run takes the waiting cards one at a
 * time, in the order they stand in the reply: the next is pressed only when
 * the one before has finished and the server has its note, so the last
 * card's note is the one that opens the model's turn, with every other
 * decision already on the record (lib/chat/widget-tools.ts). A card whose
 * press did not go through (its confirm tool refused, a field it needs is
 * empty) says so itself and stays waiting; the run goes on to the next.
 */

export type Decision = 'confirm' | 'cancel';

export interface DecideAllState {
  /** Cards that drew their buttons, by the call that made them. */
  decidable: string[];
  /** Cards decided since, by their own button or by a run. */
  decided: string[];
  run: {
    decision: Decision;
    /** The card being pressed now. */
    current: string;
    /** The cards after it, in order. */
    queue: string[];
    /** How many the run set out to decide, and how many it has been through. */
    total: number;
    through: number;
  } | null;
}

export type DecideAllAction =
  | { type: 'decidable'; id: string }
  | { type: 'decided'; id: string }
  /** The person pressed the bar: `order` is the reply's cards, top to bottom. */
  | { type: 'start'; decision: Decision; order: string[] }
  /** The card being pressed finished its press, whether or not it went through. */
  | { type: 'settled'; id: string };

export const initialDecideAll: DecideAllState = { decidable: [], decided: [], run: null };

const add = (list: string[], id: string) => (list.includes(id) ? list : [...list, id]);

/** The cards still waiting on the person, in the reply's order. */
export function waiting(state: DecideAllState, order: string[]): string[] {
  return order.filter((id) => state.decidable.includes(id) && !state.decided.includes(id));
}

export function decideAllReducer(state: DecideAllState, action: DecideAllAction): DecideAllState {
  switch (action.type) {
    case 'decidable':
      return { ...state, decidable: add(state.decidable, action.id) };
    case 'decided':
      return { ...state, decided: add(state.decided, action.id) };
    case 'start': {
      if (state.run) return state;
      const [current, ...queue] = waiting(state, action.order);
      if (current === undefined) return state;
      return {
        ...state,
        run: { decision: action.decision, current, queue, total: queue.length + 1, through: 0 },
      };
    }
    case 'settled': {
      const run = state.run;
      if (!run || run.current !== action.id) return state;
      // A card the person decided by hand while the run was on its way is passed over.
      const [current, ...queue] = run.queue.filter((id) => !state.decided.includes(id));
      return {
        ...state,
        run: current === undefined ? null : { ...run, current, queue, through: run.through + 1 },
      };
    }
  }
}

/** The press the card `id` is asked for right now, or null. */
export function pressFor(state: DecideAllState, id: string): Decision | null {
  return state.run?.current === id ? state.run.decision : null;
}

export interface DecideAllBar {
  /** "3 waiting", or "Approving 2 of 5…" while a run is on. */
  text: string;
  /** The buttons' words; null while a run is on. */
  buttons: { approve: string; decline: string } | null;
}

/** The bar under a reply's cards: there from two cards waiting, and for as long as a run lasts. */
export function decideAllBar(state: DecideAllState, order: string[]): DecideAllBar | null {
  if (state.run) {
    const verb = state.run.decision === 'confirm' ? 'Approving' : 'Declining';
    return { text: `${verb} ${state.run.through + 1} of ${state.run.total}…`, buttons: null };
  }
  const count = waiting(state, order).length;
  if (count < 2) return null;
  return {
    text: `${count} waiting`,
    buttons: { approve: `Approve all ${count}`, decline: 'Decline all' },
  };
}
