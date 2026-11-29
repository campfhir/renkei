/**
 * A report's definition as a reader takes it in: its pages, the visuals
 * on each with the fields they show, and the filters at every level
 * (report, page, visual, and what a slicer has selected).
 *
 * The REST API names a report's pages and nothing else about what is on
 * them; the rest is only in the report's own file. So the report is
 * exported as a .pbix with a live connection (`Export?downloadType=LiveConnect`
 * — the layout without the model's data), and the layout is read out of
 * that zip. A report is saved in one of two formats and both are read:
 *
 * - **Legacy**: one `Report/Layout` file, UTF-16, with pages as `sections`
 *   and each visual's settings and filters as JSON held in a string.
 * - **PBIR** (the enhanced format): a file per page and per visual under
 *   `Report/definition/`.
 *
 * Fields and conditions are Power BI's query expressions in both. What
 * this reader does not recognise it says so, in place, rather than guess.
 */

import JSZip from 'jszip';
import { asRecord, isRecord } from '@renkei/guards';

export interface ReportFilter {
  /** What is filtered: `Sales[Region]`, or a measure or aggregation. */
  field: string;
  /** Categorical, Advanced, TopN, RelativeDate, …, as Power BI names it. */
  kind: string;
  /** What it keeps, in words; null when nothing is selected (it shows all). */
  condition: string | null;
  hidden: boolean;
  locked: boolean;
}

export interface ReportVisual {
  name: string;
  type: string;
  title: string;
  /** The fields it shows, by role: `Category: Sales[Region]`. */
  fields: { role: string; field: string }[];
  filters: ReportFilter[];
}

export interface ReportPage {
  name: string;
  displayName: string;
  hidden: boolean;
  filters: ReportFilter[];
  visuals: ReportVisual[];
}

export interface ReportLayout {
  format: 'legacy' | 'pbir';
  filters: ReportFilter[];
  pages: ReportPage[];
}

/** The most a .pbix may weigh, zipped, before it is refused. */
export const MAX_PBIX_BYTES = 25 * 1024 * 1024;
/** The most its layout may weigh once unzipped. */
const MAX_LAYOUT_BYTES = 16 * 1024 * 1024;

// ——— query expressions ———

/** Alias → table, from a query's `From`. */
type Sources = Map<string, string>;

function sourcesOf(from: unknown): Sources {
  const sources: Sources = new Map();
  if (!Array.isArray(from)) return sources;
  for (const raw of from) {
    const entry = asRecord(raw);
    if (typeof entry.Name === 'string' && typeof entry.Entity === 'string') {
      sources.set(entry.Name, entry.Entity);
    }
  }
  return sources;
}

function tableOf(expression: unknown, sources: Sources): string {
  const ref = asRecord(asRecord(expression).SourceRef);
  if (typeof ref.Entity === 'string') return ref.Entity;
  if (typeof ref.Source === 'string') return sources.get(ref.Source) ?? ref.Source;
  return '';
}

const AGGREGATIONS = [
  'Sum',
  'Average',
  'Count (distinct)',
  'Min',
  'Max',
  'Count',
  'Median',
  'Standard deviation',
  'Variance',
];

/** A field expression as `Table[Field]`; '' when it is not one this reads. */
export function fieldText(expression: unknown, sources: Sources = new Map()): string {
  const node = asRecord(expression);
  for (const key of ['Column', 'Measure'] as const) {
    if (isRecord(node[key])) {
      const inner = node[key];
      return `${tableOf(inner.Expression, sources)}[${String(inner.Property ?? '')}]`;
    }
  }
  if (isRecord(node.Aggregation)) {
    const inner = fieldText(node.Aggregation.Expression, sources);
    const name = AGGREGATIONS[Number(node.Aggregation.Function)] ?? 'Aggregate';
    return inner ? `${name} of ${inner}` : '';
  }
  if (isRecord(node.HierarchyLevel)) {
    const hierarchy = asRecord(asRecord(node.HierarchyLevel.Expression).Hierarchy);
    const table = tableOf(hierarchy.Expression, sources);
    return `${table}[${String(hierarchy.Hierarchy ?? '')}.${String(node.HierarchyLevel.Level ?? '')}]`;
  }
  return '';
}

