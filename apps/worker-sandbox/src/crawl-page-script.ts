/**
 * why: run inside the browser via `page.evaluate`, so (like
 * browser-page-script.ts) it is one self-contained function with every
 * helper nested, shipped by source.
 *
 * invariant: `text` is the page as a person reads it, from its `<main>`
 * landmark when the region says so (or, on 'auto', when there is exactly
 * one with real text in it), so the header, nav, footer and cookie banner
 * a snapshot repeats on every page are left out. Tables are taken out of
 * the text and kept in `tables`, as rows of cell text under their header
 * cells. Rows a person cannot see (a collapsed "expand" detail row),
 * icon-font text ("expand_more") and anything aria-hidden are skipped, so
 * a field table reads as its fields.
 *
 * security: `links` is every link's absolute URL. Which of them the
 * recipe allows is checked in the worker, never here.
 */

import type { Page } from 'playwright-core';

/**
 * security: the source is evaluated to a handle on the function, and that
 * is called with the argument Playwright serializes, so nothing a caller
 * passes ever becomes code.
 *
 * vendor: `page.evaluate(string, arg)` would ignore the argument.
 */
export async function callInPage<T>(page: Page, source: string, arg: unknown): Promise<T> {
  const fn = await page.evaluateHandle(source);
  try {
    // why: the handle is the function the source evaluated to; Playwright types it as unknown.
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    return (await fn.evaluate((f, a) => (f as (input: unknown) => unknown)(a), arg)) as T;
  } finally {
    await fn.dispose().catch(() => undefined);
  }
}

export interface CrawledTable {
  headers: string[];
  rows: string[][];
}

export interface CrawlPageExtract {
  title: string;
  /** invariant: 'main' when the text came from the page's <main> landmark. */
  region: 'main' | 'page';
  text: string;
  textTruncated: boolean;
  tables: CrawledTable[];
  links: string[];
}

export interface CrawlExtractLimits {
  region: 'auto' | 'main' | 'page';
  maxTextChars: number;
  maxTables: number;
  maxRows: number;
}

/**
 * why: an expression that evaluates to the function, so callInPage passes
 * the limits as data, never written into the source. See pageScriptSource
 * for why a string at all: the `__name` shim.
 */
export const CRAWL_EXTRACT_SOURCE = `(() => { const __name = (fn) => fn; return ${extractCrawlPageInPage.toString()}; })()`;

