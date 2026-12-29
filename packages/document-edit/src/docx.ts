/**
 * Word documents (.docx): the body's paragraphs and tables in order. A
 * paragraph is a part with one field, its words; its "layout" is what
 * kind of block it is — text, a heading, a list item, a quote — which
 * the document says with a paragraph style or a numbering, in its own
 * look where it has one. A kind the document has no style for gets a
 * plain one added. A block is also set further in or out: a list item
 * by its level, any other by its left indent.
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

import { OfficePackage, REL, mainPart } from './package';
import { summarize, type Done } from './pure';
import {
  EditError,
  type AppliedEdit,
  type DocumentEditor,
  type DocumentOutline,
  type EditOp,
  type OutlinePart,
} from './types';
import {
  attr,
  child,
  clone,
  descendants,
  el,
  elements,
  insertAfter,
  isElement,
  parseXml,
  path,
  removeAttr,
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

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NUMBERING_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml';
/** One step of indent, in twentieths of a point: half an inch. */
const STEP = 720;
const MAX_LEVEL = 8;

type BlockKind =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'title'
  | 'subtitle'
  | 'bullet'
  | 'numbered'
  | 'quote';

/**
 * The kinds of block, in the order they are offered. `style` is the name
 * Word gives the style that says it; `look` is the plain style added to
 * a document that has none by that name.
 */
const KINDS: { id: BlockKind; name: string; style: string; styleId: string; look: string }[] = [
  { id: 'paragraph', name: 'Text', style: 'normal', styleId: 'Normal', look: '' },
  {
    id: 'heading1',
    name: 'Heading 1',
    style: 'heading 1',
    styleId: 'Heading1',
    look: '<w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr>',
  },
  {
    id: 'heading2',
    name: 'Heading 2',
    style: 'heading 2',
    styleId: 'Heading2',
    look: '<w:pPr><w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr>',
  },
  {
    id: 'heading3',
    name: 'Heading 3',
    style: 'heading 3',
    styleId: 'Heading3',
    look: '<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr>',
  },
  {
    id: 'title',
    name: 'Title',
    style: 'title',
    styleId: 'Title',
    look: '<w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:sz w:val="56"/></w:rPr>',
  },
  {
    id: 'subtitle',
    name: 'Subtitle',
    style: 'subtitle',
    styleId: 'Subtitle',
    look: '<w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:color w:val="595959"/><w:sz w:val="28"/></w:rPr>',
  },
  { id: 'bullet', name: 'Bulleted list', style: 'list bullet', styleId: '', look: '' },
  { id: 'numbered', name: 'Numbered list', style: 'list number', styleId: '', look: '' },
  {
    id: 'quote',
    name: 'Quote',
    style: 'quote',
    styleId: 'Quote',
    look: '<w:pPr><w:spacing w:before="160" w:after="160"/><w:ind w:left="720" w:right="720"/></w:pPr><w:rPr><w:i/><w:color w:val="404040"/></w:rPr>',
  },
];

const isList = (kind: BlockKind | null): kind is 'bullet' | 'numbered' =>
  kind === 'bullet' || kind === 'numbered';
const isHeading = (kind: BlockKind | null): boolean =>
  kind !== null && /^(title|subtitle|heading\d)$/.test(kind);

/** A paragraph's properties in the order the schema wants them. */
const PROPERTY_ORDER = [
  'w:pStyle',
  'w:keepNext',
  'w:keepLines',
  'w:pageBreakBefore',
  'w:framePr',
  'w:widowControl',
  'w:numPr',
  'w:suppressLineNumbers',
  'w:pBdr',
  'w:shd',
  'w:tabs',
  'w:suppressAutoHyphens',
  'w:kinsoku',
  'w:wordWrap',
  'w:overflowPunct',
  'w:topLinePunct',
  'w:autoSpaceDE',
  'w:autoSpaceDN',
  'w:bidi',
  'w:adjustRightInd',
  'w:snapToGrid',
  'w:spacing',
  'w:ind',
  'w:contextualSpacing',
  'w:mirrorIndents',
  'w:suppressOverlap',
  'w:jc',
  'w:textDirection',
  'w:textAlignment',
  'w:textboxTightWrap',
  'w:outlineLvl',
  'w:divId',
  'w:cnfStyle',
  'w:rPr',
  'w:sectPr',
  'w:pPrChange',
];

