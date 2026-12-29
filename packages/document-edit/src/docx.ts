/**
 * Word documents (.docx): the body's paragraphs and tables in order. A
 * paragraph is a part with one field, its words; its "layout" is its
 * paragraph style (Normal, Heading 1…), from the document's own styles.
 * A table, or a paragraph that holds more than words (a picture, a
 * field, a footnote mark), can be moved, copied and removed but is not
 * written in: rewriting its text would drop what it holds.
 *
 * Empty paragraphs are spacing, not parts: they stay where they are and
 * are not listed. A part's id is its place among the body's children
 * (`b12`), so an edit that adds, removes or moves a part changes the ids
 * after it; `moved` in the answer says where each went. Every operation
 * of one edit names parts by the ids the file had when it was opened.
 */

import { OfficePackage, mainPart } from './package';
import { summarize, type Done } from './pure';
import {
  EditError,
  type AppliedEdit,
  type DocumentEditor,
  type DocumentOutline,
  type EditOp,
  type OutlineLayout,
  type OutlinePart,
} from './types';
import {
  attr,
  child,
  clone,
  descendants,
  el,
  elements,
  isElement,
  path,
  setAttr,
  textNode,
  textOf,
  type XmlElement,
} from './xml';

/** What a paragraph can hold besides words that a rewrite would lose. */
const MORE_THAN_WORDS = [
  'w:drawing',
  'w:pict',
  'w:object',
  'w:fldChar',
  'w:fldSimple',
  'w:footnoteReference',
  'w:endnoteReference',
  'w:commentReference',
  'm:oMath',
];

/** The styles offered for a paragraph, by the name Word gives them, in this order. */
const OFFERED_STYLES = [
  'normal',
  'title',
  'subtitle',
  'heading 1',
  'heading 2',
  'heading 3',
  'list bullet',
  'list number',
  'quote',
];

interface Body {
  pack: OfficePackage;
  body: XmlElement;
  /**
   * Each part's element by the id it had when the file was opened: the
   * operations of one edit all name parts as the file was, however the
   * ones before them shifted things.
   */
  opened: Map<string, XmlElement>;
  styles: (OutlineLayout & { key: string; isDefault: boolean })[];
}

async function openBody(bytes: Uint8Array): Promise<Body> {
  const pack = await OfficePackage.open(bytes);
  const main = await mainPart(pack, 'word/document.xml');
  const root = await pack.root(main);
  const body = child(root, 'w:body');
  if (root.name !== 'w:document' || !body) {
    throw new EditError('UNREADABLE', 'The file is not a Word document.');
  }
  const styles: Body['styles'] = [];
  const stylesPart = await pack.related(main, 'styles');
  if (stylesPart && pack.has(stylesPart.target)) {
    for (const style of elements(await pack.root(stylesPart.target), 'w:style')) {
      if (attr(style, 'w:type') !== 'paragraph') continue;
      const id = attr(style, 'w:styleId');
      const name = attr(child(style, 'w:name'), 'w:val');
      if (!id || !name) continue;
      styles.push({
        id,
        name: name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()),
        key: name.toLowerCase(),
        isDefault: attr(style, 'w:default') === '1',
      });
    }
  }
  const opened = new Map(blocksOf(body).map((block) => [block.id, block.element]));
  return { pack, body, styles, opened };
}

function runsText(paragraph: XmlElement): string {
  let text = '';
  const walk = (parent: XmlElement) => {
    for (const node of parent.children) {
      if (!isElement(node)) continue;
      switch (node.name) {
        case 'w:t':
          text += textOf(node);
          break;
        case 'w:tab':
          text += '\t';
          break;
        case 'w:br':
        case 'w:cr':
          text += ' ';
          break;
        // Tracked deletions are not the document's words; nor are a
        // paragraph's own properties.
        case 'w:del':
        case 'w:pPr':
        case 'w:rPr':
          break;
        default:
          walk(node);
      }
    }
  };
  walk(paragraph);
  return text;
}

const holdsMore = (paragraph: XmlElement): boolean =>
  MORE_THAN_WORDS.some((name) => descendants(paragraph, name).length > 0);

interface Block {
  id: string;
  element: XmlElement;
  text: string;
}

/** The body's parts: paragraphs with words in them, and tables. */
function blocksOf(body: XmlElement): Block[] {
  const blocks: Block[] = [];
  elements(body).forEach((element, index) => {
    if (element.name === 'w:tbl') {
      blocks.push({ id: `b${index}`, element, text: '' });
    } else if (element.name === 'w:p') {
      const text = runsText(element);
      if (text.trim() !== '' || holdsMore(element)) blocks.push({ id: `b${index}`, element, text });
    }
  });
  return blocks;
}

