/**
 * Text in a DrawingML text body (`p:txBody`, as slides and notes hold
 * it): reading it as lines, and writing lines back while keeping what the
 * person did not touch. A paragraph whose words are unchanged keeps its
 * element whole, bold runs and all; a new or changed line takes the
 * paragraph and run properties of the paragraph it replaces or follows,
 * so a bullet stays a bullet of its level in its font.
 */

import { child, clone, el, elements, isElement, textNode, textOf, type XmlElement } from './xml';

function paragraphText(paragraph: XmlElement): string {
  let text = '';
  for (const node of paragraph.children) {
    if (!isElement(node)) continue;
    if (node.name === 'a:r' || node.name === 'a:fld') {
      const run = child(node, 'a:t');
      if (run) text += textOf(run);
    } else if (node.name === 'a:br') {
      // A line break inside a paragraph reads as a space: a line of the
      // text is a paragraph, and writing it back makes one paragraph.
      text += ' ';
    }
  }
  return text;
}

export function readTextBody(body: XmlElement): string {
  return elements(body, 'a:p').map(paragraphText).join('\n');
}

/** The properties a new run in this paragraph should have, or null. */
function runProperties(paragraph: XmlElement): XmlElement | null {
  for (const run of elements(paragraph)) {
    if (run.name !== 'a:r' && run.name !== 'a:fld') continue;
    const properties = child(run, 'a:rPr');
    if (properties) return clone(properties);
  }
  const end = child(paragraph, 'a:endParaRPr');
  if (!end) return null;
  return { ...clone(end), name: 'a:rPr' };
}

function paragraphLike(template: XmlElement | null, line: string): XmlElement {
  const children: XmlElement[] = [];
  const properties = template ? child(template, 'a:pPr') : null;
  if (properties) children.push(clone(properties));
  const run = template ? runProperties(template) : null;
  if (line !== '') {
    children.push(el('a:r', {}, [...(run ? [run] : []), el('a:t', {}, [textNode(line)])]));
  } else if (run) {
    children.push({ ...run, name: 'a:endParaRPr' });
  }
  return el('a:p', {}, children);
}

/**
 * Which old lines survive in the new text, as pairs of indexes: the
 * longest run of lines the two have in common, in order.
 */
function keptLines(before: string[], after: string[]): Map<number, number> {
  const rows = before.length;
  const columns = after.length;
  const length: number[][] = Array.from({ length: rows + 1 }, () => new Array(columns + 1).fill(0));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = columns - 1; j >= 0; j -= 1) {
      length[i][j] =
        before[i] === after[j]
          ? length[i + 1][j + 1] + 1
          : Math.max(length[i + 1][j], length[i][j + 1]);
    }
  }
  const kept = new Map<number, number>();
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    if (before[i] === after[j]) {
      kept.set(j, i);
      i += 1;
      j += 1;
    } else if (length[i + 1][j] >= length[i][j + 1]) i += 1;
    else j += 1;
  }
  return kept;
}

export function writeTextBody(body: XmlElement, text: string): void {
  const paragraphs = elements(body, 'a:p');
  const before = paragraphs.map(paragraphText);
  const after = text.replace(/\r\n?/g, '\n').split('\n');
  const kept = keptLines(before, after);
  const written: XmlElement[] = [];
  // A changed line is modelled on the old paragraph at its place among
  // the changed ones, else on the nearest one before it.
  let cursor = 0;
  after.forEach((line, index) => {
    const same = kept.get(index);
    if (same !== undefined) {
      written.push(paragraphs[same]);
      cursor = same + 1;
      return;
    }
    const template = paragraphs[Math.min(cursor, paragraphs.length - 1)] ?? null;
    if (cursor < paragraphs.length && ![...kept.values()].includes(cursor)) cursor += 1;
    written.push(paragraphLike(template, line));
  });
  const first = paragraphs[0];
  const at = first ? body.children.indexOf(first) : body.children.length;
  body.children = body.children.filter((node) => !isElement(node) || node.name !== 'a:p');
  body.children.splice(Math.min(at, body.children.length), 0, ...written);
}
