/**
 * chat_outline_file and chat_edit_file — the model's way to make a small
 * change to a Word, PowerPoint or Excel file of this chat without
 * writing it again: the same operations, on the file's own bytes, that
 * the person makes in the editor beside the chat (artifact-edit.ts,
 * @renkei/document-edit). Rewriting a deck to fix one title loses
 * everything the renderer does not make; an edit keeps the file and
 * changes the one thing.
 *
 * The outline names every part and field by an id; the edit names them
 * back, and carries the version the outline was of, so a file the person
 * changed in between is read again, not overwritten. Each edit is a new
 * version of the file, marked as the assistant's, which the person can
 * look at and take back.
 */

import { getOrgSettings } from '@renkei/settings';
import { MAX_OPS, editableKind, parseOps, type DocumentOutline } from '@renkei/document-edit/pure';
import { resolveArtifactAccess } from './artifact-access';
import { listArtifactComments } from './artifact-comments';
import { editArtifact, readArtifactOutline } from './artifact-edit';
import { findChatAttachment } from './attachments';
import { errorResult, textResult, type LocalTool, type LocalToolContext } from './local-tools';
import { createOutboundRedactor } from './outbound-redaction';

/** How much of a field or a sheet the model is shown; the rest it asks the file tools for. */
const SHOWN_FIELD_CHARS = 2_000;
const SHOWN_ROWS = 60;

const FILE_PROPERTIES = {
  attachmentId: {
    type: 'string',
    description: 'The file’s id, from the list of this chat’s files.',
  },
  filename: { type: 'string', description: 'The file’s name, if no id.' },
} as const;

async function fileOf(input: Record<string, unknown>, context: LocalToolContext) {
  const row = await findChatAttachment({
    chatId: context.chatId,
    ownerSubject: context.subject,
    id: typeof input.attachmentId === 'string' ? input.attachmentId.trim() : null,
    filename: typeof input.filename === 'string' ? input.filename.trim() : null,
  });
  if (!row) return null;
  return resolveArtifactAccess(context.subject, row, context.spaceId);
}

const clipped = (text: string): string =>
  text.length > SHOWN_FIELD_CHARS ? `${text.slice(0, SHOWN_FIELD_CHARS)}…` : text;

/** The outline as the model reads it: ids first, long text and long sheets cut short. */
export function outlineForModel(outline: DocumentOutline) {
  return {
    kind: outline.kind,
    operations: outline.supports,
    layouts: outline.layouts,
    parts: outline.parts.map((part, index) => ({
      id: part.id,
      number: index + 1,
      label: part.label,
      ...(part.layout !== null ? { layout: part.layout } : {}),
      ...(part.fields.length > 0
        ? {
            fields: part.fields.map((field) => ({
              id: field.id,
              role: field.role,
              text: clipped(field.text),
            })),
          }
        : {}),
      ...(part.notes !== null && part.notes !== '' ? { notes: clipped(part.notes) } : {}),
      ...(part.grid
        ? {
            // A cell is named as Excel names it: the column's letter and the row's number.
            columns: part.grid.columns,
            firstRow: part.grid.firstRow,
            rows: part.grid.rows.slice(0, SHOWN_ROWS),
            // What each cell shows, where a sheet has formulas or number formats.
            ...(part.grid.values &&
            part.grid.values.some((line, row) =>
              line.some((shown, column) => shown !== part.grid?.rows[row]?.[column])
            )
              ? { results: part.grid.values.slice(0, SHOWN_ROWS) }
              : {}),
            ...(part.grid.truncated || part.grid.rows.length > SHOWN_ROWS
              ? { more: 'The sheet goes on past what is listed.' }
              : {}),
          }
        : {}),
      ...(part.charts && part.charts.length > 0
        ? {
            charts: part.charts.map((chart) => ({
              title: chart.title,
              type: chart.type,
              series: chart.series.map((series) => series.name),
            })),
          }
        : {}),
    })),
  };
}

