/**
 * PowerPoint decks (.pptx): the slides in the order the deck shows them
 * (`p:sldIdLst`, never the file names), each slide's text shapes as
 * fields, its notes and its layout.
 *
 * A slide's id is the deck's own (`p:sldId@id`), which a move does not
 * change. A field's id is the shape's place among the slide's text
 * shapes, which no operation here changes.
 */

import { readTextBody, writeTextBody } from './drawing-text';
import { OfficePackage, REL, mainPart, relativeTarget } from './package';
import { summarize, type Done } from './pure';
import {
  EditError,
  type AppliedEdit,
  type DocumentEditor,
  type DocumentOutline,
  type EditOp,
  type FieldRole,
  type OutlineField,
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
  insertAfter,
  parseXml,
  path,
  removeAttr,
  removeChild,
  setAttr,
  textNode,
  type XmlElement,
} from './xml';

const SLIDE_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
const NOTES_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml';
const NOTES_MASTER_TYPE =
  'application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml';
const NAMESPACES = {
  'xmlns:a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
  'xmlns:r': REL,
  'xmlns:p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
};
const PROLOG = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Placeholders that are furniture, not the slide's words. */
const FURNITURE = new Set(['dt', 'ftr', 'sldNum', 'hdr', 'sldImg']);

interface Slide {
  /** `p:sldId@id`. */
  id: string;
  element: XmlElement;
  name: string;
}

interface Deck {
  pack: OfficePackage;
  presentation: string;
  list: XmlElement;
  slides: Slide[];
  layouts: (OutlineLayout & { part: string })[];
}

async function openDeck(bytes: Uint8Array): Promise<Deck> {
  const pack = await OfficePackage.open(bytes);
  const presentation = await mainPart(pack, 'ppt/presentation.xml');
  const root = await pack.root(presentation);
  const list = child(root, 'p:sldIdLst');
  if (root.name !== 'p:presentation' || !list) {
    throw new EditError('UNREADABLE', 'The file is not a PowerPoint deck with slides.');
  }
  const rels = await pack.relationships(presentation);
  const slides: Slide[] = [];
  for (const element of elements(list, 'p:sldId')) {
    const rel = rels.find((candidate) => candidate.id === attr(element, 'r:id'));
    const id = attr(element, 'id');
    if (!rel || !id || !pack.has(rel.target)) continue;
    slides.push({ id, element, name: rel.target });
  }
  const layouts: Deck['layouts'] = [];
  for (const master of rels.filter((rel) => rel.kind === 'slideMaster')) {
    if (!pack.has(master.target)) continue;
    for (const layout of await pack.relationships(master.target)) {
      if (layout.kind !== 'slideLayout' || !pack.has(layout.target)) continue;
      if (layouts.some((known) => known.part === layout.target)) continue;
      const sheet = child(await pack.root(layout.target), 'p:cSld');
      const id = layout.target.slice(layout.target.lastIndexOf('/') + 1).replace(/\.xml$/, '');
      layouts.push({ id, name: attr(sheet, 'name') || id, part: layout.target });
    }
  }
  return { pack, presentation, list, slides, layouts };
}

interface TextShape {
  shape: XmlElement;
  body: XmlElement | null;
  placeholder: XmlElement | null;
}

/** Every shape that can hold text, in drawing order, groups opened. */
function textShapes(root: XmlElement): TextShape[] {
  const tree = path(root, 'p:cSld', 'p:spTree');
  if (!tree) return [];
  const found: TextShape[] = [];
  const walk = (parent: XmlElement) => {
    for (const node of elements(parent)) {
      if (node.name === 'p:grpSp') walk(node);
      if (node.name !== 'p:sp') continue;
      const placeholder = path(node, 'p:nvSpPr', 'p:nvPr', 'p:ph');
      const body = child(node, 'p:txBody');
      if (body || placeholder) found.push({ shape: node, body, placeholder });
    }
  };
  walk(tree);
  return found;
}

function roleOf(placeholder: XmlElement | null): FieldRole | null {
  if (!placeholder) return 'text';
  const type = attr(placeholder, 'type') ?? 'obj';
  if (FURNITURE.has(type)) return null;
  if (type === 'title' || type === 'ctrTitle') return 'title';
  if (type === 'subTitle') return 'subtitle';
  return 'body';
}

