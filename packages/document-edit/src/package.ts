/**
 * An Office file open for editing: the zip's entries, its XML parts as
 * trees, and the two tables every Office file keeps — the content types
 * and each part's relationships. A part nobody changed is written back
 * byte for byte.
 */

import JSZip from 'jszip';
import {
  attr,
  child,
  el,
  elements,
  parseXml,
  removeChild,
  serializeXml,
  setAttr,
  type XmlDocument,
  type XmlElement,
} from './xml';
import { EditError } from './types';

/** A file with more entries or more XML than this is not opened. */
const MAX_ENTRIES = 5_000;
const MAX_XML_BYTES = 64 * 1024 * 1024;

const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
export const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export interface Relationship {
  id: string;
  /** The last word of the type: `slide`, `slideLayout`, `notesSlide`, `image`. */
  kind: string;
  type: string;
  /** The part it points at, as a path in the zip; an outside link as written. */
  target: string;
  external: boolean;
  element: XmlElement;
}

export class OfficePackage {
  private readonly parsed = new Map<string, XmlDocument>();
  private xmlBytes = 0;

  private constructor(private readonly zip: JSZip) {}

  static async open(bytes: Uint8Array): Promise<OfficePackage> {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(bytes);
    } catch {
      throw new EditError('UNREADABLE', 'The file is not an Office file that can be opened.');
    }
    if (Object.keys(zip.files).length > MAX_ENTRIES) {
      throw new EditError('UNREADABLE', 'The file has too many parts to edit here.');
    }
    const pack = new OfficePackage(zip);
    if (!pack.has('[Content_Types].xml')) {
      throw new EditError('UNREADABLE', 'The file is not an Office file that can be opened.');
    }
    return pack;
  }

  has(name: string): boolean {
    const entry = this.zip.files[name];
    return Boolean(entry) && !entry.dir;
  }

  names(): string[] {
    return Object.keys(this.zip.files).filter((name) => !this.zip.files[name].dir);
  }

  /** The part as a tree. The tree is the part from here on: change it and it is saved. */
  async xml(name: string): Promise<XmlDocument> {
    const known = this.parsed.get(name);
    if (known) return known;
    const entry = this.zip.files[name];
    if (!entry || entry.dir) throw new EditError('UNREADABLE', `The file has no ${name}.`);
    const text = await entry.async('string');
    this.xmlBytes += text.length;
    if (this.xmlBytes > MAX_XML_BYTES) {
      throw new EditError('UNREADABLE', 'The file is too large to edit here.');
    }
    let document: XmlDocument;
    try {
      // A byte-order mark is not markup.
      document = parseXml(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    } catch (error) {
      throw new EditError(
        'UNREADABLE',
        `${name} could not be read: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    this.parsed.set(name, document);
    return document;
  }

  async root(name: string): Promise<XmlElement> {
    return (await this.xml(name)).root;
  }

  /** Adds or replaces a part with a tree. */
  put(name: string, document: XmlDocument): void {
    this.parsed.set(name, document);
    this.zip.file(name, '');
  }

  async bytes(name: string): Promise<Uint8Array> {
    const entry = this.zip.files[name];
    if (!entry || entry.dir) throw new EditError('UNREADABLE', `The file has no ${name}.`);
    return entry.async('uint8array');
  }

  putBytes(name: string, bytes: Uint8Array): void {
    this.parsed.delete(name);
    this.zip.file(name, bytes);
  }

  remove(name: string): void {
    this.parsed.delete(name);
    this.zip.remove(name);
  }

  /** A name of the form `prefix<N>suffix` that no part has, N one past the highest in use. */
  freeName(prefix: string, suffix: string): string {
    let highest = 0;
    for (const name of this.names()) {
      if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue;
      const number = Number(name.slice(prefix.length, name.length - suffix.length));
      if (Number.isInteger(number) && number > highest) highest = number;
    }
    return `${prefix}${highest + 1}${suffix}`;
  }

  async save(): Promise<Uint8Array> {
    for (const [name, document] of this.parsed) this.zip.file(name, serializeXml(document));
    return this.zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  }

  // Content types

  async setContentType(name: string, contentType: string): Promise<void> {
    const types = await this.root('[Content_Types].xml');
    const partName = `/${name}`;
    const existing = elements(types, 'Override').find(
      (override) => attr(override, 'PartName') === partName
    );
    if (existing) setAttr(existing, 'ContentType', contentType);
    else types.children.push(el('Override', { PartName: partName, ContentType: contentType }));
  }

  async contentTypeOf(name: string): Promise<string | null> {
    const types = await this.root('[Content_Types].xml');
    const partName = `/${name}`;
    const override = elements(types, 'Override').find(
      (candidate) => attr(candidate, 'PartName') === partName
    );
    if (override) return attr(override, 'ContentType');
    const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
    const fallback = elements(types, 'Default').find(
      (candidate) => attr(candidate, 'Extension')?.toLowerCase() === extension
    );
    return fallback ? attr(fallback, 'ContentType') : null;
  }

  async dropContentType(name: string): Promise<void> {
    const types = await this.root('[Content_Types].xml');
    const partName = `/${name}`;
    for (const override of elements(types, 'Override')) {
      if (attr(override, 'PartName') === partName) removeChild(types, override);
    }
  }

  // Relationships

  /** Where a part's relationships are kept (`''` for the package's own). */
  static relsOf(name: string): string {
    const slash = name.lastIndexOf('/');
    const folder = slash === -1 ? '' : name.slice(0, slash + 1);
    return `${folder}_rels/${name.slice(slash + 1)}.rels`;
  }

  async relationships(name: string): Promise<Relationship[]> {
    const relsName = OfficePackage.relsOf(name);
    if (!this.has(relsName) && !this.parsed.has(relsName)) return [];
    const root = await this.root(relsName);
    return elements(root, 'Relationship').map((element) => {
      const type = attr(element, 'Type') ?? '';
      const external = attr(element, 'TargetMode') === 'External';
      const written = attr(element, 'Target') ?? '';
      return {
        id: attr(element, 'Id') ?? '',
        type,
        kind: type.slice(type.lastIndexOf('/') + 1),
        target: external ? written : resolveTarget(name, written),
        external,
        element,
      };
    });
  }

  async related(name: string, kind: string): Promise<Relationship | null> {
    return (await this.relationships(name)).find((rel) => rel.kind === kind) ?? null;
  }

  /** Adds a relationship from `name` to the part `target` and returns its id. */
  async relate(name: string, type: string, target: string): Promise<string> {
    const relsName = OfficePackage.relsOf(name);
    if (!this.has(relsName) && !this.parsed.has(relsName)) {
      this.put(relsName, {
        prolog: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n',
        root: el('Relationships', { xmlns: RELS_NS }),
      });
    }
    const root = await this.root(relsName);
    let highest = 0;
    for (const element of elements(root, 'Relationship')) {
      const match = /^rId(\d+)$/.exec(attr(element, 'Id') ?? '');
      if (match) highest = Math.max(highest, Number(match[1]));
    }
    // Ids that are not rId<N> cannot collide with one that is.
    const id = `rId${highest + 1}`;
    root.children.push(
      el('Relationship', { Id: id, Type: type, Target: relativeTarget(name, target) })
    );
    return id;
  }

  async unrelate(name: string, id: string): Promise<void> {
    const relsName = OfficePackage.relsOf(name);
    if (!this.has(relsName) && !this.parsed.has(relsName)) return;
    const root = await this.root(relsName);
    for (const element of elements(root, 'Relationship')) {
      if (attr(element, 'Id') === id) removeChild(root, element);
    }
  }
}

/** A relationship's target, written relative to the part it is from, as a path in the zip. */
export function resolveTarget(from: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = from.split('/').slice(0, -1);
  for (const step of target.split('/')) {
    if (step === '..') parts.pop();
    else if (step !== '.' && step !== '') parts.push(step);
  }
  return parts.join('/');
}

/** A path in the zip as a target relative to the part `from`. */
export function relativeTarget(from: string, target: string): string {
  const base = from.split('/').slice(0, -1);
  const to = target.split('/');
  let shared = 0;
  while (shared < base.length && shared < to.length - 1 && base[shared] === to[shared]) shared += 1;
  return [...base.slice(shared).map(() => '..'), ...to.slice(shared)].join('/');
}

/** The package's main part: the one its own relationships call the office document. */
export async function mainPart(pack: OfficePackage, fallback: string): Promise<string> {
  const rel = await pack.related('', 'officeDocument');
  const name = rel && !rel.external ? rel.target : fallback;
  if (!pack.has(name)) throw new EditError('UNREADABLE', 'The file has no main part.');
  return name;
}

export { child };
