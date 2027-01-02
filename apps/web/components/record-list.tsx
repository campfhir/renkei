'use client';

/**
 * A list of records a person searches and pages through: a table on a
 * wide screen and cards on a narrow one, in the frame every such list
 * draws in (data-table.tsx), with a search box over it and the pager
 * under it. The rows are all here already; what the search keeps and
 * which page shows is lib/record-list.model.ts.
 *
 * The caller says what a record is: its columns, its card, and the one
 * line of text it is searched by.
 */

import { useReducer } from 'react';
import { Button, Input } from '@renkei/ui';
import { DataFrame, DataTable, Th } from './data-table';
import { initialRecordList, recordListReducer, recordPage } from '@/lib/record-list.model';

export interface RecordColumn<Row> {
  head: string;
  /** Width and alignment of the column, e.g. "w-40". */
  className?: string;
  cell: (row: Row) => React.ReactNode;
}

export default function RecordList<Row>({
  label,
  rows,
  columns,
  card,
  keyOf,
  textOf,
  pageSize = 25,
  empty,
  query,
}: {
  /** What is listed, for a screen reader and the search box: "People". */
  label: string;
  rows: readonly Row[];
  columns: readonly RecordColumn<Row>[];
  /** A record as a card, for a narrow screen. */
  card: (row: Row) => React.ReactNode;
  keyOf: (row: Row) => string;
  /** The text a record is searched by. */
  textOf: (row: Row) => string;
  pageSize?: number;
  /** What to say when there is nothing to list at all. */
  empty: string;
  /**
   * A search the page around the list owns, for several lists under one
   * box: the list then draws no box of its own.
   */
  query?: string;
}) {
  const [state, dispatch] = useReducer(recordListReducer, initialRecordList);
  const page = recordPage(
    rows.map(textOf),
    query === undefined ? state : { ...state, query },
    pageSize
  );
  const shown = page.indexes.flatMap((index) => {
    const row = rows[index];
    return row === undefined ? [] : [row];
  });

  if (rows.length === 0) {
    return <p className="text-sm text-gray-600 dark:text-gray-400">{empty}</p>;
  }
  return (
    <div>
      {query === undefined && (
        <Input
          type="search"
          aria-label={`Search ${label.toLowerCase()}`}
          placeholder="Search"
          className="mb-2 max-w-xs"
          value={state.query}
          onChange={(event) => dispatch({ type: 'searched', query: event.target.value })}
        />
      )}
      <DataFrame
        label={label}
        stickyFooter={false}
        empty={
          shown.length === 0 ? (
            <p className="p-4 text-center text-sm text-gray-500 dark:text-gray-400">
              Nothing matches.
            </p>
          ) : undefined
        }
        table={
          <DataTable
            head={columns.map((column) => (
              <Th key={column.head} className={column.className}>
                {column.head}
              </Th>
            ))}
          >
            {shown.map((row) => (
              <tr key={keyOf(row)} className="border-t border-gray-100 dark:border-gray-900">
                {columns.map((column) => (
                  <td key={column.head} className="truncate px-3 py-2">
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </DataTable>
        }
        cards={shown.map((row) => (
          <li
            key={keyOf(row)}
            className="rounded-md border border-gray-200 p-3 text-sm dark:border-gray-800"
          >
            {card(row)}
          </li>
        ))}
        footer={
          <div className="flex items-center justify-between gap-2 text-sm">
            <Button
              variant="secondary"
              size="sm"
              disabled={page.page === 0}
              onClick={() => dispatch({ type: 'pageTurned', page: page.page - 1 })}
            >
              Previous
            </Button>
            <span className="text-xs tabular-nums text-gray-500 dark:text-gray-400">
              {page.range}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={page.page >= page.pages - 1}
              onClick={() => dispatch({ type: 'pageTurned', page: page.page + 1 })}
            >
              Next
            </Button>
          </div>
        }
      />
    </div>
  );
}