export function fileEditTools(): LocalTool[] {
  return [
    {
      def: {
        name: 'chat_outline_file',
        description:
          'Read a Word (.docx), PowerPoint (.pptx), Excel (.xlsx) or CSV/TSV file of this chat as its parts — slides, paragraphs, sheets, the one table of a CSV — each with an id, its text fields, and for a sheet or table its cells (rows: what each cell holds, a formula as its formula; results: what each shows, where that differs; charts: the sheet’s charts, which follow its cells). A paragraph’s layout is the kind of block it is (paragraph, heading1, bullet, numbered, quote…), and its indent how far in it is set. ' +
          'Call it before chat_edit_file: the ids and the version it answers with are what an edit names. Comments people left on the file that are still open come with it, each on the part it is about.',
        inputSchema: { type: 'object', properties: { ...FILE_PROPERTIES } },
      },
      readOnly: true,
      async execute(input, context) {
        const access = await fileOf(input, context);
        if (!access)
          return errorResult('No such file of yours in this chat; name it by id or name.');
        const read = await readArtifactOutline(access);
        if (!read.ok) return errorResult(read.err.message ?? 'The file could not be read.');
        // What people have asked for on the file, by the part each is pinned to.
        const comments = (await listArtifactComments(context.subject, access))
          .filter((comment) => !comment.resolved)
          .map((comment) => ({
            part: comment.partId,
            by: comment.authorName ?? 'the person',
            text: clipped(comment.body),
          }));
        return textResult(
          JSON.stringify({
            filename: access.row.filename,
            version: read.val.version,
            ...outlineForModel(read.val.outline),
            ...(comments.length > 0 ? { openComments: comments } : {}),
          })
        );
      },
    },
    {
      def: {
        name: 'chat_edit_file',
        description:
          'Make small changes to a Word, PowerPoint, Excel or CSV/TSV file of this chat in place, keeping everything else about it — its look, pictures, formatting. Use it, not chat_write_file, when the person asks to fix a title, reword a paragraph, reorder or remove slides, add speaker notes, change a cell or rename a sheet. ' +
          'Read the file with chat_outline_file first and pass its version; name parts and fields by the ids it gave. All the operations happen or none does, each a new version the person can take back. ' +
          'Operations: {"op":"setText","part":id,"field":id,"text":…} (for a sheet, field is the cell, like "B2"; text starting with = is a formula); ' +
          '{"op":"setNotes","part":id,"text":…} (speaker notes); {"op":"move","part":id,"to":n} (n counts from 0); ' +
          '{"op":"remove","part":id}; {"op":"duplicate","part":id}; {"op":"add","after":id or null,"text":…}; ' +
          '{"op":"setLayout","part":id,"layout":id} (a slide’s layout, or the kind of block a paragraph is); {"op":"indent","part":id,"by":1 or -1} (a paragraph or list item, a step in or out); {"op":"rename","part":id,"name":…} (a sheet). ' +
          'In a sheet or table: {"op":"insertRows","part":id,"at":n,"count":k} puts k empty rows in before row n and {"op":"removeRows",…} takes k out from row n on; insertColumns and removeColumns do the same with columns counted from 1 (A is 1); formulas, merged cells and charts follow. {"op":"setColumnWidth","part":id,"column":n,"width":pixels} (a workbook). ' +
          'A file takes only the operations its outline lists.',
        inputSchema: {
          type: 'object',
          properties: {
            ...FILE_PROPERTIES,
            version: {
              type: 'integer',
              description: 'The version chat_outline_file answered with.',
            },
            operations: {
              type: 'array',
              description: `The changes, in order (at most ${MAX_OPS}).`,
              items: { type: 'object' },
            },
          },
          required: ['version', 'operations'],
        },
      },
      readOnly: false,
      async execute(input, context) {
        if (context.readOnly) return errorResult('Read-only mode: nothing can be changed.');
        const parsed = parseOps(input.operations);
        if (!parsed.ok) return errorResult(parsed.why);
        if (!Number.isInteger(input.version)) {
          return errorResult('Pass the version chat_outline_file answered with.');
        }
        const access = await fileOf(input, context);
        if (!access)
          return errorResult('No such file of yours in this chat; name it by id or name.');
        if (!editableKind(access.row.filename)) {
          return errorResult(
            `${access.row.filename} is not a file that is edited in place; write it again with chat_write_file.`
          );
        }
        const settingsResult = await getOrgSettings();
        const settings = settingsResult.ok ? settingsResult.val : null;
        const edited = await editArtifact({
          access,
          ops: parsed.ops,
          baseVersion: Number(input.version),
          maxBytes: settings?.maxAttachmentBytes ?? 20_971_520,
          redactor: settings ? createOutboundRedactor(settings) : null,
          author: { subject: context.subject, kind: 'model' },
        });
        if (!edited.ok) {
          return errorResult(
            edited.err.type === 'STALE'
              ? 'The file has changed since that version; read it again with chat_outline_file and make the change to the file as it now is.'
              : `${edited.err.message ?? 'The change could not be made.'} Nothing was changed.`
          );
        }
        return textResult(
          JSON.stringify({
            filename: edited.val.row.filename,
            version: edited.val.version,
            changed: edited.val.summary,
            // Ids that changed with this edit: what was `key` is now `value` (null: removed).
            ...(Object.keys(edited.val.moved).length > 0 ? { renamedIds: edited.val.moved } : {}),
            ...outlineForModel(edited.val.outline),
          })
        );
      },
    },
  ];
}