interface Style {
  id: string;
  /** The style's name as Word keeps it, in lower case. */
  key: string;
  isDefault: boolean;
}

interface Body {
  pack: OfficePackage;
  body: XmlElement;
  /**
   * Each part's element by the id it had when the file was opened: the
   * operations of one edit all name parts as the file was, however the
   * ones before them shifted things.
   */
  opened: Map<string, XmlElement>;
  main: string;
  styles: Style[];
  stylesRoot: XmlElement | null;
  /** The numbering part's root, once it is there. */
  numbering: XmlElement | null;
}

async function openBody(bytes: Uint8Array): Promise<Body> {
  const pack = await OfficePackage.open(bytes);
  const main = await mainPart(pack, 'word/document.xml');
  const root = await pack.root(main);
  const body = child(root, 'w:body');
  if (root.name !== 'w:document' || !body) {
    throw new EditError('UNREADABLE', 'The file is not a Word document.');
  }
  const styles: Style[] = [];
  const stylesPart = await pack.related(main, 'styles');
  const stylesRoot =
    stylesPart && pack.has(stylesPart.target) ? await pack.root(stylesPart.target) : null;
  const numberingPart = await pack.related(main, 'numbering');
  const numbering =
    numberingPart && pack.has(numberingPart.target) ? await pack.root(numberingPart.target) : null;
  if (stylesRoot) {
    for (const style of elements(stylesRoot, 'w:style')) {
      if (attr(style, 'w:type') !== 'paragraph') continue;
      const id = attr(style, 'w:styleId');
      const name = attr(child(style, 'w:name'), 'w:val');
      if (!id || !name) continue;
      styles.push({
        id,
        key: name.toLowerCase(),
        isDefault: attr(style, 'w:default') === '1',
      });
    }
  }
  const opened = new Map(blocksOf(body).map((block) => [block.id, block.element]));
  return { pack, body, styles, opened, main, stylesRoot, numbering };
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

function styleOf(document: Body, paragraph: XmlElement): Style | null {
  const id = attr(path(paragraph, 'w:pPr', 'w:pStyle'), 'w:val');
  return (
    document.styles.find((style) => (id ? style.id === id : style.isDefault)) ??
    document.styles.find((style) => style.isDefault) ??
    null
  );
}

/** The list a paragraph is put in by its own properties, not its style's: its id and level. */
function ownList(paragraph: XmlElement): { numId: string; level: number } | null {
  const list = path(paragraph, 'w:pPr', 'w:numPr');
  const numId = attr(child(list, 'w:numId'), 'w:val');
  if (!list || !numId || numId === '0') return null;
  return { numId, level: Number(attr(child(list, 'w:ilvl'), 'w:val') ?? '0') || 0 };
}

/** Whether a list's level is bullets, by the numbering part. */
function isBulleted(document: Body, numId: string, level: number): boolean {
  const num = elements(document.numbering ?? el('none'), 'w:num').find(
    (candidate) => attr(candidate, 'w:numId') === numId
  );
  const abstractId = attr(child(num, 'w:abstractNumId'), 'w:val');
  const abstract = elements(document.numbering ?? el('none'), 'w:abstractNum').find(
    (candidate) => attr(candidate, 'w:abstractNumId') === abstractId
  );
  const levels = elements(abstract ?? el('none'), 'w:lvl');
  const at = levels.find((lvl) => attr(lvl, 'w:ilvl') === String(level)) ?? levels[0];
  return attr(child(at, 'w:numFmt'), 'w:val') === 'bullet';
}

/** What kind of block a paragraph is, or null for a style that is none of them (it is kept). */
function kindOf(document: Body, paragraph: XmlElement): BlockKind | null {
  const list = ownList(paragraph);
  if (list) return isBulleted(document, list.numId, list.level) ? 'bullet' : 'numbered';
  const style = styleOf(document, paragraph);
  if (!style || style.isDefault) return 'paragraph';
  if (/^list bullet( \d)?$/.test(style.key)) return 'bullet';
  if (/^list number( \d)?$/.test(style.key)) return 'numbered';
  if (/^(intense )?quote$/.test(style.key)) return 'quote';
  if (/^(body text|list paragraph)$/.test(style.key)) return 'paragraph';
  return KINDS.find((kind) => kind.style === style.key)?.id ?? null;
}

/** How far in a paragraph is set: a list item's level, else its left indent in steps. */
function indentOf(document: Body, paragraph: XmlElement): number {
  const list = ownList(paragraph);
  if (list) return list.level;
  const style = styleOf(document, paragraph);
  const styled = style ? /^list (bullet|number) (\d)$/.exec(style.key) : null;
  if (styled) return Number(styled[2]) - 1;
  const ind = path(paragraph, 'w:pPr', 'w:ind');
  const left = Number(attr(ind, 'w:left') ?? attr(ind, 'w:start') ?? '0') || 0;
  return Math.max(0, Math.min(MAX_LEVEL, Math.round(left / STEP)));
}

function outlineOf(document: Body): DocumentOutline {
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
    const kind = kindOf(document, block.element);
    const writable = !holdsMore(block.element);
    return {
      id: block.id,
      label: block.text.trim().slice(0, 120) || 'Picture',
      layout: kind,
      fields: writable
        ? [
            {
              id: 't',
              role: isHeading(kind) ? ('heading' as const) : ('paragraph' as const),
              text: block.text,
            },
          ]
        : [],
      notes: null,
      grid: null,
      editable: writable,
      indent: indentOf(document, block.element),
    };
  });
  return {
    kind: 'document',
    parts,
    layouts: KINDS.map(({ id, name }) => ({ id, name })),
    supports: ['move', 'remove', 'duplicate', 'add', 'setText', 'setLayout', 'indent'],
  };
}