/** A box drawn only to hold words: marked as one, or a rectangle with no fill. */
function isTextBox(shape: XmlElement): boolean {
  if (!child(shape, 'p:txBody')) return false;
  if (attr(path(shape, 'p:nvSpPr', 'p:cNvSpPr'), 'txBox') === '1') return true;
  const properties = child(shape, 'p:spPr');
  return (
    attr(child(properties, 'a:prstGeom'), 'prst') === 'rect' &&
    child(properties, 'a:noFill') !== null
  );
}

function isAutomatic(body: XmlElement): boolean {
  return descendants(body, 'a:fld').length > 0 && descendants(body, 'a:r').length === 0;
}

function fieldsOf(root: XmlElement): (OutlineField & { target: TextShape })[] {
  const fields: (OutlineField & { target: TextShape })[] = [];
  textShapes(root).forEach((target, index) => {
    const role = roleOf(target.placeholder);
    if (!role) return;
    // A slide number or date the deck fills in itself is not words to edit.
    if (target.body && isAutomatic(target.body)) return;
    const text = target.body ? readTextBody(target.body) : '';
    // An empty placeholder or text box is a slot to fill; an empty drawn
    // shape (a rule, a panel) is decoration that happens to take text.
    if (!target.placeholder && text.trim() === '' && !isTextBox(target.shape)) return;
    fields.push({ id: `f${index}`, role, text, target });
  });
  // A deck drawn with plain text boxes names no title: the first box, when
  // it is one line, is the slide's.
  const first = fields[0];
  if (
    first &&
    first.role === 'text' &&
    !first.text.includes('\n') &&
    !fields.some((field) => field.role === 'title')
  ) {
    first.role = 'title';
  }
  return fields;
}

async function notesBody(deck: Deck, slide: Slide): Promise<XmlElement | null> {
  const rel = await deck.pack.related(slide.name, 'notesSlide');
  if (!rel || !deck.pack.has(rel.target)) return null;
  const root = await deck.pack.root(rel.target);
  const shape = textShapes(root).find(
    (candidate) => attr(candidate.placeholder, 'type') === 'body'
  );
  return shape?.body ?? null;
}

async function layoutOf(deck: Deck, slide: Slide): Promise<Deck['layouts'][number] | null> {
  const rel = await deck.pack.related(slide.name, 'slideLayout');
  return (rel && deck.layouts.find((layout) => layout.part === rel.target)) ?? null;
}

const firstLine = (text: string): string => text.split('\n')[0].trim();

async function outlineOf(deck: Deck): Promise<DocumentOutline> {
  const parts: OutlinePart[] = [];
  for (const [index, slide] of deck.slides.entries()) {
    const fields = fieldsOf(await deck.pack.root(slide.name));
    const title = fields.find((field) => field.role === 'title') ?? fields[0];
    const notes = await notesBody(deck, slide);
    parts.push({
      id: slide.id,
      label: (title && firstLine(title.text).slice(0, 120)) || `Slide ${index + 1}`,
      layout: (await layoutOf(deck, slide))?.id ?? null,
      fields: fields.map(({ id, role, text }) => ({ id, role, text })),
      notes: notes ? readTextBody(notes) : '',
      grid: null,
      editable: true,
    });
  }
  return {
    kind: 'slides',
    parts,
    layouts: deck.layouts.map(({ id, name }) => ({ id, name })),
    supports: ['move', 'remove', 'duplicate', 'add', 'setText', 'setNotes', 'setLayout'],
  };
}

function slideOf(deck: Deck, id: string): { slide: Slide; index: number } {
  const index = deck.slides.findIndex((slide) => slide.id === id);
  if (index === -1) throw new EditError('NO_SUCH_TARGET', 'The deck has no such slide.');
  return { slide: deck.slides[index], index };
}

/** Writes the slide list back in the order `deck.slides` is in. */
function reorder(deck: Deck): void {
  const others = deck.list.children.filter(
    (node) => !deck.slides.some((slide) => slide.element === node)
  );
  deck.list.children = [...deck.slides.map((slide) => slide.element), ...others];
}

