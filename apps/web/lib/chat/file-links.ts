/**
 * A reply's reference to a file in the checkout, as the model is told to
 * write one in a code project (CODE_BRIEF, request-builder.ts): a Markdown
 * link whose target is the repository-relative path and, where a place in
 * the file matters, a position after `#` — `src/app.ts#L42`,
 * `src/app.ts#L42C7`, `src/app.ts#L42-L58`. The chat draws such a link as
 * a press that opens the file there in the code pane (markdown.tsx).
 *
 * Only a relative path is one: anything with a scheme, a host, a leading
 * slash, a query or a `..` segment is an ordinary link or nothing, so a
 * reply cannot name a file outside the checkout this way.
 */

export interface FileLink {
  /** Repository-relative, forward slashes, no leading `./`. */
  path: string;
  /** 1-based; null when the link names the file alone. */
  line: number | null;
  /** 1-based; null when the link names a whole line. */
  column: number | null;
  /** The last line of a range, when the link gives one past `line`. */
  endLine: number | null;
}

const POSITION = /^L(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C\d+)?)?$/;
/** `path:12` and `path:12:5`, the way an editor or a compiler prints a place. */
const COLON_SUFFIX = /^(.*?):(\d+)(?::(\d+))?$/;
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;

function positive(digits: string | undefined): number | null {
  if (!digits) return null;
  const value = Number(digits);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function decoded(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/** The file a link's target names, or null when the target is not a checkout file. */
export function parseFileLink(href: string | undefined | null): FileLink | null {
  if (!href) return null;
  const raw = href.trim();
  if (!raw || raw.startsWith('#') || raw.startsWith('/') || raw.startsWith('\\')) return null;
  if (SCHEME.test(raw) || raw.includes('?')) return null;

  const hashAt = raw.indexOf('#');
  const fragment = hashAt === -1 ? '' : raw.slice(hashAt + 1);
  let path = decoded(hashAt === -1 ? raw : raw.slice(0, hashAt));
  if (path === null) return null;

  let line: number | null = null;
  let column: number | null = null;
  let endLine: number | null = null;
  if (fragment) {
    const match = POSITION.exec(fragment);
    // A fragment that is not a position is a page anchor: not a file link.
    if (!match) return null;
    line = positive(match[1]);
    column = positive(match[2]);
    endLine = positive(match[3]);
  } else {
    const match = COLON_SUFFIX.exec(path);
    if (match) {
      path = match[1];
      line = positive(match[2]);
      column = positive(match[3]);
    }
  }

  path = path.replace(/^(\.\/)+/, '');
  if (!path || path.endsWith('/') || path.includes('\\')) return null;
  const segments = path.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return null;
  }
  if (line === null) return { path, line: null, column: null, endLine: null };
  return { path, line, column, endLine: endLine !== null && endLine > line ? endLine : null };
}

/** How a link reads when shown as text: `src/app.ts:42:7`. */
export function fileLinkLabel(link: FileLink): string {
  if (link.line === null) return link.path;
  if (link.endLine !== null) return `${link.path}:${link.line}-${link.endLine}`;
  return link.column === null
    ? `${link.path}:${link.line}`
    : `${link.path}:${link.line}:${link.column}`;
}

/** Where a 1-based line and column sit in `text`, as an offset a text area selects from. */
export function offsetOfPlace(text: string, line: number, column: number): number {
  let start = 0;
  for (let current = 1; current < line; current++) {
    const next = text.indexOf('\n', start);
    if (next === -1) return text.length;
    start = next + 1;
  }
  const end = text.indexOf('\n', start);
  const lineEnd = end === -1 ? text.length : end;
  return Math.min(start + Math.max(column - 1, 0), lineEnd);
}