/** A literal as Power BI writes it ('North', 10L, 1.5D, datetime'…') as plain text. */
export function literalText(raw: unknown): string {
  if (typeof raw !== 'string') return String(raw ?? '');
  const value = raw.trim();
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    return `"${value.slice(1, -1).replace(/''/g, "'")}"`;
  }
  const date = /^datetime'([^']+)'$/i.exec(value);
  if (date) return date[1].replace(/T00:00:00(\.0+)?$/, '');
  if (/^-?\d+(\.\d+)?[LDM]$/i.test(value)) return value.slice(0, -1);
  if (value === 'null') return '(blank)';
  return value;
}

function valueText(expression: unknown, sources: Sources): string {
  const node = asRecord(expression);
  if (isRecord(node.Literal)) return literalText(node.Literal.Value);
  const field = fieldText(node, sources);
  if (field) return field;
  if (isRecord(node.DateSpan)) return valueText(node.DateSpan.Expression, sources);
  if (isRecord(node.DateAdd)) {
    const amount = Number(node.DateAdd.Amount);
    const unit = ['day', 'week', 'month', 'year'][Number(node.DateAdd.TimeUnit)] ?? 'period';
    const from = valueText(node.DateAdd.Expression, sources);
    const offset = `${Math.abs(amount)} ${unit}${Math.abs(amount) === 1 ? '' : 's'}`;
    return amount < 0 ? `${offset} before ${from}` : `${offset} after ${from}`;
  }
  if (isRecord(node.Now)) return 'now';
  return '(a value Renkei does not read)';
}

const COMPARISONS = ['=', '>', '>=', '<', '<='];
const UNREAD = '(a condition Renkei does not read)';

/** One condition of a filter's `Where`, in words. */
export function conditionText(condition: unknown, sources: Sources = new Map()): string {
  const node = asRecord(condition);
  if (isRecord(node.In)) {
    const fields = Array.isArray(node.In.Expressions)
      ? node.In.Expressions.map((expression) => fieldText(expression, sources))
      : [];
    const rows = Array.isArray(node.In.Values) ? node.In.Values : [];
    const values = rows.map((row) =>
      (Array.isArray(row) ? row : [row]).map((cell) => valueText(cell, sources)).join(' + ')
    );
    const shown = values.slice(0, 25).join(', ');
    const more = values.length > 25 ? `, and ${values.length - 25} more` : '';
    return `${fields.join(' + ')} is ${shown}${more}`;
  }
  if (isRecord(node.Not)) {
    const inner = conditionText(node.Not.Expression, sources);
    // "x is a, b" negated reads better as "x is not a, b".
    return isRecord(asRecord(node.Not.Expression).In)
      ? inner.replace(' is ', ' is not ')
      : `not (${inner})`;
  }
  if (isRecord(node.Comparison)) {
    const sign = COMPARISONS[Number(node.Comparison.ComparisonKind)] ?? '?';
    return `${valueText(node.Comparison.Left, sources)} ${sign} ${valueText(node.Comparison.Right, sources)}`;
  }
  if (isRecord(node.Between)) {
    return (
      `${valueText(node.Between.Expression, sources)} is between ` +
      `${valueText(node.Between.LowerBound, sources)} and ${valueText(node.Between.UpperBound, sources)}`
    );
  }
  for (const [key, word] of [
    ['And', 'and'],
    ['Or', 'or'],
  ] as const) {
    if (isRecord(node[key])) {
      return `(${conditionText(node[key].Left, sources)} ${word} ${conditionText(node[key].Right, sources)})`;
    }
  }
  for (const [key, word] of [
    ['Contains', 'contains'],
    ['StartsWith', 'starts with'],
    ['EndsWith', 'ends with'],
  ] as const) {
    if (isRecord(node[key])) {
      return `${valueText(node[key].Left, sources)} ${word} ${valueText(node[key].Right, sources)}`;
    }
  }
  return UNREAD;
}