/** Registers a slide part with the deck at `index` and returns it. */
async function enlist(deck: Deck, name: string, index: number): Promise<Slide> {
  const { pack } = deck;
  await pack.setContentType(name, SLIDE_TYPE);
  const relId = await pack.relate(deck.presentation, `${REL}/slide`, name);
  const root = await pack.root(deck.presentation);
  // Slide ids start at 256 and are unique across the deck's id lists.
  let highest = 255;
  for (const listName of ['p:sldIdLst', 'p:sldMasterIdLst']) {
    for (const entry of elements(child(root, listName) ?? el('none'))) {
      highest = Math.max(highest, Number(attr(entry, 'id')) || 0);
    }
  }
  for (const rel of await pack.relationships(deck.presentation)) {
    if (rel.kind !== 'slideMaster' || !pack.has(rel.target)) continue;
    const ids = child(await pack.root(rel.target), 'p:sldLayoutIdLst');
    for (const entry of elements(ids ?? el('none'))) {
      highest = Math.max(highest, Number(attr(entry, 'id')) || 0);
    }
  }
  const id = String(highest + 1);
  const element = el('p:sldId', { id, 'r:id': relId });
  const slide: Slide = { id, element, name };
  deck.slides.splice(index, 0, slide);
  reorder(deck);
  return slide;
}

async function copySlide(deck: Deck, source: Slide, index: number): Promise<Slide> {
  const { pack } = deck;
  const name = pack.freeName('ppt/slides/slide', '.xml');
  pack.put(name, { prolog: PROLOG, root: clone(await pack.root(source.name)) });
  for (const rel of await pack.relationships(source.name)) {
    if (rel.kind === 'notesSlide') continue;
    const id = await pack.relate(name, rel.type, rel.target);
    // The copy's markup names its relationships by the ids the source used.
    await renameRelationship(pack, name, id, rel.id, rel.external ? rel.target : null);
  }
  const notes = await notesBody(deck, source);
  const slide = await enlist(deck, name, index);
  if (notes && readTextBody(notes) !== '') await writeNotes(deck, slide, readTextBody(notes));
  return slide;
}

/** Gives the relationship just added the id its markup expects, and its outside target back. */
async function renameRelationship(
  pack: OfficePackage,
  name: string,
  from: string,
  to: string,
  externalTarget: string | null
): Promise<void> {
  const rels = await pack.relationships(name);
  const added = rels.find((rel) => rel.id === from);
  if (!added) return;
  setAttr(added.element, 'Id', to);
  if (externalTarget !== null) {
    setAttr(added.element, 'Target', externalTarget);
    setAttr(added.element, 'TargetMode', 'External');
  }
}

async function dropSlide(deck: Deck, slide: Slide): Promise<void> {
  const { pack } = deck;
  const notes = await pack.related(slide.name, 'notesSlide');
  if (notes && pack.has(notes.target)) {
    pack.remove(notes.target);
    pack.remove(OfficePackage.relsOf(notes.target));
    await pack.dropContentType(notes.target);
  }
  const relId = attr(slide.element, 'r:id');
  if (relId) await pack.unrelate(deck.presentation, relId);
  pack.remove(slide.name);
  pack.remove(OfficePackage.relsOf(slide.name));
  await pack.dropContentType(slide.name);
  removeChild(deck.list, slide.element);
  deck.slides.splice(deck.slides.indexOf(slide), 1);
  // A custom show or a section that lists the slide would point at nothing.
  const root = await pack.root(deck.presentation);
  for (const reference of [...descendants(root, 'p:sld'), ...descendants(root, 'p14:sldId')]) {
    const names = reference.name === 'p:sld' ? attr(reference, 'r:id') === relId : false;
    const lists = reference.name === 'p14:sldId' ? attr(reference, 'id') === slide.id : false;
    if (!names && !lists) continue;
    const parent = parentOf(root, reference);
    if (parent) removeChild(parent, reference);
  }
}

function parentOf(root: XmlElement, target: XmlElement): XmlElement | null {
  for (const node of elements(root)) {
    if (node === target) return root;
    const deeper = parentOf(node, target);
    if (deeper) return deeper;
  }
  return null;
}

const emptyGroup = (): XmlElement[] => [
  el('p:nvGrpSpPr', {}, [el('p:cNvPr', { id: '1', name: '' }), el('p:cNvGrpSpPr'), el('p:nvPr')]),
  el('p:grpSpPr'),
];