function styleOf(document: Body, paragraph: XmlElement): Body['styles'][number] | null {
  const id = attr(path(paragraph, 'w:pPr', 'w:pStyle'), 'w:val');
  return (
    document.styles.find((style) => (id ? style.id === id : style.isDefault)) ??
    document.styles.find((style) => style.isDefault) ??
    null
  );
}

function offered(document: Body): Body['styles'] {
  return OFFERED_STYLES.flatMap((key) => document.styles.filter((style) => style.key === key));
}

function outlineOf(document: Body): DocumentOutline {
  const layouts = offered(document);
  const parts: OutlinePart[] = blocksOf(document.body).map((block) => {
    if (block.element.name === 'w:tbl') {
      const rows = elements(block.element, 'w:tr');
      const columns = rows[0] ? elements(rows[0], 'w:tc').length : 0;
      return {
        id: block.id,
        label: `Table, ${rows.length} × ${columns}`,
        layout: null,
        fields: [],
        notes: null,
        grid: null,
        editable: false,
      };
    }
    const style = styleOf(document, block.element);
    const heading = style ? /^(title|subtitle|heading \d)$/.test(style.key) : false;
    const writable = !holdsMore(block.element);
    return {
      id: block.id,
      label: block.text.trim().slice(0, 120) || 'Picture',
      // A style the list does not offer is shown as it is, and kept.
      layout: style && layouts.some((layout) => layout.id === style.id) ? style.id : null,
      fields: writable
        ? [
            {
              id: 't',
              role: heading ? ('heading' as const) : ('paragraph' as const),
              text: block.text,
            },
          ]
        : [],
      notes: null,
      grid: null,
      editable: writable,
    };
  });
  return {
    kind: 'document',
    parts,
    layouts: layouts.map(({ id, name }) => ({ id, name })),
    supports: ['move', 'remove', 'duplicate', 'add', 'setText', 'setLayout'],
  };
}

function blockOf(document: Body, id: string): { block: Block; index: number; blocks: Block[] } {
  const blocks = blocksOf(document.body);
  const element = document.opened.get(id);
  const index = element ? blocks.findIndex((block) => block.element === element) : -1;
  if (index === -1) throw new EditError('NO_SUCH_TARGET', 'The document has no such paragraph.');
  return { block: blocks[index], index, blocks };
}

/** Writes a paragraph's words as one run in the look of its first. */
function writeParagraph(paragraph: XmlElement, text: string): void {
  const properties = child(paragraph, 'w:pPr');
  const firstRun = descendants(paragraph, 'w:r')[0];
  const look = firstRun ? child(firstRun, 'w:rPr') : null;
  const run: XmlElement[] = [];
  // A tab is its own element; the words between tabs are text.
  text
    .replace(/[\r\n]+/g, ' ')
    .split('\t')
    .forEach((piece, index) => {
      if (index > 0) run.push(el('w:tab'));
      if (piece !== '') run.push(el('w:t', { 'xml:space': 'preserve' }, [textNode(piece)]));
    });
  paragraph.children = [
    ...(properties ? [properties] : []),
    el('w:r', {}, [...(look ? [clone(look)] : []), ...run]),
  ];
}

function setStyle(paragraph: XmlElement, styleId: string): void {
  let properties = child(paragraph, 'w:pPr');
  if (!properties) {
    properties = el('w:pPr');
    paragraph.children.unshift(properties);
  }
  const style = child(properties, 'w:pStyle');
  if (style) setAttr(style, 'w:val', styleId);
  // The schema wants the style first among a paragraph's properties.
  else properties.children.unshift(el('w:pStyle', { 'w:val': styleId }));
}

/** Puts `element` among the body's children where the listed part `to` will be. */
function place(document: Body, element: XmlElement, to: number): void {
  const blocks = blocksOf(document.body);
  const before = blocks[to]?.element ?? null;
  if (before) {
    document.body.children.splice(document.body.children.indexOf(before), 0, element);
    return;
  }
  // Last: after the last part, before the section properties that close the body.
  const last = blocks[blocks.length - 1]?.element;
  const at = last
    ? document.body.children.indexOf(last) + 1
    : document.body.children.findIndex((node) => isElement(node) && node.name === 'w:sectPr');
  document.body.children.splice(at === -1 ? document.body.children.length : at, 0, element);
}

