/**
 * Where a chart's data comes from when the model does not hand over the
 * rows itself: a file of this chat or its space (CSV, TSV, or an Excel
 * sheet), or the table in the message the person just sent. The file is
 * read here, on the server, as the person; what comes back is the table
 * and a few words on where it is from, for the note under the chart.
 *
 * What a source may say, and which kind of file a name is, are pure and
 * tested in chart-source.test.ts; the reading is this file's.
 */

import { readFileBytes } from './artifact-save-back';
import { isRecord } from '@renkei/guards';
import { parseDelimited, tableInText } from '@/lib/chart-data/delimited';
import type { DataTable } from '@/lib/chart-data/table';
import { readWorkbook } from '@/lib/chart-data/workbook';
import { fileCipherFor } from './artifact-access';
import { findAttachment } from './attachment-tools';
import {
  listAttachments,
  listSpaceArtifacts,
  readAttachmentBytes,
  type AttachmentRow,
} from './attachments';
import type { ContentCipher } from './content-crypto';
import type { LocalToolContext } from './local-tools';
import { listMessages } from './messages';
import { latestUserPrompt } from './prompt-text';
import { pickByName } from './sandbox-file-tools';

/** The largest file read for a chart. */
export const CHART_FILE_MAX_BYTES = 25 * 1_048_576;

export type ChartSource =
  { kind: 'file'; attachmentId: string; filename: string; sheet: string } | { kind: 'pasted' };

export type ChartSourceParse = { ok: true; source: ChartSource } | { ok: false; message: string };

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** A source as the tool is given it. */
export function parseChartSource(input: unknown): ChartSourceParse {
  if (!isRecord(input)) return { ok: false, message: 'source must be an object.' };
  const attachmentId = text(input.attachmentId);
  const filename = text(input.filename);
  const pasted = input.pasted === true;
  const named = attachmentId !== '' || filename !== '';
  if (named === pasted) {
    return {
      ok: false,
      message:
        'source names one place: a file (attachmentId, or filename) or pasted: true for the table in the person’s latest message.',
    };
  }
  if (pasted) return { ok: true, source: { kind: 'pasted' } };
  return { ok: true, source: { kind: 'file', attachmentId, filename, sheet: text(input.sheet) } };
}

export type FileKind = 'delimited' | 'workbook';

/** Which kind of table file a name and type say it is, or null for one that is neither. */
export function fileKindOf(filename: string, contentType: string): FileKind | null {
  const name = filename.toLowerCase();
  if (/\.(csv|tsv|tab|txt)$/.test(name)) return 'delimited';
  if (/\.(xlsx|xlsm)$/.test(name)) return 'workbook';
  if (/^text\/(csv|tab-separated-values|plain)/.test(contentType)) return 'delimited';
  if (contentType.includes('spreadsheetml.sheet')) return 'workbook';
  return null;
}

export type ChartSourceRead =
  { ok: true; table: DataTable; origin: string } | { ok: false; message: string };

/** The chat's own files, then its space's, oldest first within each. */
async function filesOf(context: LocalToolContext): Promise<AttachmentRow[]> {
  const own = await listAttachments({ chatId: context.chatId });
  if (!context.spaceId) return own;
  return [...(await listSpaceArtifacts(context.spaceId)), ...own];
}

async function readFile(
  context: LocalToolContext,
  source: Extract<ChartSource, { kind: 'file' }>
): Promise<ChartSourceRead> {
  let file: {
    id: string;
    filename: string;
    contentType: string;
    blobKey: string;
    cipher: ContentCipher | null;
  };
  if (source.attachmentId) {
    const found = await findAttachment(context, source.attachmentId);
    if (!found) return { ok: false, message: 'No such attachment in this chat.' };
    file = found;
  } else {
    const picked = pickByName(await filesOf(context), source.filename);
    if (!picked.ok) return { ok: false, message: picked.reason };
    file = { ...picked.file, cipher: await fileCipherFor(context, picked.file) };
  }
  const kind = fileKindOf(file.filename, file.contentType);
  if (!kind) {
    return {
      ok: false,
      message: `${file.filename} is not a table file. A chart reads CSV, TSV and Excel (.xlsx) files; for anything else, pass the rows yourself.`,
    };
  }
  if (!file.cipher) return { ok: false, message: 'No key opens this file for you.' };
  const bytes = await readFileBytes(context.subject, file.id, file, file.cipher);
  if (!bytes.ok) {
    return {
      ok: false,
      message:
        bytes.err.type === 'UNCONFIGURED'
          ? 'No file store is configured.'
          : `The file could not be read (${bytes.err.type}).`,
    };
  }
  if (bytes.val.byteLength > CHART_FILE_MAX_BYTES) {
    return {
      ok: false,
      message: `${file.filename} is larger than ${CHART_FILE_MAX_BYTES / 1_048_576} MB, more than a chart reads.`,
    };
  }
  if (kind === 'workbook') {
    const read = await readWorkbook(bytes.val, source.sheet || undefined);
    if (!read.ok) return read;
    return {
      ok: true,
      table: read.table,
      origin: source.sheet ? `${file.filename}, sheet ${source.sheet}` : file.filename,
    };
  }
  const read = parseDelimited(new TextDecoder('utf-8').decode(bytes.val));
  if (!read.ok) return { ok: false, message: `${file.filename}: ${read.message}` };
  return { ok: true, table: read.table, origin: file.filename };
}

/** The source's table, read as the person, and where it is from in a few words. */
export async function readChartSource(
  context: LocalToolContext,
  source: ChartSource
): Promise<ChartSourceRead> {
  if (source.kind === 'file') return readFile(context, source);
  const prompt = latestUserPrompt(await listMessages(context.chatId, context.cipher));
  const read = tableInText(prompt);
  if (!read) {
    return {
      ok: false,
      message:
        'The person’s latest message holds no table (lines of comma-, tab- or bar-separated values under a header). If the data is elsewhere, pass the rows yourself or name the file.',
    };
  }
  if (!read.ok) return read;
  return { ok: true, table: read.table, origin: 'Pasted in the chat' };
}
