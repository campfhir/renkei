/**
 * A connector's row on the Connectors page: when it shows its details.
 * Kept apart from the page's model, which reads the grant providers and so
 * stays on the server; this one is the browser's.
 */

/** What decides whether a connector's row shows its details. */
export interface RowDetails {
  /** The person's own press on the row, once they have made one. */
  chosen: boolean | null;
  /** Something on the row is added but not connected. */
  needsSetup: boolean;
  /** The address names this row (`/preferences/connectors#connector-<key>`). */
  addressed: boolean;
  /** A tour is on screen: what it points at has to be there. */
  touring: boolean;
}

/**
 * A row shows its details when it needs setting up, when a link led to
 * it, and while a tour runs; a connected row otherwise stays one line.
 * Once the person opens or closes it, their choice stands, except that a
 * tour still gets its target.
 */
export function rowShowsDetails(row: RowDetails): boolean {
  if (row.touring) return true;
  return row.chosen ?? (row.needsSetup || row.addressed);
}

/** File shares put away: how many of the organization's shares this person connected. */
export function sharesConnectedSummary(connected: number, total: number): string {
  if (connected === 0)
    return total === 1 ? 'Not connected yet' : `None of ${total} shares connected`;
  return connected === total && total === 1
    ? 'Connected'
    : `${connected} of ${total} shares connected`;
}