function applyOp(document: Body, op: EditOp): Done {
  switch (op.op) {
    case 'setText': {
      const { block, index } = blockOf(document, op.part);
      if (block.element.name !== 'w:p' || holdsMore(block.element) || op.field !== 't') {
        throw new EditError('UNSUPPORTED', 'This part of the document is not written in here.');
      }
      if (op.text.trim() === '') {
        throw new EditError('INVALID', 'A paragraph needs words; remove it instead.');
      }
      writeParagraph(block.element, op.text);
      return { op: op.op, text: `Edited paragraph ${index + 1}` };
    }
    case 'move': {
      const { block, index, blocks } = blockOf(document, op.part);
      if (op.to >= blocks.length) throw new EditError('INVALID', 'There is no such place.');
      document.body.children.splice(document.body.children.indexOf(block.element), 1);
      place(document, block.element, op.to);
      return { op: op.op, text: `Moved paragraph ${index + 1} to ${op.to + 1}` };
    }
    case 'remove': {
      const { block, index, blocks } = blockOf(document, op.part);
      if (blocks.length === 1) {
        throw new EditError('INVALID', 'A document keeps at least one paragraph.');
      }
      if (path(block.element, 'w:pPr', 'w:sectPr')) {
        throw new EditError('UNSUPPORTED', 'This paragraph ends a section and stays.');
      }
      document.body.children.splice(document.body.children.indexOf(block.element), 1);
      return { op: op.op, text: `Removed paragraph ${index + 1}` };
    }
    case 'duplicate': {
      const { block, index } = blockOf(document, op.part);
      const copy = clone(block.element);
      // A section break is not copied with the paragraph that carries it.
      const properties = child(copy, 'w:pPr');
      if (properties) {
        properties.children = properties.children.filter(
          (node) => !isElement(node) || node.name !== 'w:sectPr'
        );
      }
      document.body.children.splice(document.body.children.indexOf(block.element) + 1, 0, copy);
      return { op: op.op, text: `Duplicated paragraph ${index + 1}` };
    }
    case 'add': {
      const text = (op.text ?? '').trim() === '' ? 'New paragraph' : (op.text ?? '');
      const after = op.after === null ? null : blockOf(document, op.after);
      const paragraph = el('w:p');
      // A new paragraph reads like the one it follows, unless that is a heading or a table.
      const neighbour = after?.block.element.name === 'w:p' ? after.block.element : null;
      const neighbourStyle = neighbour ? styleOf(document, neighbour) : null;
      const model =
        neighbour && neighbourStyle && !/^(title|subtitle|heading \d)$/.test(neighbourStyle.key)
          ? neighbour
          : null;
      const properties = model ? child(model, 'w:pPr') : null;
      if (properties) {
        const copied = clone(properties);
        copied.children = copied.children.filter(
          (node) => !isElement(node) || node.name !== 'w:sectPr'
        );
        paragraph.children.push(copied);
      }
      const look = model ? child(descendants(model, 'w:r')[0], 'w:rPr') : null;
      paragraph.children.push(el('w:r', {}, look ? [clone(look)] : []));
      writeParagraph(paragraph, text);
      if (op.layout) {
        if (!offered(document).some((style) => style.id === op.layout)) {
          throw new EditError('NO_SUCH_TARGET', 'The document has no such style.');
        }
        setStyle(paragraph, op.layout);
      }
      const to = after ? after.index + 1 : 0;
      place(document, paragraph, to);
      return { op: op.op, text: `Added paragraph ${to + 1}` };
    }
    case 'setLayout': {
      const { block, index } = blockOf(document, op.part);
      if (block.element.name !== 'w:p') {
        throw new EditError('UNSUPPORTED', 'A table has no paragraph style.');
      }
      if (!offered(document).some((style) => style.id === op.layout)) {
        throw new EditError('NO_SUCH_TARGET', 'The document has no such style.');
      }
      setStyle(block.element, op.layout);
      return { op: op.op, text: `Changed the style of paragraph ${index + 1}` };
    }
    default:
      throw new EditError('UNSUPPORTED', 'A document does not take that change.');
  }
}

export const docxEditor: DocumentEditor = {
  kind: 'document',
  extensions: ['docx'],
  async read(bytes) {
    return outlineOf(await openBody(bytes));
  },
  async apply(bytes, ops): Promise<AppliedEdit> {
    const document = await openBody(bytes);
    // Each part is followed by its element, which keeps its identity
    // through every operation while its id (its place) changes.
    const before = blocksOf(document.body);
    const done: Done[] = [];
    for (const op of ops) done.push(applyOp(document, op));
    const after = blocksOf(document.body);
    const moved: Record<string, string | null> = {};
    for (const block of before) {
      const now = after.find((candidate) => candidate.element === block.element)?.id ?? null;
      if (now !== block.id) moved[block.id] = now;
    }
    return {
      bytes: await document.pack.save(),
      outline: outlineOf(document),
      summary: summarize(done),
      moved,
    };
  },
};