/** A filter's query (`{ From, Where }`) in words; null when it keeps everything. */
function whereText(filter: unknown): string | null {
  const query = asRecord(filter);
  if (!Array.isArray(query.Where) || query.Where.length === 0) return null;
  const sources = sourcesOf(query.From);
  return query.Where.map((entry) => conditionText(asRecord(entry).Condition, sources)).join(
    ' and '
  );
}

/** One entry of a filters list, either format: legacy names the field `expression`, PBIR `field`. */
function filterOf(raw: unknown): ReportFilter | null {
  const entry = asRecord(raw);
  const query = asRecord(entry.filter);
  const field = fieldText(entry.expression ?? entry.field, sourcesOf(query.From));
  if (!field) return null;
  const kind = typeof entry.type === 'string' ? entry.type : 'Categorical';
  let condition = whereText(entry.filter);
  // A Top N filter's rule is a subquery, not a Where the words above cover.
  if (condition === null && kind === 'TopN' && isRecord(entry.filter)) condition = UNREAD;
  return {
    field,
    kind,
    condition,
    hidden: entry.isHiddenInViewMode === true,
    locked: entry.isLockedInViewMode === true,
  };
}

function filtersOf(list: unknown): ReportFilter[] {
  return Array.isArray(list)
    ? list.map(filterOf).filter((filter): filter is ReportFilter => filter !== null)
    : [];
}