export function extractCrawlPageInPage(limits: CrawlExtractLimits): CrawlPageExtract {
  const MAX_LINKS = 2000;
  const CELL_MAX = 2000;

  function hidden(element: Element): boolean {
    if (element.closest('[aria-hidden="true"], script, style, noscript, template')) return true;
    if (/(^|\s)material-(icons|symbols)/.test(element.getAttribute('class') ?? '')) return true;
    if (element instanceof HTMLElement && element.offsetParent === null) {
      // vendor: display:none (or a detached-looking subtree) has no
      // offsetParent; a fixed element has none either, so fall back to its
      // computed style.
      const style = getComputedStyle(element);
      if (style.position !== 'fixed' || style.display === 'none') return true;
    }
    return false;
  }

  function textOf(element: Element): string {
    const parts: string[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || hidden(parent)) continue;
      const value = node.textContent ?? '';
      if (value.trim()) parts.push(value);
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, CELL_MAX);
  }

  const mains = [...document.querySelectorAll('main, [role="main"]')];
  const mainEl = mains.length === 1 ? mains[0] : null;
  const useMain =
    limits.region === 'main'
      ? mainEl !== null
      : limits.region === 'auto'
        ? mainEl !== null && (mainEl.textContent ?? '').trim().length >= 40
        : false;
  const root: Element = useMain && mainEl ? mainEl : document.body;

  const tables: CrawledTable[] = [];
  const tableEls = [...root.querySelectorAll('table')].filter(
    (table) => !hidden(table) && !table.parentElement?.closest('table')
  );
  for (const table of tableEls.slice(0, limits.maxTables)) {
    const rows = [...table.querySelectorAll('tr')].filter(
      (row) => row.closest('table') === table && !hidden(row)
    );
    let headers: string[] = [];
    const body: string[][] = [];
    for (const row of rows) {
      const cells = [...row.children].filter(
        (cell) => cell.tagName === 'TD' || cell.tagName === 'TH'
      );
      const values = cells.map(textOf);
      if (values.every((value) => value === '')) continue;
      const isHeader =
        headers.length === 0 &&
        body.length === 0 &&
        (row.closest('thead') !== null || cells.every((cell) => cell.tagName === 'TH'));
      if (isHeader) headers = values;
      else if (body.length < limits.maxRows) body.push(values);
    }
    // why: trailing empty columns (an icon-only "expand" column) carry nothing.
    let width = Math.max(headers.length, ...body.map((row) => row.length), 0);
    while (
      width > 0 &&
      (headers[width - 1] ?? '') === '' &&
      body.every((row) => (row[width - 1] ?? '') === '')
    ) {
      width -= 1;
    }
    tables.push({
      headers: headers.slice(0, width),
      rows: body.map((row) => row.slice(0, width)),
    });
  }

  const restore: [HTMLElement, string][] = [];
  const quiet = [
    ...tableEls,
    ...root.querySelectorAll(
      '[aria-hidden="true"], [class*="material-icons"], [class*="material-symbols"]'
    ),
  ];
  for (const element of quiet) {
    if (element instanceof HTMLElement) {
      restore.push([element, element.style.display]);
      element.style.display = 'none';
    }
  }
  const raw = root instanceof HTMLElement ? root.innerText : (root.textContent ?? '');
  for (const [element, display] of restore) element.style.display = display;
  const lines = raw
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line, index, all) => line !== '' || (index > 0 && all[index - 1] !== ''));
  const joined = lines.join('\n').trim();

  const links: string[] = [];
  for (const anchor of document.querySelectorAll('a[href]')) {
    if (links.length >= MAX_LINKS) break;
    if (!(anchor instanceof HTMLAnchorElement)) continue;
    const href = anchor.href;
    if (href && !links.includes(href)) links.push(href);
  }

  return {
    title: document.title,
    region: useMain ? 'main' : 'page',
    text: joined.slice(0, limits.maxTextChars),
    textTruncated: joined.length > limits.maxTextChars,
    tables,
    links,
  };
}

export interface LinkHarvestLimits {
  /** invariant: scroll steps across all scrollers, in total. */
  maxSteps: number;
  /** why: the pause after each step lets a lazy list render. */
  stepWaitMs: number;
  /** invariant: wall-clock bound on the whole harvest. */
  maxMs: number;
  maxLinks: number;
}

export const LINK_HARVEST_SOURCE = `(() => { const __name = (fn) => fn; return ${harvestLinksInPage.toString()}; })()`;

/**
 * vendor: a virtual list (an index of hundreds of entries) renders only
 * the rows in view and drops the rest, so its links exist only as it
 * scrolls. Each step collects what is rendered, then moves every
 * scrollable area (the page itself and any overflow container) on by most
 * of its height, until all are at their end or a bound is reached.
 */
export async function harvestLinksInPage(limits: LinkHarvestLimits): Promise<string[]> {
  const found = new Set<string>();
  const collect = () => {
    for (const anchor of document.querySelectorAll('a[href]')) {
      if (found.size >= limits.maxLinks) return;
      if (anchor instanceof HTMLAnchorElement && anchor.href) found.add(anchor.href);
    }
  };
  const scrollers = (): Element[] => {
    const list: Element[] = [document.scrollingElement ?? document.documentElement];
    for (const element of document.querySelectorAll('*')) {
      if (element.scrollHeight <= element.clientHeight + 10) continue;
      const overflow = getComputedStyle(element).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') list.push(element);
    }
    return list;
  };
  const started = Date.now();
  collect();
  for (let step = 0; step < limits.maxSteps; step += 1) {
    if (Date.now() - started > limits.maxMs || found.size >= limits.maxLinks) break;
    let moved = false;
    for (const element of scrollers()) {
      const before = element.scrollTop;
      element.scrollTop = before + Math.max(200, Math.floor(element.clientHeight * 0.8));
      if (element.scrollTop > before) moved = true;
    }
    if (!moved) break;
    await new Promise((resolve) => setTimeout(resolve, limits.stepWaitMs));
    collect();
  }
  return [...found];
}
