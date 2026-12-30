/**
 * Small, exact edits to a file a chat produced or a person uploaded,
 * with no model in the way: read the file into an outline, apply a list
 * of operations to its own bytes, get the changed file back (types.ts
 * says what those are).
 *
 * A file type is one entry in `EDITORS`. To add one — a PDF's pages, a
 * Markdown file's sections — write its `DocumentEditor`, list it here
 * and name its extension in `editableKind` (pure.ts); the versions, the
 * comments and the editor's screen take it from there.
 */

import { csvEditor, tsvEditor } from './delimited';
import { docxEditor } from './docx';
import { pptxEditor } from './pptx';
import { xlsxEditor } from './xlsx';
import {
  EditError,
  type AppliedEdit,
  type DocumentEditor,
  type DocumentOutline,
  type EditOp,
} from './types';

export * from './pure';

const EDITORS: DocumentEditor[] = [pptxEditor, docxEditor, xlsxEditor, csvEditor, tsvEditor];

export function editorFor(filename: string): DocumentEditor | null {
  const dot = filename.lastIndexOf('.');
  const extension = dot === -1 ? '' : filename.slice(dot + 1).toLowerCase();
  return EDITORS.find((editor) => editor.extensions.includes(extension)) ?? null;
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof EditError) throw error;
    // Whatever a malformed file trips over is the file being unreadable.
    throw new EditError(
      'UNREADABLE',
      `The file could not be read for editing: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/** The file's outline. Throws `EditError`. */
export async function readOutline(filename: string, bytes: Uint8Array): Promise<DocumentOutline> {
  const editor = editorFor(filename);
  if (!editor) throw new EditError('UNSUPPORTED', 'This kind of file cannot be edited here.');
  return guarded(() => editor.read(bytes));
}

/** The file with the operations applied, all of them or none. Throws `EditError`. */
export async function applyEdits(
  filename: string,
  bytes: Uint8Array,
  ops: EditOp[]
): Promise<AppliedEdit> {
  const editor = editorFor(filename);
  if (!editor) throw new EditError('UNSUPPORTED', 'This kind of file cannot be edited here.');
  return guarded(() => editor.apply(bytes, ops));
}
