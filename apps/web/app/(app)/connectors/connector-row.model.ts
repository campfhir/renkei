/**
 * why: kept apart from the page's model, which reads the grant providers and
 * so stays on the server; this one is the browser's.
 */

export interface RowDetails {
  /**
   * invariant: the person's own press on the row; null until they have made
   * one.
   */
  chosen: boolean | null;
  /** invariant: something on the row is added but not connected. */
  needsSetup: boolean;
  /** invariant: the address names this row (`/connectors#connector-<key>`). */
  addressed: boolean;
  /** why: a tour is on screen, and what it points at has to be there. */
  touring: boolean;
}

/**
 * invariant: a row shows its details when it needs setting up, when a link
 * led to it, and while a tour runs; a connected row otherwise stays one line.
 * Once the person opens or closes it, their choice stands, except that a tour
 * still gets its target.
 */
export function rowShowsDetails(row: RowDetails): boolean {
  if (row.touring) return true;
  return row.chosen ?? (row.needsSetup || row.addressed);
}

export function sharesConnectedSummary(connected: number, total: number): string {
  if (connected === 0)
    return total === 1 ? 'Not connected yet' : `None of ${total} shares connected`;
  return connected === total && total === 1
    ? 'Connected'
    : `${connected} of ${total} shares connected`;
}