/** A slide with one empty placeholder for each the layout offers. */
async function blankSlide(deck: Deck, layout: Deck['layouts'][number]): Promise<XmlElement | null> {
  const offered = textShapes(await deck.pack.root(layout.part)).filter(
    (shape) => shape.placeholder && roleOf(shape.placeholder)
  );
  if (offered.length === 0) return null;
  const shapes = offered.map((offer, index) => {
    const name =
      attr(path(offer.shape, 'p:nvSpPr', 'p:cNvPr'), 'name') ?? `Placeholder ${index + 1}`;
    return el('p:sp', {}, [
      el('p:nvSpPr', {}, [
        el('p:cNvPr', { id: String(index + 2), name }),
        el('p:cNvSpPr', {}, [el('a:spLocks', { noGrp: '1' })]),
        el('p:nvPr', {}, [clone(offer.placeholder!)]),
      ]),
      el('p:spPr'),
      el('p:txBody', {}, [el('a:bodyPr'), el('a:lstStyle'), el('a:p')]),
    ]);
  });
  return el('p:sld', NAMESPACES, [
    el('p:cSld', {}, [el('p:spTree', {}, [...emptyGroup(), ...shapes])]),
    el('p:clrMapOvr', {}, [el('a:masterClrMapping')]),
  ]);
}

async function addSlide(deck: Deck, after: Slide | null, layoutId: string | null): Promise<Slide> {
  const index = after ? deck.slides.indexOf(after) + 1 : 0;
  const neighbour = after ?? deck.slides[0] ?? null;
  const layout = layoutId
    ? deck.layouts.find((candidate) => candidate.id === layoutId)
    : ((neighbour && (await layoutOf(deck, neighbour))) ?? deck.layouts[0]);
  if (!layout) throw new EditError('NO_SUCH_TARGET', 'The deck has no such layout.');
  const blank = await blankSlide(deck, layout);
  if (blank) {
    const name = deck.pack.freeName('ppt/slides/slide', '.xml');
    deck.pack.put(name, { prolog: PROLOG, root: blank });
    await deck.pack.relate(name, `${REL}/slideLayout`, layout.part);
    return enlist(deck, name, index);
  }
  // A deck drawn without placeholders (plain text boxes on a bare layout)
  // has no slot to offer: the new slide takes its neighbour's look, emptied.
  if (!neighbour)
    throw new EditError('UNSUPPORTED', 'This deck has no slide to model a new one on.');
  const slide = await copySlide(deck, neighbour, index);
  for (const field of fieldsOf(await deck.pack.root(slide.name))) {
    if (field.target.body) writeTextBody(field.target.body, '');
  }
  const notes = await notesBody(deck, slide);
  if (notes) writeTextBody(notes, '');
  return slide;
}

/** The types a layout's slot may answer for when a slide moves to it. */
const SLOT_FAMILY: Record<string, string> = {
  title: 'title',
  ctrTitle: 'title',
  subTitle: 'body',
  body: 'body',
  obj: 'body',
};

async function setLayout(deck: Deck, slide: Slide, layoutId: string): Promise<void> {
  const layout = deck.layouts.find((candidate) => candidate.id === layoutId);
  if (!layout) throw new EditError('NO_SUCH_TARGET', 'The deck has no such layout.');
  const current = await deck.pack.related(slide.name, 'slideLayout');
  if (current) setAttr(current.element, 'Target', relativeTarget(slide.name, layout.part));
  else await deck.pack.relate(slide.name, `${REL}/slideLayout`, layout.part);
  // Each of the slide's placeholders takes the new layout's slot of its
  // kind, in order, so it sits and looks as that layout draws it.
  const slots = textShapes(await deck.pack.root(layout.part)).filter(
    (shape) => shape.placeholder && roleOf(shape.placeholder)
  );
  const taken = new Set<XmlElement>();
  for (const shape of textShapes(await deck.pack.root(slide.name))) {
    const placeholder = shape.placeholder;
    if (!placeholder || !roleOf(placeholder)) continue;
    const family = SLOT_FAMILY[attr(placeholder, 'type') ?? 'obj'] ?? 'body';
    const slot = slots.find(
      (candidate) =>
        !taken.has(candidate.shape) &&
        (SLOT_FAMILY[attr(candidate.placeholder, 'type') ?? 'obj'] ?? 'body') === family
    );
    if (!slot?.placeholder) continue;
    taken.add(slot.shape);
    for (const name of ['type', 'idx', 'orient', 'sz']) {
      const value = attr(slot.placeholder, name);
      if (value === null) removeAttr(placeholder, name);
      else setAttr(placeholder, name, value);
    }
    // Where the shape sat was the old layout's place for it.
    const properties = child(shape.shape, 'p:spPr');
    const transform = properties && child(properties, 'a:xfrm');
    if (properties && transform) removeChild(properties, transform);
  }
}

