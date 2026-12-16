/**
 * why: the page reads one row past the page (PAGE_SIZE + 1) so it knows
 * whether a next page exists without counting every run.
 *
 * invariant: the page number rides in the URL (?page=) beside the status tab
 * and the search, so a page stays linkable. The tab's and the search's links
 * carry no page, so changing either starts again from page 1.
 */

export const PAGE_SIZE = 50;

export function pageFromParam(raw: string | undefined): number {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return 1;
  const page = Number(raw.trim());
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

export function pageQuery(page: number): { limit: number; offset: number } {
  return { limit: PAGE_SIZE + 1, offset: (page - 1) * PAGE_SIZE };
}

export interface RunsPageWindow<T> {
  rows: T[];
  page: number;
  hasPrevious: boolean;
  hasNext: boolean;
  /** example: "51–100". Null when the page is empty. */
  range: string | null;
}

export function pageWindow<T>(fetched: readonly T[], page: number): RunsPageWindow<T> {
  const rows = fetched.slice(0, PAGE_SIZE);
  const first = (page - 1) * PAGE_SIZE + 1;
  return {
    rows,
    page,
    hasPrevious: page > 1,
    hasNext: fetched.length > PAGE_SIZE,
    range: rows.length > 0 ? `${first}–${first + rows.length - 1}` : null,
  };
}

export function runsPageHref(
  basePath: string,
  { status, q, page }: { status?: string; q?: string; page: number }
): string {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (q) params.set('q', q);
  if (page > 1) params.set('page', String(page));
  const search = params.toString();
  return search ? `${basePath}?${search}` : basePath;
}

/**
 * why: null when the URL already says what is typed. Replacing the URL with
 * itself is not only a wasted request, it lands in the middle of whatever the
 * person does next and takes a click on a run away from them.
 */
export function runsSearchHref(
  basePath: string,
  search: { status?: string; typed: string; inUrl: string }
): string | null {
  const q = search.typed.trim();
  if (q === search.inUrl.trim()) return null;
  return runsPageHref(basePath, { status: search.status, q: q || undefined, page: 1 });
}
