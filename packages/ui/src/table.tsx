'use client';

/**
 * A table of data a person can sort by a press on a heading, search, and
 * page through (table.model.ts says what each does). Numbers are set to
 * the right in aligned figures; an empty cell is blank.
 */

import { useReducer } from 'react';
import { Button } from './button';
import { cx } from './cx';
import { Input } from './field';
import {
  cellText,
  initialTable,
  isNumericColumn,
  tablePage,
  tableReducer,
  type TableCell,
} from './table.model';

export interface DataTableProps {
  columns: readonly string[];
  rows: readonly (readonly TableCell[])[];
  /** Rows to a page. */
  pageSize?: number;
  /** A search box over the table; on by default once there is more than a page. */
  searchable?: boolean;
  className?: string;
}

export function DataTable({ columns, rows, pageSize = 10, searchable, className }: DataTableProps) {
  const [state, dispatch] = useReducer(tableReducer, initialTable);
  const page = tablePage(rows, state, pageSize);
  const numeric = columns.map((_, index) => isNumericColumn(rows, index));
  const search = searchable ?? rows.length > pageSize;

  return (
    <div className={className}>
      {search && (
        <Input
          uiSize="xs"
          type="search"
          aria-label="Search the table"
          placeholder="Search"
          className="mb-2 max-w-56"
          value={state.query}
          onChange={(event) => dispatch({ type: 'searched', query: event.target.value })}
        />
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-800">
              {columns.map((name, index) => {
                const sorted = state.sortColumn === index;
                return (
                  <th
                    key={name}
                    scope="col"
                    aria-sort={sorted ? (state.descending ? 'descending' : 'ascending') : 'none'}
                    className={cx('px-2 py-1.5 font-medium', numeric[index] && 'text-right')}
                  >
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'headerPressed', column: index })}
                      className="inline-flex items-center gap-1 hover:underline"
                    >
                      {name}
                      <span aria-hidden="true" className="w-2 text-gray-400">
                        {sorted ? (state.descending ? '↓' : '↑') : ''}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {page.rows.map((row, index) => (
              <tr
                key={index}
                className="border-b border-gray-100 last:border-0 dark:border-gray-900"
              >
                {columns.map((name, column) => (
                  <td
                    key={name}
                    className={cx('px-2 py-1.5', numeric[column] && 'text-right tabular-nums')}
                  >
                    {cellText(row[column] ?? null)}
                  </td>
                ))}
              </tr>
            ))}
            {page.rows.length === 0 && (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-2 py-4 text-center text-gray-500 dark:text-gray-400"
                >
                  No rows match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {(page.pages > 1 || state.query !== '') && (
        <div className="mt-2 flex items-center justify-between gap-3 text-xs text-gray-500 dark:text-gray-400">
          <span className="tabular-nums">{page.range}</span>
          {page.pages > 1 && (
            <span className="flex gap-1">
              <Button
                variant="secondary"
                size="sm"
                disabled={page.page === 0}
                onClick={() => dispatch({ type: 'pageTurned', page: page.page - 1 })}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={page.page >= page.pages - 1}
                onClick={() => dispatch({ type: 'pageTurned', page: page.page + 1 })}
              >
                Next
              </Button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