async function notesMaster(deck: Deck): Promise<string> {
  const { pack } = deck;
  const known = await pack.related(deck.presentation, 'notesMaster');
  if (known && pack.has(known.target)) return known.target;
  const name = pack.freeName('ppt/notesMasters/notesMaster', '.xml');
  const placeholder = (
    id: string,
    label: string,
    type: string,
    box: [number, number, number, number]
  ) =>
    el('p:sp', {}, [
      el('p:nvSpPr', {}, [
        el('p:cNvPr', { id, name: label }),
        el('p:cNvSpPr', {}, [el('a:spLocks', { noGrp: '1' })]),
        el('p:nvPr', {}, [el('p:ph', type === 'body' ? { type, idx: '1' } : { type })]),
      ]),
      el('p:spPr', {}, [
        el('a:xfrm', {}, [
          el('a:off', { x: String(box[0]), y: String(box[1]) }),
          el('a:ext', { cx: String(box[2]), cy: String(box[3]) }),
        ]),
        el('a:prstGeom', { prst: 'rect' }, [el('a:avLst')]),
      ]),
      ...(type === 'body'
        ? [el('p:txBody', {}, [el('a:bodyPr'), el('a:lstStyle'), el('a:p')])]
        : []),
    ]);
  pack.put(name, {
    prolog: PROLOG,
    root: el('p:notesMaster', NAMESPACES, [
      el('p:cSld', {}, [
        el('p:bg', {}, [el('p:bgRef', { idx: '1001' }, [el('a:schemeClr', { val: 'bg1' })])]),
        el('p:spTree', {}, [
          ...emptyGroup(),
          placeholder(
            '2',
            'Slide Image Placeholder 1',
            'sldImg',
            [685800, 1143000, 5486400, 3086100]
          ),
          placeholder('3', 'Notes Placeholder 2', 'body', [685800, 4400550, 5486400, 3600450]),
        ]),
      ]),
      el('p:clrMap', {
        bg1: 'lt1',
        tx1: 'dk1',
        bg2: 'lt2',
        tx2: 'dk2',
        accent1: 'accent1',
        accent2: 'accent2',
        accent3: 'accent3',
        accent4: 'accent4',
        accent5: 'accent5',
        accent6: 'accent6',
        hlink: 'hlink',
        folHlink: 'folHlink',
      }),
      el('p:notesStyle'),
    ]),
  });
  await pack.setContentType(name, NOTES_MASTER_TYPE);
  // A master draws with a theme of its own: a copy of the deck's.
  const themes = pack.names().filter((part) => /^ppt\/theme\/theme\d+\.xml$/.test(part));
  if (themes.length > 0) {
    const theme = pack.freeName('ppt/theme/theme', '.xml');
    pack.putBytes(theme, await pack.bytes(themes.sort()[0]));
    await pack.setContentType(theme, 'application/vnd.openxmlformats-officedocument.theme+xml');
    await pack.relate(name, `${REL}/theme`, theme);
  }
  const relId = await pack.relate(deck.presentation, `${REL}/notesMaster`, name);
  const root = await pack.root(deck.presentation);
  const list = el('p:notesMasterIdLst', {}, [el('p:notesMasterId', { 'r:id': relId })]);
  // The schema wants it straight after the slide masters.
  insertAfter(root, child(root, 'p:sldMasterIdLst'), list);
  if (!root.children.includes(list)) root.children.unshift(list);
  return name;
}