/** JSON held in a string (the legacy layout nests it that way); {} or [] when it is not. */
function parseNested(value: unknown, fallback: unknown): unknown {
  if (typeof value !== 'string') return value ?? fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/** A visual's title, when its author typed one. */
function titleOf(objects: unknown): string {
  const title = asRecord(objects).title;
  const properties = Array.isArray(title) ? asRecord(asRecord(title[0]).properties) : {};
  const literal = asRecord(asRecord(asRecord(properties.text).expr).Literal).Value;
  return typeof literal === 'string' ? literalText(literal).replace(/^"|"$/g, '') : '';
}

/** The field a condition is about: the first one it names. */
function conditionField(condition: unknown, sources: Sources): string {
  const node = asRecord(condition);
  if (isRecord(node.In) && Array.isArray(node.In.Expressions)) {
    return fieldText(node.In.Expressions[0], sources);
  }
  if (isRecord(node.Not)) return conditionField(node.Not.Expression, sources);
  for (const key of ['Comparison', 'Contains', 'StartsWith', 'EndsWith']) {
    if (isRecord(node[key])) return fieldText(node[key].Left, sources);
  }
  if (isRecord(node.Between)) return fieldText(node.Between.Expression, sources);
  for (const key of ['And', 'Or']) {
    if (isRecord(node[key])) return conditionField(node[key].Left, sources);
  }
  return '';
}

/** What a slicer has selected, as a filter on its own field. */
function slicerSelection(objects: unknown): ReportFilter[] {
  const general = asRecord(objects).general;
  const properties = Array.isArray(general) ? asRecord(asRecord(general[0]).properties) : {};
  const query = asRecord(asRecord(properties.filter).filter);
  const condition = whereText(query);
  if (condition === null || !Array.isArray(query.Where)) return [];
  const field = conditionField(asRecord(query.Where[0]).Condition, sourcesOf(query.From));
  return [
    { field: field || 'slicer', kind: 'Slicer selection', condition, hidden: false, locked: false },
  ];
}

// ——— legacy: Report/Layout ———

function legacyVisual(raw: unknown): ReportVisual | null {
  const container = asRecord(raw);
  const config = asRecord(parseNested(container.config, {}));
  const single = asRecord(config.singleVisual);
  if (!single.visualType) return null; // a group or an empty container
  const query = asRecord(single.prototypeQuery);
  const sources = sourcesOf(query.From);
  const selected = new Map<string, string>();
  if (Array.isArray(query.Select)) {
    for (const item of query.Select) {
      const name = asRecord(item).Name;
      if (typeof name === 'string') selected.set(name, fieldText(item, sources));
    }
  }
  const fields: { role: string; field: string }[] = [];
  for (const [role, projections] of Object.entries(asRecord(single.projections))) {
    if (!Array.isArray(projections)) continue;
    for (const projection of projections) {
      const ref = asRecord(projection).queryRef;
      if (typeof ref === 'string') fields.push({ role, field: selected.get(ref) || ref });
    }
  }
  return {
    name: typeof config.name === 'string' ? config.name : '',
    type: String(single.visualType),
    title: titleOf(single.vcObjects),
    fields,
    filters: [...filtersOf(parseNested(container.filters, [])), ...slicerSelection(single.objects)],
  };
}

function readLegacy(layout: Record<string, unknown>): ReportLayout {
  const sections = Array.isArray(layout.sections) ? layout.sections.filter(isRecord) : [];
  const pages = sections
    .slice()
    .sort((a, b) => Number(a.ordinal ?? 0) - Number(b.ordinal ?? 0))
    .map((section): ReportPage => {
      const config = asRecord(parseNested(section.config, {}));
      const containers = Array.isArray(section.visualContainers) ? section.visualContainers : [];
      return {
        name: String(section.name ?? ''),
        displayName: String(section.displayName ?? section.name ?? ''),
        // visibility 1 is "hidden in view mode".
        hidden: config.visibility === 1,
        filters: filtersOf(parseNested(section.filters, [])),
        visuals: containers
          .map(legacyVisual)
          .filter((visual): visual is ReportVisual => visual !== null),
      };
    });
  return { format: 'legacy', filters: filtersOf(parseNested(layout.filters, [])), pages };
}

// ——— PBIR: Report/definition/… ———

function pbirVisual(raw: Record<string, unknown>): ReportVisual | null {
  const visual = asRecord(raw.visual);
  if (!visual.visualType) return null; // a visual group
  const fields: { role: string; field: string }[] = [];
  for (const [role, state] of Object.entries(asRecord(asRecord(visual.query).queryState))) {
    const projections = asRecord(state).projections;
    if (!Array.isArray(projections)) continue;
    for (const projection of projections) {
      const entry = asRecord(projection);
      const field = fieldText(entry.field) || String(entry.queryRef ?? '');
      if (field) fields.push({ role, field });
    }
  }
  return {
    name: String(raw.name ?? ''),
    type: String(visual.visualType),
    title: titleOf(visual.visualContainerObjects),
    fields,
    filters: [...filtersOf(asRecord(raw.filterConfig).filters), ...slicerSelection(visual.objects)],
  };
}

function readPbir(files: Map<string, Record<string, unknown>>): ReportLayout {
  const root = 'definition/';
  const report = files.get(`${root}report.json`) ?? {};
  const order = asRecord(files.get(`${root}pages/pages.json`)).pageOrder;
  const pageIds = new Set<string>();
  for (const path of files.keys()) {
    const match = /^definition\/pages\/([^/]+)\/page\.json$/.exec(path);
    if (match) pageIds.add(match[1]);
  }
  const ordered = [
    ...(Array.isArray(order) ? order.filter((id): id is string => pageIds.has(String(id))) : []),
  ];
  for (const id of [...pageIds].sort()) if (!ordered.includes(id)) ordered.push(id);

  const pages = ordered.map((id): ReportPage => {
    const page = files.get(`${root}pages/${id}/page.json`) ?? {};
    const prefix = `${root}pages/${id}/visuals/`;
    const visuals = [...files.entries()]
      .filter(([path]) => path.startsWith(prefix) && path.endsWith('/visual.json'))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, visual]) => pbirVisual(visual))
      .filter((visual): visual is ReportVisual => visual !== null);
    return {
      name: String(page.name ?? id),
      displayName: String(page.displayName ?? page.name ?? id),
      hidden: page.visibility === 'HiddenInViewMode',
      filters: filtersOf(asRecord(page.filterConfig).filters),
      visuals,
    };
  });
  return { format: 'pbir', filters: filtersOf(asRecord(report.filterConfig).filters), pages };
}

// ——— the file ———

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The legacy layout's bytes as text: UTF-16LE, with or without a mark. */
function utf16(bytes: Uint8Array): string {
  return new TextDecoder('utf-16le').decode(bytes);
}

