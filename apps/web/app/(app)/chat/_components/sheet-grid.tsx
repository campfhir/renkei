'use client';

/**
 * A sheet's cells as a grid to type in, select from and reshape. A press
 * chooses a cell, a drag or Shift a block of them, a header its whole
 * row or column and the corner everything; a copy takes what is chosen
 * as cells a spreadsheet reads, and a paste writes cells from the first
 * one chosen. A header already chosen, pressed again or right-clicked,
 * opens what can be done with its rows or columns; a column's right edge
 * drags to resize it. What a selection means is
 * document-selection.model.ts; this draws it and listens.
 */

import {
  useEffect,
  useReducer,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { EditOp, OutlinePart } from '@renkei/document-edit/pure';
import { MenuItem, menuClass, useMenu } from '@renkei/ui';
import {
  COLUMN_PX,
  GRID,
  cellText,
  editable,
  fieldText,
  isResult,
  supports,
  type EditorAction,
  type EditorState,
} from './document-editor.model';
import {
  cellName,
  cellsToHtml,
  cellsToText,
  clearOps,
  copiedCells,
  gridSelectionReducer,
  inRect,
  pasteOps,
  selectedRect,
  severalCells,
  structureChoices,
  textToCells,
  type Cell,
  type GridWrite,
} from './document-selection.model';

/** What reads as a number is set to the right, as a sheet sets it. */
const NUMERIC = /^[-(]?[$€£¥]?[\d.,]+%?\)?$/;

const ARROWS: Record<string, { rows: number; columns: number }> = {
  ArrowUp: { rows: -1, columns: 0 },
  ArrowDown: { rows: 1, columns: 0 },
  ArrowLeft: { rows: 0, columns: -1 },
  ArrowRight: { rows: 0, columns: 1 },
};

const HEADER =
  'border-r border-b border-gray-200 bg-gray-50 text-xs font-medium text-gray-500 dark:border-gray-800 dark:bg-gray-900';
const HEADER_CHOSEN =
  'border-r border-b border-gray-200 bg-blue-100 text-xs font-semibold text-blue-800 dark:border-gray-800 dark:bg-blue-950 dark:text-blue-200';

export function SheetGrid({
  state,
  dispatch,
  sheet,
  widths,
}: {
  state: EditorState;
  dispatch: (action: EditorAction) => void;
  sheet: OutlinePart & { grid: NonNullable<OutlinePart['grid']> };
  /** Each listed column's width, in pixels. */
  widths: readonly number[];
}) {
  const grid = sheet.grid;
  const size = { rows: grid.rows.length, columns: grid.columns.length };
  const [selection, select] = useReducer(gridSelectionReducer, null);
  const [menu, setMenu] = useState<{ left: number; top: number } | null>(null);
  const [drag, setDrag] = useState<{ column: number; from: number; width: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const rect = selectedRect(selection, size);
  const several = severalCells(selection, size);
  const canEdit = editable(state);
  const choices = structureChoices(sheet, selection, (op) => supports(state, op));

  useMenu(menu !== null, root, () => setMenu(null));
  useEffect(() => {
    if (menu) root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [menu]);
  useEffect(() => {
    const release = () => select({ type: 'released' });
    window.addEventListener('pointerup', release);
    return () => window.removeEventListener('pointerup', release);
  }, []);

  const held = (at: Cell) => fieldText(state, sheet.id, cellName(grid, at));
  /** What a cell shows to someone not typing in it: a formula's answer, not the formula. */
  const shown = (at: Cell) => grid.values?.[at.row]?.[at.column] || held(at);
  const write = (result: GridWrite) => {
    if (!result.ok) dispatch({ type: 'refused', why: result.why });
    else dispatch({ type: 'changed', ops: result.ops });
  };
  /** Hands over what is being typed, so a change made to the cells comes after it. */
  const settle = () => {
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && root.current?.contains(field)) {
      field.blur();
      field.focus();
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (menu) return;
    const arrow = ARROWS[event.key];
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      select({ type: 'allChosen' });
    } else if (event.shiftKey && arrow && selection) {
      event.preventDefault();
      select({ type: 'stepped', ...arrow, size });
    } else if (event.key === 'Escape' && several) {
      // Only the selection goes; the panel's own Escape stands down.
      event.preventDefault();
      select({ type: 'cleared' });
    } else if (
      (event.key === 'Delete' || event.key === 'Backspace') &&
      canEdit &&
      (several || !(event.target instanceof HTMLInputElement))
    ) {
      event.preventDefault();
      settle();
      write(clearOps(sheet, selection, held));
    }
  };

  /** Puts the chosen cells on the clipboard; false when the copy is the field's own. */
  const copy = (event: ClipboardEvent): boolean => {
    const field = event.target instanceof HTMLInputElement ? event.target : null;
    const ownText = field !== null && field.selectionStart !== field.selectionEnd;
    if (!selection || (!several && ownText)) return false;
    const cells = copiedCells(selection, grid, shown);
    event.clipboardData.setData('text/plain', cellsToText(cells));
    event.clipboardData.setData('text/html', cellsToHtml(cells));
    event.preventDefault();
    return true;
  };

  const onPaste = (event: ClipboardEvent) => {
    if (!canEdit || !selection) return;
    const cells = textToCells(event.clipboardData.getData('text/plain'));
    const table = cells.length > 1 || cells[0].length > 1;
    // One value into the one cell the caret is in is the field's own paste.
    if (!several && !table) return;
    event.preventDefault();
    settle();
    write(pasteOps(sheet, selection, cells, held));
  };

  const openMenu = (left: number, top: number) => setMenu({ left, top });
  const pressHeader = (
    event: { shiftKey: boolean; currentTarget: HTMLElement },
    chosen: boolean,
    press: () => void
  ) => {
    // Pressed again, a chosen header opens what can be done with it.
    if (chosen && !event.shiftKey && choices.length > 0) {
      const box = event.currentTarget.getBoundingClientRect();
      openMenu(box.left, box.bottom);
    } else {
      setMenu(null);
      press();
    }
  };

  const startResize = (event: PointerEvent<HTMLElement>, column: number) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ column, from: event.clientX - widths[column], width: widths[column] });
  };
  const widthOf = (column: number) => (drag?.column === column ? drag.width : widths[column]);
  const total = GRID.gutter * 16 + widths.reduce((sum, _, column) => sum + widthOf(column), 0);

  const wholeRows = selection?.whole === 'rows' || selection?.whole === 'all';
  const wholeColumns = selection?.whole === 'columns' || selection?.whole === 'all';

  return (
    <div
      ref={root}
      onKeyDown={onKeyDown}
      onCopy={copy}
      onCut={(event) => {
        if (canEdit && several && copy(event)) write(clearOps(sheet, selection, held));
      }}
      onPaste={onPaste}
    >
      <table
        aria-label={sheet.label}
        data-testid="document-editor-grid"
        className="table-fixed border-collapse text-sm"
        style={{ width: `${total}px` }}
      >
        <colgroup>
          <col style={{ width: `${GRID.gutter}rem` }} />
          {grid.columns.map((column, index) => (
            <col key={column} style={{ width: `${widthOf(index)}px` }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th className={`sticky left-0 z-10 h-8 p-0 ${HEADER}`}>
              <button
                type="button"
                aria-label="Select all"
                aria-pressed={selection?.whole === 'all'}
                onClick={() => select({ type: 'allChosen' })}
                className="block h-[31px] w-full"
              />
            </th>
            {grid.columns.map((column, index) => {
              const chosen = wholeColumns && inRect(rect, { row: 0, column: index });
              return (
                <th
                  key={column}
                  scope="col"
                  className={`relative p-0 ${chosen || (rect && index >= rect.left && index <= rect.right) ? HEADER_CHOSEN : HEADER}`}
                >
                  <button
                    type="button"
                    aria-label={`Column ${column}`}
                    aria-pressed={chosen}
                    aria-haspopup="menu"
                    onClick={(event) =>
                      pressHeader(event, chosen, () =>
                        select({ type: 'columnPressed', column: index, extend: event.shiftKey })
                      )
                    }
                    onContextMenu={(event) => {
                      event.preventDefault();
                      if (!chosen) select({ type: 'columnPressed', column: index, extend: false });
                      openMenu(event.clientX, event.clientY);
                    }}
                    className="block h-[31px] w-full px-2"
                  >
                    {column}
                  </button>
                  {canEdit ? (
                    <span
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Resize column ${column}`}
                      onPointerDown={(event) => startResize(event, index)}
                      onPointerMove={(event) => {
                        if (drag?.column !== index) return;
                        const width = Math.min(
                          Math.max(event.clientX - drag.from, COLUMN_PX.least),
                          COLUMN_PX.most
                        );
                        setDrag({ ...drag, width });
                      }}
                      onPointerUp={() => {
                        if (drag?.column !== index) return;
                        if (drag.width !== widths[index]) {
                          dispatch({
                            type: 'columnSized',
                            part: sheet.id,
                            column: index,
                            width: drag.width,
                          });
                        }
                        setDrag(null);
                      }}
                      onPointerCancel={() => setDrag(null)}
                      className="absolute top-0 -right-1 z-10 h-full w-2 cursor-col-resize touch-none hover:bg-blue-400"
                    />
                  ) : null}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {grid.rows.map((_, rowIndex) => {
            const row = grid.firstRow + rowIndex;
            const chosen = wholeRows && inRect(rect, { row: rowIndex, column: 0 });
            return (
              <tr key={row} className="h-8">
                <th
                  scope="row"
                  className={`sticky left-0 z-10 p-0 tabular-nums ${chosen || (rect && rowIndex >= rect.top && rowIndex <= rect.bottom) ? HEADER_CHOSEN : HEADER}`}
                >
                  <button
                    type="button"
                    aria-label={`Row ${row}`}
                    aria-pressed={chosen}
                    aria-haspopup="menu"
                    onClick={(event) =>
                      pressHeader(event, chosen, () =>
                        select({ type: 'rowPressed', row: rowIndex, extend: event.shiftKey })
                      )
                    }
                    onContextMenu={(event) => {
                      event.preventDefault();
                      if (!chosen) select({ type: 'rowPressed', row: rowIndex, extend: false });
                      openMenu(event.clientX, event.clientY);
                    }}
                    className="block h-[31px] w-full px-1"
                  >
                    {row}
                  </button>
                </th>
                {grid.columns.map((_column, columnIndex) => {
                  const at = { row: rowIndex, column: columnIndex };
                  const reference = cellName(grid, at);
                  const value = cellText(state, sheet.id, reference);
                  const selected = inRect(rect, at);
                  return (
                    <td
                      key={reference}
                      data-selected={selected && (several || selection?.whole) ? '' : undefined}
                      onPointerDown={(event) => {
                        if (event.button !== 0) return;
                        setMenu(null);
                        select({ type: 'cellPressed', at, extend: event.shiftKey });
                      }}
                      onMouseDown={(event) => {
                        // With Shift the caret stays where the selection began.
                        if (event.shiftKey && selection) event.preventDefault();
                      }}
                      onPointerEnter={(event) => {
                        if (event.buttons === 1) select({ type: 'cellReached', at });
                      }}
                      className={`border-r border-b border-gray-200 p-0 dark:border-gray-800 ${
                        selected && (several || selection?.whole)
                          ? 'bg-blue-50 dark:bg-blue-950/50'
                          : ''
                      }`}
                    >
                      <input
                        aria-label={reference}
                        value={value}
                        data-result={isResult(state, sheet.id, reference) ? '' : undefined}
                        onFocus={() => {
                          select({ type: 'cellEntered', at });
                          dispatch({ type: 'cellEntered', part: sheet.id, field: reference });
                        }}
                        readOnly={!supports(state, 'setText')}
                        onChange={(event) =>
                          dispatch({
                            type: 'typed',
                            part: sheet.id,
                            field: reference,
                            text: event.target.value,
                          })
                        }
                        onBlur={() =>
                          dispatch({ type: 'committed', part: sheet.id, field: reference })
                        }
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                        className={`block w-full bg-transparent px-2 py-1 text-gray-900 outline-none focus:ring-2 focus:ring-blue-500 focus:ring-inset dark:text-gray-100 ${
                          NUMERIC.test(value) ? 'text-right tabular-nums' : ''
                        }`}
                      />
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {menu && choices.length > 0 ? (
        <div
          role="menu"
          aria-label={selection?.whole === 'rows' ? 'Rows' : 'Columns'}
          data-testid="document-editor-grid-menu"
          className={`${menuClass()} fixed z-30 w-52`}
          style={{ left: menu.left, top: menu.top }}
        >
          {choices.map((choice) => (
            <MenuItem
              key={choice.label}
              role="menuitem"
              onClick={() => {
                setMenu(null);
                settle();
                const ops: EditOp[] = [choice.op];
                dispatch({ type: 'changed', ops });
                select({ type: 'cleared' });
              }}
            >
              {choice.label}
            </MenuItem>
          ))}
        </div>
      ) : null}
    </div>
  );
}
