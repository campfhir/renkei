/**
 * A list of records a person searches and pages through
 * (record-list.tsx): what the search keeps, which page is shown and what
 * the footer says. Each record is searched by the one line of text its
 * list gives for it. Tested in record-list.model.test.ts.
 */

export interface RecordListState {
  /** What the search box says. */
  query: string;
  /** The page asked for, from 0. */
  page: number;
}

export type RecordListAction =
  { type: 'searched'; query: string } | { type: 'pageTurned'; page: number };

export const initialRecordList: RecordListState = { query: '', page: 0 };

export function recordListReducer(
  state: RecordListState,
  action: RecordListAction
): RecordListState {
  switch (action.type) {
    case 'searched':
      // A new search starts at its first page.
      return { query: action.query, page: 0 };
    case 'pageTurned':
      return { ...state, page: Math.max(0, action.page) };
  }
}

/** Whether a record's text holds every word typed, in any order and any letter case. */
export function matchesSearch(text: string, query: string): boolean {
  const lower = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => lower.includes(word));
}

export interface RecordPage {
  /** Where the records shown sit in the whole list, in its order. */
  indexes: number[];
  /** The page actually shown: the last one, when the state asks for one past it. */
  page: number;
  pages: number;
  /** How many records the search kept. */
  matching: number;
  /** "1–25 of 312", or "None" when nothing matches. */
  range: string;
}

/**
 * One page of what the search leaves. A record is kept when its text
 * holds every word typed, in any order and any letter case.
 */
export function recordPage(
  texts: readonly string[],
  state: RecordListState,
  pageSize: number
): RecordPage {
  const kept = texts.flatMap((text, index) => (matchesSearch(text, state.query) ? [index] : []));
  const pages = Math.max(1, Math.ceil(kept.length / pageSize));
  const page = Math.min(state.page, pages - 1);
  const start = page * pageSize;
  const indexes = kept.slice(start, start + pageSize);
  return {
    indexes,
    page,
    pages,
    matching: kept.length,
    range:
      indexes.length === 0
        ? 'None'
        : `${start + 1}–${start + indexes.length} of ${kept.length.toLocaleString('en-US')}`,
  };
}