async function writeNotes(deck: Deck, slide: Slide, text: string): Promise<void> {
  const existing = await notesBody(deck, slide);
  if (existing) {
    writeTextBody(existing, text);
    return;
  }
  if (text === '') return;
  const { pack } = deck;
  const stale = await pack.related(slide.name, 'notesSlide');
  if (stale) await pack.unrelate(slide.name, stale.id);
  const master = await notesMaster(deck);
  const name = pack.freeName('ppt/notesSlides/notesSlide', '.xml');
  const paragraphs = text
    .split('\n')
    .map((line) =>
      el(
        'a:p',
        {},
        line === ''
          ? []
          : [el('a:r', {}, [el('a:rPr', { lang: 'en-US' }), el('a:t', {}, [textNode(line)])])]
      )
    );
  const source = `<p:notes xmlns:a="${NAMESPACES['xmlns:a']}" xmlns:r="${REL}" xmlns:p="${NAMESPACES['xmlns:p']}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
  const document = parseXml(PROLOG + source);
  const body = textShapes(document.root).find((shape) => shape.body)?.body;
  body?.children.push(...paragraphs);
  pack.put(name, document);
  await pack.setContentType(name, NOTES_TYPE);
  await pack.relate(name, `${REL}/notesMaster`, master);
  await pack.relate(name, `${REL}/slide`, slide.name);
  await pack.relate(slide.name, `${REL}/notesSlide`, name);
}

async function applyOp(deck: Deck, op: EditOp): Promise<Done> {
  switch (op.op) {
    case 'move': {
      const { slide, index } = slideOf(deck, op.part);
      if (op.to >= deck.slides.length) throw new EditError('INVALID', 'There is no such place.');
      deck.slides.splice(index, 1);
      deck.slides.splice(op.to, 0, slide);
      reorder(deck);
      return { op: op.op, text: `Moved slide ${index + 1} to ${op.to + 1}` };
    }
    case 'remove': {
      const { slide, index } = slideOf(deck, op.part);
      if (deck.slides.length === 1) {
        throw new EditError('INVALID', 'A deck keeps at least one slide.');
      }
      await dropSlide(deck, slide);
      return { op: op.op, text: `Removed slide ${index + 1}` };
    }
    case 'duplicate': {
      const { slide, index } = slideOf(deck, op.part);
      await copySlide(deck, slide, index + 1);
      return { op: op.op, text: `Duplicated slide ${index + 1}` };
    }
    case 'add': {
      const after = op.after === null ? null : slideOf(deck, op.after).slide;
      const added = await addSlide(deck, after, op.layout ?? null);
      return { op: op.op, text: `Added slide ${deck.slides.indexOf(added) + 1}` };
    }
    case 'setText': {
      const { slide, index } = slideOf(deck, op.part);
      const field = fieldsOf(await deck.pack.root(slide.name)).find(
        (candidate) => candidate.id === op.field
      );
      if (!field) throw new EditError('NO_SUCH_TARGET', 'The slide has no such text.');
      if (!field.target.body) {
        field.target.body = el('p:txBody', {}, [el('a:bodyPr'), el('a:lstStyle'), el('a:p')]);
        field.target.shape.children.push(field.target.body);
      }
      writeTextBody(field.target.body, op.text);
      return { op: op.op, text: `Edited slide ${index + 1}` };
    }
    case 'setNotes': {
      const { slide, index } = slideOf(deck, op.part);
      await writeNotes(deck, slide, op.text.replace(/\r\n?/g, '\n'));
      return { op: op.op, text: `Edited the notes of slide ${index + 1}` };
    }
    case 'setLayout': {
      const { slide, index } = slideOf(deck, op.part);
      await setLayout(deck, slide, op.layout);
      return { op: op.op, text: `Changed the layout of slide ${index + 1}` };
    }
    default:
      throw new EditError('UNSUPPORTED', 'A deck does not take that change.');
  }
}

export const pptxEditor: DocumentEditor = {
  kind: 'slides',
  extensions: ['pptx'],
  async read(bytes) {
    return outlineOf(await openDeck(bytes));
  },
  async apply(bytes, ops): Promise<AppliedEdit> {
    const deck = await openDeck(bytes);
    const before = deck.slides.map((slide) => slide.id);
    const done: Done[] = [];
    for (const op of ops) done.push(await applyOp(deck, op));
    const moved: Record<string, string | null> = {};
    for (const id of before) {
      if (!deck.slides.some((slide) => slide.id === id)) moved[id] = null;
    }
    return {
      bytes: await deck.pack.save(),
      outline: await outlineOf(deck),
      summary: summarize(done),
      moved,
    };
  },
};
