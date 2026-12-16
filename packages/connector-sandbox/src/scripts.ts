/**
 * why: the pure half of `sandbox_run_python`. The worker
 * (apps/worker-sandbox, src/scripts.ts) and apps/web's tool both go
 * through exactly this code, so a script is refused the same way
 * everywhere.
 *
 * why: a script at all, after "curated verbs, not a shell": a spreadsheet
 * of five thousand rows matched against one of seventy thousand by MRN is
 * not a thing a model should do by reading text dumps and retyping. At
 * that scale the wrong phone number lands on the wrong patient and
 * nothing looks wrong. The data-level step has to be a program, and the
 * program has to run where the files are.
 *
 * security: so the line moves from what runs to who runs it and where: a
 * throwaway directory holding copies of the caller's own staged files,
 * the caller's own unprivileged uid, no network, a memory and process
 * ceiling, a wall clock. Nothing it writes leaves except through the same
 * quota every other staged file is held to.
 */

import { validateFilename } from './naming';

/** why: source text in one call; a script, not a program. */
export const SCRIPT_CODE_MAX_CHARS = 64_000;
export const SCRIPT_DEFAULT_TIMEOUT_MS = 60_000;
/** why: the same ceiling as a workspace command: one tool call's wait. */
export const SCRIPT_MAX_TIMEOUT_MS = 10 * 60_000;

export const SCRIPT_MAX_INPUT_FILES = 50;
export const SCRIPT_MAX_OUTPUT_FILES = 50;
/** invariant: 1GB, counting the bytes copied into a run's `in/` across every input. */
export const SCRIPT_MAX_INPUT_BYTES = 1_073_741_824;
/** why: 2GB of address space (RLIMIT_AS); pandas on a 70k-row sheet sits well under it. */
export const SCRIPT_MAX_MEMORY_BYTES = 2 * 1_073_741_824;
/** security: counted per uid, so a fork bomb stops here. */
export const SCRIPT_MAX_PROCESSES = 64;
/** why: output to the model, at the workspace command's defaults. */
export const SCRIPT_OUTPUT_DEFAULT_CHARS = 30_000;
export const SCRIPT_OUTPUT_MAX_CHARS = 100_000;
/** invariant: runs one worker process has going at once, and one caller at once. */
export const SCRIPT_MAX_CONCURRENT_RUNS = 4;

/** invariant: the directories a script sees in its working directory. */
export const SCRIPT_INPUT_DIR = 'in';
export const SCRIPT_OUTPUT_DIR = 'out';
export const SCRIPT_MAIN_FILE = 'main.py';

export const SCRIPT_LANGUAGES = ['python'] as const;
export type ScriptLanguage = (typeof SCRIPT_LANGUAGES)[number];

/**
 * invariant: the libraries the image's interpreter carries beside the
 * standard library (docker/Dockerfile, target sandbox).
 *
 * why: one list, three readers, so none drifts from the others: the
 * worker's boot-time probe (which imports each and logs what it found),
 * the tool's description (which tells the model what it may reach for, by
 * package name) and the design doc.
 *
 * why: the data libraries came first (a spreadsheet matched against
 * another). The document libraries let a script author a Word document, a
 * slide deck, a PDF or a workbook richer than Markdown can express, and
 * update an existing one in place, which the text renderers cannot do at
 * all.
 */
export const SCRIPT_LIBRARIES: ReadonlyArray<{
  /** invariant: the name `import` takes. */
  module: string;
  /** invariant: the name pip installs. */
  package: string;

  use: string;
}> = [
  { module: 'pandas', package: 'pandas', use: 'tables — read, join, filter, pivot, total, write' },
  { module: 'numpy', package: 'numpy', use: 'arrays and arithmetic under pandas' },
  {
    module: 'openpyxl',
    package: 'openpyxl',
    use: 'read, edit and write .xlsx — an existing workbook updated with its formatting and formulas kept',
  },
  {
    module: 'xlsxwriter',
    package: 'XlsxWriter',
    use: 'write a new .xlsx with charts, formats and formulas',
  },
  {
    module: 'docx',
    package: 'python-docx',
    use: 'read, edit and write Word .docx — headings, tables, pictures, styles; an existing document or template updated in place',
  },
  {
    module: 'pptx',
    package: 'python-pptx',
    use: 'read, edit and write PowerPoint .pptx — slides, pictures, tables, native charts; an existing deck or template filled',
  },
  {
    module: 'reportlab',
    package: 'reportlab',
    use: 'lay out a PDF — text, tables, images, drawings',
  },
  { module: 'pypdf', package: 'pypdf', use: 'read, merge, split, rotate and stamp existing PDFs' },
  { module: 'PIL', package: 'Pillow', use: 'open, resize, crop, convert and compose images' },
  {
    module: 'matplotlib',
    package: 'matplotlib',
    use: 'plot data to a PNG or PDF (the Agg backend is preset)',
  },
  { module: 'dateutil', package: 'python-dateutil', use: 'parse dates' },
];

