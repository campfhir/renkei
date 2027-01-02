import {
  initialRecordList,
  recordListReducer,
  recordPage,
  type RecordListAction,
} from './record-list.model';

const people = ['Ada Lovelace ada@example.com', 'Grace Hopper grace@navy.example', 'Ada Yonath'];
const after = (...actions: RecordListAction[]) =>
  actions.reduce(recordListReducer, initialRecordList);

describe('a searchable, paged list', () => {
  it('shows the first page of everything until something is typed', () => {
    expect(recordPage(people, initialRecordList, 2)).toEqual({
      indexes: [0, 1],
      page: 0,
      pages: 2,
      matching: 3,
      range: '1–2 of 3',
    });
  });

  it('keeps the records that hold every word typed, in any order and case', () => {
    expect(recordPage(people, after({ type: 'searched', query: 'ADA' }), 10).indexes).toEqual([
      0, 2,
    ]);
    expect(
      recordPage(people, after({ type: 'searched', query: 'example  ada' }), 10).indexes
    ).toEqual([0]);
  });

  it('says so when nothing matches', () => {
    const page = recordPage(people, after({ type: 'searched', query: 'zed' }), 10);
    expect(page).toMatchObject({ indexes: [], matching: 0, pages: 1, range: 'None' });
  });

  it('a new search starts at its first page', () => {
    const state = after({ type: 'pageTurned', page: 1 }, { type: 'searched', query: 'a' });
    expect(state.page).toBe(0);
  });

  it('a page past the end is the last one, and none is before the first', () => {
    expect(recordPage(people, after({ type: 'pageTurned', page: 9 }), 2)).toMatchObject({
      page: 1,
      indexes: [2],
      range: '3–3 of 3',
    });
    expect(after({ type: 'pageTurned', page: -1 }).page).toBe(0);
  });
});
