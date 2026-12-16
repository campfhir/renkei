/**
 * why: copying out of rendered Markdown hands the clipboard whatever the
 * browser makes of the DOM. For a table that is tab-separated cells at best
 * and, on the narrow-screen card layout, one bare value per line with no
 * column names. Writing each selected table back out as GitHub-flavored
 * Markdown makes it paste into a ticket, a wiki page or another chat as a
 * table again.
 */

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'PRE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'UL',
  'OL',
  'BLOCKQUOTE',
  'HR',
]);

function touchesTable(fragment: DocumentFragment): boolean {
  return fragment.querySelector('table, tr, td, th') !== null;
}

/** why: one line, with pipes escaped, so a cell's text does not split its row. */
function cellText(cell: Element): string {
  return (cell.textContent ?? '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');
}

function isCell(node: Element): boolean {
  return node.tagName === 'TD' || node.tagName === 'TH';
}

/**
 * vendor: a selection that stays inside one row clones its cells with no
 * row around them (the row is the range's common ancestor, which
 * cloneContents leaves out), so a node holding cells directly counts as a
 * row itself.
 */
function tableRows(container: Element | DocumentFragment): (Element | DocumentFragment)[] {
  if (container instanceof Element && container.tagName === 'TR') return [container];
  if ([...container.children].some(isCell)) return [container];
  return [...container.querySelectorAll('tr')];
}

const TABLE_PARTS = new Set(['TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR']);

/**
 * vendor: a clone of a selection that starts and ends inside one table
 * holds rows, row groups or cells directly, with no table around them.
 */
function isTableLike(node: Element | DocumentFragment): boolean {
  if (node instanceof Element && TABLE_PARTS.has(node.tagName)) return true;
  return [...node.children].some((child) => isCell(child) || TABLE_PARTS.has(child.tagName));
}

/**
 * why: when no <th> cells were selected the header row comes from the
 * data-label each body cell carries, so a selection that starts in the
 * middle of a table still pastes with its column names.
 */
function tableToMarkdown(table: Element | DocumentFragment): string {
  const rows = tableRows(table);
  let header: string[] = [];
  const body: string[][] = [];
  for (const row of rows) {
    const cells = [...row.children].filter(isCell);
    if (cells.length === 0) continue;
    if (header.length === 0 && cells.every((cell) => cell.tagName === 'TH')) {
      header = cells.map(cellText);
      continue;
    }
    body.push(cells.map(cellText));
  }
  // why: one lone cell reads better as its text than as a one-column table.
  const cellCount = header.length + body.reduce((count, row) => count + row.length, 0);
  if (cellCount === 1) return (header[0] ?? body[0]?.[0] ?? '').replace(/\\\|/g, '|');
  if (header.length === 0 && body.length > 0) {
    const firstRow = rows.find((row) => [...row.children].some((cell) => cell.tagName === 'TD'));
    const labels = [...(firstRow?.children ?? [])]
      .filter((cell) => cell.tagName === 'TD')
      .map((cell) => cell.getAttribute('data-label') ?? '');
    if (labels.some(Boolean)) header = labels;
  }
  const width = Math.max(header.length, ...body.map((row) => row.length));
  if (width === 0) return '';
  const pad = (row: string[]) => [...row, ...Array<string>(width - row.length).fill('')];
  const line = (row: string[]) => `| ${pad(row).join(' | ')} |`;
  const lines = [line(header), line(Array<string>(width).fill('---')), ...body.map(line)];
  return lines.join('\n');
}

function serialize(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? '';
  if (node instanceof Element) {
    if (node.tagName === 'BR') return '\n';
  } else if (!(node instanceof DocumentFragment)) {
    return '';
  }
  if (isTableLike(node)) return `\n${tableToMarkdown(node)}\n`;
  const tag = node instanceof Element ? node.tagName : '';
  const inner = [...node.childNodes].map(serialize).join('');
  if (tag === 'LI') return `${inner}\n`;
  if (BLOCK_TAGS.has(tag)) return `\n${inner}\n`;
  return inner;
}

/**
 * invariant: returns false, having done nothing, when the selection holds
 * no table, so the browser's own copy runs instead.
 */
export function copySelectionWithMarkdownTables(event: ClipboardEvent): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
  if (!event.clipboardData) return false;
  const fragment = selection.getRangeAt(0).cloneContents();
  if (!touchesTable(fragment)) return false;
  const text = serialize(fragment)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const holder = document.createElement('div');
  holder.appendChild(fragment);
  event.clipboardData.setData('text/plain', text);
  event.clipboardData.setData('text/html', holder.innerHTML);
  event.preventDefault();
  return true;
}