function kindNamed(id: string): BlockKind {
  const kind = KINDS.find((candidate) => candidate.id === id);
  if (!kind) throw new EditError('NO_SUCH_TARGET', 'There is no such kind of block.');
  return kind.id;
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

/** The paragraph's properties, made if it has none. */
function propertiesOf(paragraph: XmlElement): XmlElement {
  let properties = child(paragraph, 'w:pPr');
  if (!properties) {
    properties = el('w:pPr');
    paragraph.children.unshift(properties);
  }
  return properties;
}

/** Puts a property among a paragraph's others where the schema wants it, in place of one of its name. */
function setProperty(properties: XmlElement, property: XmlElement): void {
  dropProperty(properties, property.name);
  const rank = PROPERTY_ORDER.indexOf(property.name);
  const at = properties.children.findIndex(
    (node) => isElement(node) && PROPERTY_ORDER.indexOf(node.name) > rank
  );
  properties.children.splice(at === -1 ? properties.children.length : at, 0, property);
}

function dropProperty(properties: XmlElement, name: string): void {
  properties.children = properties.children.filter(
    (node) => !isElement(node) || node.name !== name
  );
}

/** The id of the document's style for a kind, added in a plain look when it has none. */
function styleFor(document: Body, kind: BlockKind): string | null {
  const wanted = KINDS.find((candidate) => candidate.id === kind);
  if (!wanted) return null;
  const found = document.styles.find((style) => style.key === wanted.style);
  if (found) return found.id;
  if (kind === 'paragraph') return document.styles.find((style) => style.isDefault)?.id ?? null;
  if (!document.stylesRoot) {
    throw new EditError('UNSUPPORTED', 'The document has no styles to change a block to.');
  }
  let id = wanted.styleId;
  while (document.styles.some((style) => style.id === id)) id += 'A';
  const base = document.styles.find((style) => style.isDefault);
  const style = parseXml(
    `<w:style xmlns:w="${W}" w:type="paragraph" w:styleId="${id}"><w:name w:val="${wanted.style}"/>` +
      (base ? `<w:basedOn w:val="${base.id}"/><w:next w:val="${base.id}"/>` : '') +
      `<w:qFormat/>${wanted.look}</w:style>`
  ).root;
  // The prefix is the styles part's own; the declaration was only for parsing.
  removeAttr(style, 'xmlns:w');
  document.stylesRoot.children.push(style);
  document.styles.push({ id, key: wanted.style, isDefault: false });
  return id;
}

/** The numbering part's root, made and tied to the document when it has none. */
async function numberingOf(document: Body): Promise<XmlElement> {
  if (document.numbering) return document.numbering;
  const part = 'word/numbering.xml';
  const root = el('w:numbering', { 'xmlns:w': W });
  document.pack.put(part, {
    prolog: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n',
    root,
  });
  await document.pack.setContentType(part, NUMBERING_TYPE);
  await document.pack.relate(document.main, `${REL}/numbering`, part);
  document.numbering = root;
  return root;
}

const highest = (parent: XmlElement, name: string, key: string): number =>
  elements(parent, name).reduce((max, item) => Math.max(max, Number(attr(item, key)) || 0), 0);

/**
 * The list a paragraph joins on becoming a list item: its neighbour's
 * when that is the same kind of list, so the numbers run on; else a new
 * list of that kind.
 */
async function listFor(
  document: Body,
  paragraph: XmlElement,
  kind: 'bullet' | 'numbered'
): Promise<string> {
  const siblings = elements(document.body, 'w:p');
  const at = siblings.indexOf(paragraph);
  for (const neighbour of [siblings[at - 1], siblings[at + 1]]) {
    const list = neighbour ? ownList(neighbour) : null;
    if (list && isBulleted(document, list.numId, list.level) === (kind === 'bullet')) {
      return list.numId;
    }
  }
  const numbering = await numberingOf(document);
  const abstractId = String(highest(numbering, 'w:abstractNum', 'w:abstractNumId') + 1);
  const levels = Array.from({ length: MAX_LEVEL + 1 }, (_, level) => {
    const text = kind === 'bullet' ? ['•', '◦', '▪'][level % 3] : `%${level + 1}.`;
    return (
      `<w:lvl w:ilvl="${level}"><w:start w:val="1"/>` +
      `<w:numFmt w:val="${kind === 'bullet' ? 'bullet' : 'decimal'}"/>` +
      `<w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/>` +
      `<w:pPr><w:ind w:left="${STEP * (level + 1)}" w:hanging="360"/></w:pPr></w:lvl>`
    );
  }).join('');
  const abstract = parseXml(
    `<w:abstractNum xmlns:w="${W}" w:abstractNumId="${abstractId}"><w:multiLevelType w:val="hybridMultilevel"/>${levels}</w:abstractNum>`
  ).root;
  removeAttr(abstract, 'xmlns:w');
  // The schema lists every definition before the first list that uses one.
  const abstracts = elements(numbering, 'w:abstractNum');
  if (abstracts.length > 0) insertAfter(numbering, abstracts[abstracts.length - 1], abstract);
  else numbering.children.unshift(abstract);
  const numId = String(highest(numbering, 'w:num', 'w:numId') + 1);
  const nums = elements(numbering, 'w:num');
  insertAfter(
    numbering,
    nums[nums.length - 1] ?? abstract,
    el('w:num', { 'w:numId': numId }, [el('w:abstractNumId', { 'w:val': abstractId })])
  );
  return numId;
}

function setLevel(paragraph: XmlElement, numId: string, level: number): void {
  setProperty(
    propertiesOf(paragraph),
    el('w:numPr', {}, [el('w:ilvl', { 'w:val': String(level) }), el('w:numId', { 'w:val': numId })])
  );
}

/** Makes a paragraph a block of this kind, keeping how far in it is set where the kind has levels. */
async function setKind(document: Body, paragraph: XmlElement, kind: BlockKind): Promise<void> {
  const level = indentOf(document, paragraph);
  const wasList = isList(kindOf(document, paragraph));
  const properties = propertiesOf(paragraph);
  if (isList(kind)) {
    const numId = await listFor(document, paragraph, kind);
    const style = document.styles.find((candidate) => candidate.key === 'list paragraph');
    if (style) setProperty(properties, el('w:pStyle', { 'w:val': style.id }));
    else dropProperty(properties, 'w:pStyle');
    // A list's own levels set it in; an indent of the paragraph's would add to them.
    dropProperty(properties, 'w:ind');
    setLevel(paragraph, numId, level);
    return;
  }
  dropProperty(properties, 'w:numPr');
  const styleId = styleFor(document, kind);
  const isDefault = document.styles.some((style) => style.id === styleId && style.isDefault);
  if (styleId && !isDefault) setProperty(properties, el('w:pStyle', { 'w:val': styleId }));
  else dropProperty(properties, 'w:pStyle');
  // What was a list item's level is the paragraph's indent now.
  if (wasList && level > 0) {
    setProperty(properties, el('w:ind', { 'w:left': String(level * STEP) }));
  }
}

/** Sets a paragraph one step further in or out; false at either end. */
async function indent(document: Body, paragraph: XmlElement, by: 1 | -1): Promise<boolean> {
  const level = indentOf(document, paragraph);
  const next = level + by;
  if (next < 0 || next > MAX_LEVEL) return false;
  const kind = kindOf(document, paragraph);
  if (isList(kind)) {
    // A list said by a style alone is given its own list entry, which has levels.
    const numId = ownList(paragraph)?.numId ?? (await listFor(document, paragraph, kind));
    if (!ownList(paragraph)) {
      const style = document.styles.find((candidate) => candidate.key === 'list paragraph');
      if (style) setProperty(propertiesOf(paragraph), el('w:pStyle', { 'w:val': style.id }));
      else dropProperty(propertiesOf(paragraph), 'w:pStyle');
    }
    setLevel(paragraph, numId, next);
    return true;
  }
  const properties = propertiesOf(paragraph);
  const ind = child(properties, 'w:ind') ?? el('w:ind');
  removeAttr(ind, 'w:start');
  if (next === 0) removeAttr(ind, 'w:left');
  else setAttr(ind, 'w:left', String(next * STEP));
  if (ind.attrs.length === 0) dropProperty(properties, 'w:ind');
  else setProperty(properties, ind);
  return true;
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

async function applyOp(document: Body, op: EditOp): Promise<Done> {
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
      const model = neighbour && !isHeading(kindOf(document, neighbour)) ? neighbour : null;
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
      const to = after ? after.index + 1 : 0;
      place(document, paragraph, to);
      // Once it is in its place: a list item joins the list beside it.
      if (op.layout) await setKind(document, paragraph, kindNamed(op.layout));
      return { op: op.op, text: `Added paragraph ${to + 1}` };
    }
    case 'setLayout': {
      const { block, index } = blockOf(document, op.part);
      if (block.element.name !== 'w:p') {
        throw new EditError('UNSUPPORTED', 'A table has no paragraph style.');
      }
      await setKind(document, block.element, kindNamed(op.layout));
      return { op: op.op, text: `Changed the style of paragraph ${index + 1}` };
    }
    case 'indent': {
      const { block, index } = blockOf(document, op.part);
      if (block.element.name !== 'w:p') {
        throw new EditError('UNSUPPORTED', 'A table is not set in or out here.');
      }
      if (!(await indent(document, block.element, op.by))) {
        throw new EditError('INVALID', 'The paragraph is as far that way as it goes.');
      }
      return {
        op: op.op,
        text: `${op.by === 1 ? 'Indented' : 'Outdented'} paragraph ${index + 1}`,
      };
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
    for (const op of ops) done.push(await applyOp(document, op));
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