/**
 * A report's layout out of its .pbix; a string says why it could not be
 * read (not a zip, no layout in it, a paginated report's .rdl).
 */
export async function readPbixLayout(bytes: Uint8Array): Promise<ReportLayout | string> {
  if (bytes.length > MAX_PBIX_BYTES) {
    return `The report's file is larger than ${MAX_PBIX_BYTES / 1024 / 1024} MB; open it in Power BI instead.`;
  }
  // A paginated report exports as .rdl (XML), not a zip.
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    return 'Power BI exported something other than a .pbix file — a paginated report (.rdl) has no pages and filters to read this way.';
  }
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return 'The exported .pbix could not be opened.';
  }

  let read = 0;
  const bytesOf = async (path: string): Promise<Uint8Array | string> => {
    const data = await zip.file(path)!.async('uint8array');
    read += data.length;
    return read > MAX_LAYOUT_BYTES
      ? `The report's layout is larger than ${MAX_LAYOUT_BYTES / 1024 / 1024} MB; open it in Power BI instead.`
      : data;
  };

  if (zip.file('Report/Layout')) {
    const data = await bytesOf('Report/Layout');
    if (typeof data === 'string') return data;
    const layout = parseJson(utf16(data));
    return layout ? readLegacy(layout) : "The report's layout could not be read.";
  }

  const files = new Map<string, Record<string, unknown>>();
  for (const path of Object.keys(zip.files)) {
    if (!path.startsWith('Report/definition/') || !path.endsWith('.json')) continue;
    const data = await bytesOf(path);
    if (typeof data === 'string') return data;
    const parsed = parseJson(new TextDecoder('utf-8').decode(data));
    if (parsed) files.set(path.slice('Report/'.length), parsed);
  }
  if (files.size === 0) return 'The exported .pbix holds no report layout.';
  return readPbir(files);
}

// ——— as text ———

function filterLine(filter: ReportFilter): string {
  const flags = [filter.hidden ? 'hidden' : '', filter.locked ? 'locked' : '']
    .filter(Boolean)
    .join(', ');
  return (
    `${filter.field} — ${filter.condition ?? 'nothing selected (shows all)'}` +
    ` [${filter.kind}${flags ? `, ${flags}` : ''}]`
  );
}

/** The layout as text a model reads; `page` keeps one page (by name or display name). */
export function layoutText(layout: ReportLayout, page?: string): string {
  const wanted = page?.trim().toLowerCase();
  const pages = wanted
    ? layout.pages.filter(
        (p) => p.name.toLowerCase() === wanted || p.displayName.toLowerCase() === wanted
      )
    : layout.pages;
  const lines: string[] = [];
  lines.push(
    layout.filters.length ? 'Filters on the whole report:' : 'No filters on the whole report.'
  );
  for (const filter of layout.filters) lines.push(`- ${filterLine(filter)}`);
  for (const p of pages) {
    lines.push('', `Page "${p.displayName}"${p.hidden ? ' (hidden)' : ''} — ${p.name}`);
    if (p.filters.length) {
      lines.push('  Filters on this page:');
      for (const filter of p.filters) lines.push(`  - ${filterLine(filter)}`);
    }
    if (p.visuals.length === 0) lines.push('  No visuals.');
    for (const visual of p.visuals) {
      lines.push(`  - ${visual.type}${visual.title ? ` "${visual.title}"` : ''}`);
      const byRole = new Map<string, string[]>();
      for (const { role, field } of visual.fields) {
        byRole.set(role, [...(byRole.get(role) ?? []), field]);
      }
      for (const [role, fields] of byRole) lines.push(`      ${role}: ${fields.join(', ')}`);
      for (const filter of visual.filters) lines.push(`      filter: ${filterLine(filter)}`);
    }
  }
  if (wanted && pages.length === 0) {
    lines.push(
      '',
      `No page named "${page}". Pages: ${layout.pages.map((p) => p.displayName).join(', ')}.`
    );
  }
  return lines.join('\n');
}
