/**
 * invariant: the description is the README's first stretch of plain prose, past
 * the title, badges, images, raw HTML, code and tables. Pure; the caller reads
 * the README.
 */

export const DESCRIPTION_MAX_CHARS = 300;

/**
 * why: tags are stripped until none are left: removing one can join the pieces
 * around it into another.
 */
function withoutTags(text: string): string {
  let current = text;
  for (let previous = ''; previous !== current;) {
    previous = current;
    current = current.replace(/<[^<>]*>/g, '');
  }
  // why: what is left is text with no complete tag; a stray bracket is not
  // markup worth keeping.
  return current.replace(/[<>]/g, '');
}

const plain = (line: string): string =>
  withoutTags(
    line
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]+/g, '')
  )
    .replace(/\s+/g, ' ')
    .trim();

/**
 * invariant: at most DESCRIPTION_MAX_CHARS; null when the README has no opening
 * prose.
 */
export function summarizeReadme(text: string): string | null {
  const paragraphs: string[][] = [[]];
  let fenced = false;
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const skip =
      /^#{1,6}\s/.test(line) ||
      /^(=+|-+)$/.test(line) ||
      /^[|>]/.test(line) ||
      /^<[^>]+>$/.test(line) ||
      /^(\[!\[|!\[|\[[^\]]+\]:\s)/.test(line);
    if (line === '' || skip) {
      if (paragraphs[paragraphs.length - 1]!.length > 0) paragraphs.push([]);
      continue;
    }
    paragraphs[paragraphs.length - 1]!.push(line);
  }
  for (const lines of paragraphs) {
    const prose = plain(lines.join(' '));
    if (prose.length < 12 || !/[a-z]/i.test(prose)) continue;
    if (prose.length <= DESCRIPTION_MAX_CHARS) return prose;
    const cut = prose.slice(0, DESCRIPTION_MAX_CHARS - 1);
    const sentence = cut.search(/[.!?][^.!?]*$/);
    return sentence > 80 ? cut.slice(0, sentence + 1) : `${cut.replace(/\s+\S*$/, '')}…`;
  }
  return null;
}