export function scriptLibrariesLine(): string {
  return SCRIPT_LIBRARIES.map((library) =>
    library.module === library.package.toLowerCase()
      ? library.package
      : `${library.package} (import ${library.module})`
  ).join(', ');
}

export function validateScriptCode(
  input: unknown
): { ok: true; code: string } | { ok: false; message: string } {
  const code = typeof input === 'string' ? input : '';
  if (!code.trim()) return { ok: false, message: 'A script is required.' };
  if (code.length > SCRIPT_CODE_MAX_CHARS) {
    return { ok: false, message: `A script is at most ${SCRIPT_CODE_MAX_CHARS} characters.` };
  }
  if (code.includes('\0')) return { ok: false, message: 'A script cannot contain a null byte.' };
  return { ok: true, code };
}

export function scriptTimeoutMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return SCRIPT_DEFAULT_TIMEOUT_MS;
  }
  return Math.min(SCRIPT_MAX_TIMEOUT_MS, Math.max(1_000, Math.floor(value)));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * invariant: absent or empty (null ids) means "every file I have staged",
 * which the worker resolves and bounds the same way.
 */
export function validateInputFileIds(
  input: unknown
): { ok: true; ids: string[] | null } | { ok: false; message: string } {
  if (input === undefined || input === null) return { ok: true, ids: null };
  if (!Array.isArray(input)) return { ok: false, message: 'files must be a list of file ids.' };
  if (input.length === 0) return { ok: true, ids: null };
  if (input.length > SCRIPT_MAX_INPUT_FILES) {
    return { ok: false, message: `A run takes at most ${SCRIPT_MAX_INPUT_FILES} files.` };
  }
  const ids: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string' || !UUID.test(raw)) {
      return { ok: false, message: 'Each entry in files must be a staged file id.' };
    }
    if (!ids.includes(raw)) ids.push(raw);
  }
  return { ok: true, ids };
}

/**
 * why: staged files are not unique by name (two pulls of `report.xlsx`),
 * and a script reads them by name, so a repeat gets a counter before its
 * extension: `report.xlsx`, `report (2).xlsx`. Names are already past
 * `validateFilename`; one that somehow is not falls back to the file's
 * own id so the run never fails on it.
 */
export function inputNamesFor(
  files: ReadonlyArray<{ id: string; filename: string }>
): Map<string, string> {
  const taken = new Set<string>();
  const names = new Map<string, string>();
  for (const file of files) {
    const checked = validateFilename(file.filename);
    const base = checked.ok ? checked.filename : file.id;
    let candidate = base;
    for (let counter = 2; taken.has(candidate.toLowerCase()); counter += 1) {
      const dot = base.lastIndexOf('.');
      candidate =
        dot > 0 ? `${base.slice(0, dot)} (${counter})${base.slice(dot)}` : `${base} (${counter})`;
    }
    taken.add(candidate.toLowerCase());
    names.set(file.id, candidate);
  }
  return names;
}

/**
 * why: kept here rather than in @renkei/document-render because the
 * worker does not carry that package, and a model-facing list of what to
 * name things is the tool description's job, not this one's.
 */
const OUTPUT_MEDIA_TYPES: Record<string, string> = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  jsonl: 'application/x-ndjson',
  xml: 'application/xml',
  html: 'text/html',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
  parquet: 'application/vnd.apache.parquet',
  zip: 'application/zip',
};

export function outputMediaType(filename: string): string {
  const dot = filename.lastIndexOf('.');
  const extension = dot > 0 ? filename.slice(dot + 1).toLowerCase() : '';
  return OUTPUT_MEDIA_TYPES[extension] ?? 'application/octet-stream';
}

/**
 * why: nothing hidden, on top of `validateFilename`'s rule: a `.cache` a
 * library left behind under `out/` is not a result.
 */
export function validateOutputName(name: string): { ok: true; filename: string } | { ok: false } {
  const checked = validateFilename(name);
  if (!checked.ok || checked.filename.startsWith('.')) return { ok: false };
  return checked;
}
