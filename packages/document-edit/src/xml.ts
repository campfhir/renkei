/**
 * A small XML tree for editing OOXML parts: parse, change a few elements,
 * write back. What is not changed is written as it was read — attribute
 * values and text stay in their escaped form and are decoded only where
 * an edit reads or writes them — so a part round-trips without loss.
 *
 * It obeys no DTD: a `<!DOCTYPE` is refused, which no Office part has
 * and which is where entity-expansion attacks live.
 */

export interface XmlElement {
  name: string;
  /** In document order; values as written, still escaped. */
  attrs: [string, string][];
  children: XmlNode[];
}

/** A string is markup kept verbatim: escaped text, a comment, a CDATA section. */
export type XmlNode = XmlElement | string;

export interface XmlDocument {
  /** Everything before the root element (the XML declaration). */
  prolog: string;
  root: XmlElement;
}

const ATTRIBUTE = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export function parseXml(source: string): XmlDocument {
  let at = 0;
  let prolog = '';
  let root: XmlElement | null = null;
  const stack: XmlElement[] = [];
  const push = (node: XmlNode) => {
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else if (typeof node === 'string') {
      if (!root) prolog += node;
    } else {
      if (root) throw new Error('XML has more than one root element');
      root = node;
    }
  };
  while (at < source.length) {
    const open = source.indexOf('<', at);
    if (open === -1) {
      push(source.slice(at));
      break;
    }
    if (open > at) push(source.slice(at, open));
    if (source.startsWith('<!--', open)) {
      const end = closeOf(source, '-->', open);
      push(source.slice(open, end));
      at = end;
    } else if (source.startsWith('<![CDATA[', open)) {
      const end = closeOf(source, ']]>', open);
      push(source.slice(open, end));
      at = end;
    } else if (source.startsWith('<?', open)) {
      const end = closeOf(source, '?>', open);
      push(source.slice(open, end));
      at = end;
    } else if (source.startsWith('<!', open)) {
      throw new Error('XML with a document type declaration is not read');
    } else if (source.startsWith('</', open)) {
      const end = closeOf(source, '>', open);
      const name = source.slice(open + 2, end - 1).trim();
      const element = stack.pop();
      if (!element || element.name !== name) throw new Error(`XML closes <${name}> out of turn`);
      at = end;
    } else {
      const end = closeOf(source, '>', open);
      const selfClosing = source[end - 2] === '/';
      const inner = source.slice(open + 1, selfClosing ? end - 2 : end - 1);
      const nameEnd = inner.search(/[\s/]/);
      const name = nameEnd === -1 ? inner : inner.slice(0, nameEnd);
      const attrs: [string, string][] = [];
      if (nameEnd !== -1) {
        for (const match of inner.slice(nameEnd).matchAll(ATTRIBUTE)) {
          attrs.push([match[1], match[2] ?? match[3].replace(/"/g, '&quot;')]);
        }
      }
      const element: XmlElement = { name, attrs, children: [] };
      push(element);
      if (!selfClosing) stack.push(element);
      at = end;
    }
  }
  if (stack.length > 0) throw new Error(`XML ends inside <${stack[stack.length - 1].name}>`);
  if (!root) throw new Error('XML has no root element');
  return { prolog, root };
}

function closeOf(source: string, token: string, from: number): number {
  const found = source.indexOf(token, from);
  if (found === -1) throw new Error('XML ends inside markup');
  return found + token.length;
}

export function serializeXml(document: XmlDocument): string {
  const out: string[] = [document.prolog];
  write(document.root, out);
  return out.join('');
}

function write(node: XmlNode, out: string[]): void {
  if (typeof node === 'string') {
    out.push(node);
    return;
  }
  out.push('<', node.name);
  for (const [name, value] of node.attrs) out.push(' ', name, '="', value, '"');
  if (node.children.length === 0) {
    out.push('/>');
    return;
  }
  out.push('>');
  for (const child of node.children) write(child, out);
  out.push('</', node.name, '>');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(raw: string): string {
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body] ?? whole;
  });
}

/** Text as XML content or an attribute value; characters XML 1.0 cannot hold are dropped. */
export function encodeXml(text: string): string {
  let kept = '';
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    const allowed =
      code === 0x9 ||
      code === 0xa ||
      code === 0xd ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      code >= 0x10000;
    if (allowed) kept += character;
  }
  return kept
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const isElement = (node: XmlNode): node is XmlElement => typeof node !== 'string';

export function el(
  name: string,
  attrs: Record<string, string> = {},
  children: XmlNode[] = []
): XmlElement {
  return {
    name,
    attrs: Object.entries(attrs).map(([key, value]) => [key, encodeXml(value)]),
    children,
  };
}

/** A text node holding `text`. */
export const textNode = (text: string): string => encodeXml(text);

export function elements(parent: XmlElement, name?: string): XmlElement[] {
  return parent.children.filter(
    (node): node is XmlElement => isElement(node) && (name === undefined || node.name === name)
  );
}

export function child(parent: XmlElement | null | undefined, name: string): XmlElement | null {
  if (!parent) return null;
  for (const node of parent.children) if (isElement(node) && node.name === name) return node;
  return null;
}

/** Follows child names down from `parent`; null where one is missing. */
export function path(parent: XmlElement | null, ...names: string[]): XmlElement | null {
  let current = parent;
  for (const name of names) current = child(current, name);
  return current;
}

export function attr(element: XmlElement | null | undefined, name: string): string | null {
  const found = element?.attrs.find(([key]) => key === name);
  return found ? decodeXml(found[1]) : null;
}

export function setAttr(element: XmlElement, name: string, value: string): void {
  const found = element.attrs.find(([key]) => key === name);
  if (found) found[1] = encodeXml(value);
  else element.attrs.push([name, encodeXml(value)]);
}

export function removeAttr(element: XmlElement, name: string): void {
  element.attrs = element.attrs.filter(([key]) => key !== name);
}

/** Every element under `parent` (itself left out) with this name, in document order. */
export function descendants(parent: XmlElement, name: string): XmlElement[] {
  const found: XmlElement[] = [];
  const walk = (element: XmlElement) => {
    for (const node of element.children) {
      if (!isElement(node)) continue;
      if (node.name === name) found.push(node);
      walk(node);
    }
  };
  walk(parent);
  return found;
}

/** The element's own text: its text nodes decoded, CDATA opened, comments left out. */
export function textOf(element: XmlElement): string {
  let text = '';
  for (const node of element.children) {
    if (isElement(node)) continue;
    if (node.startsWith('<![CDATA[')) text += node.slice(9, -3);
    else if (!node.startsWith('<!--') && !node.startsWith('<?')) text += decodeXml(node);
  }
  return text;
}

export function clone(element: XmlElement): XmlElement {
  return {
    name: element.name,
    attrs: element.attrs.map(([key, value]) => [key, value]),
    children: element.children.map((node) => (isElement(node) ? clone(node) : node)),
  };
}

/** Puts `node` right after `anchor` among `parent`'s children, or last without one. */
export function insertAfter(parent: XmlElement, anchor: XmlNode | null, node: XmlNode): void {
  const index = anchor === null ? -1 : parent.children.indexOf(anchor);
  if (index === -1) parent.children.push(node);
  else parent.children.splice(index + 1, 0, node);
}

export function removeChild(parent: XmlElement, node: XmlNode): void {
  const index = parent.children.indexOf(node);
  if (index !== -1) parent.children.splice(index, 1);
}
