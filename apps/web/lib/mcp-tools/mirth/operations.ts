/**
 * why: every route of `MIRTH_OPERATIONS`
 * (packages/connector-mirth/src/operations.ts) is a tool of its own, with a
 * schema built from the operation's own fields, so a wrong type is a
 * validation error before anything is sent, and the whole REST API is covered
 * without a generic "issue a request" tool.
 *
 * invariant: the generated tools run on the runtime index.ts hands in (the
 * same `call`, the same per-instance exposure gate, the same cards), so a
 * generated tool is gated and reported exactly like a hand-written one.
 * Destructive operations become a `_preview` / `_confirm` pair on the shared
 * issue-preview card.
 *
 * invariant: an XML document never travels as an argument or an answer
 * (staged-xml.ts). A body Mirth reads as XML is `<name>FileId`, the id of a
 * staged file, and a read answers XML by staging it: always where the route
 * only speaks XML, on `format: "xml"` where it also speaks JSON.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  MIRTH_OPERATIONS,
  fillPath,
  mirthPermission,
  textOf,
  toMirthDate,
} from '@renkei/connector-mirth';
import type {
  BodySpec,
  MirthPermission,
  OperationSpec,
  ParamSpec,
  ParamType,
} from '@renkei/connector-mirth';
import type { MirthApiRequest, WireApiResponse } from '@/lib/mirth/service-client';
import {
  APP_ONLY_META,
  ISSUE_PREVIEW_URI,
  confirmGuard,
  newPreviewId,
  previewToolMeta,
} from '../widgets';
import { REF_ARGS } from './resolve';
import { stagedLine, xmlArg, type XmlFiles } from './staged-xml';

export interface OperationRuntime {
  call(
    instanceId: string,
    what: string,
    request: MirthApiRequest
  ): Promise<{ ok: true; response: WireApiResponse } | { ok: false; message: string }>;
  exposureRefusal(instanceId: string, permission: MirthPermission): Promise<string | null>;
  instanceName(instanceId: string): Promise<string>;
  /** invariant: null when the name cannot be told. A card never shows the id. */
  refName?(
    instanceId: string,
    argName: string,
    value: string,
    args: Record<string, unknown>
  ): Promise<string | null>;
  /**
   * invariant: called only after a successful call, with the validated
   * arguments, and must not throw.
   *
   * why: index.ts records the PHI access trail for the message operations
   * through it and ignores the rest.
   */
  recordAccess?(tool: string, args: Record<string, unknown>): Promise<void>;

  xmlFiles: XmlFiles;
  maxChars: number;
}

type ToolResult = {
  content: { type: 'text'; text: string }[];
  isError?: true;
  structuredContent?: Record<string, unknown>;
};

const text = (value: string): ToolResult => ({ content: [{ type: 'text' as const, text: value }] });
const errText = (value: string): ToolResult => ({
  content: [{ type: 'text' as const, text: value }],
  isError: true as const,
});

function clip(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}\n…[truncated at ${maxChars} of ${value.length} characters]`;
}

function schemaFor(type: ParamType): z.ZodTypeAny {
  if (typeof type === 'object') {
    return type.multiple ? z.array(z.enum(type.enum)) : z.enum(type.enum);
  }
  switch (type) {
    case 'string':
      return z.string().min(1);
    case 'int':
      return z.number().int();
    case 'boolean':
      return z.boolean();
    case 'string[]':
      return z.array(z.string().min(1));
    case 'int[]':
      return z.array(z.number().int());
    case 'iso-date':
      return z
        .string()
        .min(1)
        .refine((value) => toMirthDate(value) !== undefined, 'Expected an ISO 8601 date-time.');
  }
}

/**
 * why: a reference argument (see resolve.ts) also accepts a name, so an
 * integer id becomes int-or-string and a list of them a list of either. The
 * wrapper in index.ts resolves the name before the handler runs.
 */
function fieldFor(param: ParamSpec): z.ZodTypeAny {
  const ref = REF_ARGS[param.name];
  let schema = schemaFor(param.type);
  if (ref && param.type === 'int') schema = z.union([z.number().int(), z.string().min(1)]);
  if (ref && param.type === 'int[]') {
    schema = z.array(z.union([z.number().int(), z.string().min(1)]));
  }
  const description =
    (param.type === 'iso-date' ? `${param.description} ISO 8601.` : param.description) +
    (ref ? ` Accepts the ${ref.replace(/_/g, ' ')} id or its name.` : '');
  const base = schema.describe(description);
  return param.required ? base : base.optional();
}

export function xmlDocumentsOf(operation: OperationSpec): { name: string; required: boolean }[] {
  const body = operation.body;
  if (!body) return [];
  if (body.kind === 'xml') return [{ name: body.name, required: body.required !== false }];
  if (body.kind === 'multipart') {
    return body.parts.map((part) => ({ name: part.name, required: part.required === true }));
  }
  return [];
}

const choosesFormat = (operation: OperationSpec): boolean =>
  operation.kind === 'read' && operation.accept === undefined;

export function answersXml(operation: OperationSpec, args: Record<string, unknown>): boolean {
  if (operation.accept === 'application/xml') return true;
  return choosesFormat(operation) && args.format === 'xml';
}

const xmlField = (description: string): z.ZodTypeAny =>
  z
    .string()
    .min(1)
    .describe(
      `${description} Given as the id of the staged file that holds it: a read tool stages ` +
        'the current one (format "xml"), sandbox_run_python edits it.'
    );

export function inputSchemaFor(
  operation: OperationSpec
): z.ZodObject<Record<string, z.ZodTypeAny>> {
  const shape: Record<string, z.ZodTypeAny> = {
    instanceId: z.string().uuid().describe('From mirth_list_instances.'),
  };
  for (const param of operation.params) shape[param.name] = fieldFor(param);
  const body = operation.body;
  if (body) {
    if (body.kind === 'xml') {
      const field = xmlField(body.description);
      shape[xmlArg(body.name)] = body.required === false ? field.optional() : field;
    } else if (body.kind === 'text') {
      const field = z.string().describe(body.description);
      shape[body.name] = body.required === false ? field.optional() : field;
    } else if (body.kind === 'xml-value') {
      const field = (
        body.shape === 'string-map' ? z.record(z.string(), z.string()) : z.string().min(1)
      ).describe(body.description);
      shape[body.name] = body.required === false ? field.optional() : field;
    } else if (body.kind === 'form') {
      for (const field of body.fields) shape[field.name] = fieldFor(field);
    } else if (body.kind === 'multipart') {
      for (const part of body.parts) {
        const field = xmlField(part.description);
        shape[xmlArg(part.name)] = part.required ? field : field.optional();
      }
    }
  }
  if (choosesFormat(operation)) {
    shape.format = z
      .enum(['json', 'xml'])
      .optional()
      .describe(
        'Default json, answered here. "xml" stages the answer as a file in your scratch space — ' +
          'the form the tools that save it take — and answers its id.'
      );
  }
  return z.object(shape);
}

function queryValue(value: unknown): string | number | boolean | string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    const items = value.map(String);
    return items.length ? items : undefined;
  }
  return undefined;
}

const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * vendor: Mirth's XML body reader turns XStream XML back into a Java String
 * or Map<String,String>.
 *
 * invariant: undefined when nothing was given (an empty string, an empty map,
 * or not a value of the shape at all).
 */
export function xstreamValue(shape: 'string' | 'string-map', value: unknown): string | undefined {
  if (shape === 'string') {
    return typeof value === 'string' && value.trim()
      ? `<string>${escapeXml(value)}</string>`
      : undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter(([, v]) => typeof v === 'string');
  if (!entries.length) return undefined;
  return `<map>${entries
    .map(
      ([k, v]) =>
        `<entry><string>${escapeXml(k)}</string><string>${escapeXml(String(v))}</string></entry>`
    )
    .join('')}</map>`;
}

/** why: built by hand, so multipart needs no dependency. */
export function multipartBody(
  parts: { name: string; value: string }[],
  boundary: string
): { body: string; contentType: string } {
  const lines: string[] = [];
  for (const part of parts) {
    lines.push(`--${boundary}`);
    lines.push(`Content-Disposition: form-data; name="${part.name}"`);
    lines.push('Content-Type: application/xml');
    lines.push('');
    lines.push(part.value);
  }
  lines.push(`--${boundary}--`);
  lines.push('');
  return { body: lines.join('\r\n'), contentType: `multipart/form-data; boundary=${boundary}` };
}

export function requestFor(
  operation: OperationSpec,
  args: Record<string, unknown>,
  documents: Readonly<Record<string, string>> = {}
): { ok: true; request: MirthApiRequest } | { ok: false; error: string } {
  const pathValues: Record<string, string | number> = {};
  const query: NonNullable<MirthApiRequest['query']> = {};
  for (const param of operation.params) {
    const value = args[param.name];
    if (param.in === 'path') {
      if (value === undefined || value === null || value === '') {
        return { ok: false, error: `${param.name} is required.` };
      }
      pathValues[param.name] = typeof value === 'number' ? value : String(value);
      continue;
    }
    const forwarded = queryValue(value);
    if (forwarded === undefined) {
      if (param.required) return { ok: false, error: `${param.name} is required.` };
      continue;
    }
    if (param.type === 'iso-date') {
      const date = typeof forwarded === 'string' ? toMirthDate(forwarded) : undefined;
      if (!date) return { ok: false, error: `${param.name} must be an ISO 8601 date-time.` };
      query[param.wire ?? param.name] = date;
      continue;
    }
    query[param.wire ?? param.name] = forwarded;
  }

  const request: MirthApiRequest = {
    method: operation.method,
    path: fillPath(operation.path, pathValues),
    ...(Object.keys(query).length ? { query } : {}),
    ...(operation.accept
      ? { accept: operation.accept }
      : answersXml(operation, args)
        ? { accept: 'application/xml' as const }
        : {}),
  };

  const body = operation.body;
  if (body) {
    if (body.kind === 'xml') {
      const value = documents[body.name] ?? '';
      if (!value.trim()) {
        if (body.required !== false) {
          return { ok: false, error: `${xmlArg(body.name)} is required.` };
        }
      } else {
        request.body = value;
        request.contentType = 'application/xml';
      }
    } else if (body.kind === 'text') {
      const value = typeof args[body.name] === 'string' ? String(args[body.name]) : '';
      if (!value.trim()) {
        if (body.required !== false) return { ok: false, error: `${body.name} is required.` };
      } else {
        request.body = value;
        request.contentType = 'text/plain';
      }
    } else if (body.kind === 'xml-value') {
      const value = xstreamValue(body.shape, args[body.name]);
      if (value === undefined) {
        if (body.required !== false) return { ok: false, error: `${body.name} is required.` };
      } else {
        request.body = value;
        request.contentType = 'application/xml';
      }
    } else if (body.kind === 'form') {
      const form = new URLSearchParams();
      for (const field of body.fields) {
        const value = queryValue(args[field.name]);
        if (value === undefined) {
          if (field.required) return { ok: false, error: `${field.name} is required.` };
          continue;
        }
        for (const item of Array.isArray(value) ? value : [String(value)])
          form.append(field.name, item);
      }
      request.body = form.toString();
      request.contentType = 'application/x-www-form-urlencoded';
    } else if (body.kind === 'multipart') {
      const parts: { name: string; value: string }[] = [];
      for (const part of body.parts) {
        const value = documents[part.name] ?? '';
        if (!value.trim()) {
          if (part.required) return { ok: false, error: `${xmlArg(part.name)} is required.` };
          continue;
        }
        parts.push({ name: part.name, value });
      }
      const built = multipartBody(parts, `renkei-${newPreviewId()}`);
      request.body = built.body;
      request.contentType = built.contentType;
    }
  }
  return { ok: true, request };
}

async function documentsFor(
  operation: OperationSpec,
  args: Record<string, unknown>,
  xmlFiles: XmlFiles
): Promise<
  | { ok: true; xml: Record<string, string>; filenames: Record<string, string> }
  | { ok: false; error: string }
> {
  const xml: Record<string, string> = {};
  const filenames: Record<string, string> = {};
  for (const document of xmlDocumentsOf(operation)) {
    const fileId = args[xmlArg(document.name)];
    if (typeof fileId !== 'string' || !fileId.trim()) continue;
    const read = await xmlFiles.read(fileId.trim());
    if (!read.ok) return { ok: false, error: `${xmlArg(document.name)}: ${read.message}` };
    xml[document.name] = read.xml;
    filenames[document.name] = read.filename;
  }
  return { ok: true, xml, filenames };
}

function parseJson(body: string): unknown {
  if (!body.trim()) return null;
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

function phrase(response: WireApiResponse, maxChars: number): string {
  if (!response.body.trim()) return `Done (Mirth answered ${response.status}).`;
  const json = response.contentType?.includes('json') ? parseJson(response.body) : null;
  if (json !== null && typeof json !== 'string') {
    return clip(JSON.stringify(json, null, 2), maxChars);
  }
  return clip(response.body, maxChars);
}

function titleFor(operation: OperationSpec): string {
  return `Mirth · ${operation.kind === 'read' ? 'Read' : 'Act'} — ${operation.title}`;
}

function descriptionFor(operation: OperationSpec): string {
  const permission = mirthPermission(operation.permission).label.toLowerCase();
  const note =
    operation.kind === 'destructive'
      ? ` Permanent: the user confirms on a card. Needs "${permission}" enabled for the instance on the Connectors page.`
      : ` Needs "${permission}" enabled for the instance on the Connectors page.`;
  return `${operation.description}${note}`;
}

const BODY_PREVIEW_CHARS = 800;

/** invariant: `link` opens a document the row only names. */
interface CardField {
  label: string;
  value: string;
  link?: { href: string; label: string };
}

/**
 * invariant: arguments that point at one record Mirth never names (a message,
 * an event…) are said, not shown.
 */
const UNNAMED_RECORDS: Record<string, string> = {
  messageId: 'One message',
  eventId: 'One event',
  attachmentId: 'One attachment',
  serverId: 'One server',
  patientId: 'One patient',
};

async function cardFields(
  operation: OperationSpec,
  args: Record<string, unknown>,
  instanceName: string,
  runtime: OperationRuntime,
  documents: { xml: Record<string, string>; filenames: Record<string, string> }
): Promise<CardField[]> {
  const fields: CardField[] = [
    { label: 'Instance', value: instanceName },
    { label: 'Operation', value: operation.title },
  ];
  const instanceId = typeof args.instanceId === 'string' ? args.instanceId : '';
  for (const param of operation.params) {
    const value = args[param.name];
    if (value === undefined || value === null || value === '') continue;
    const kind = REF_ARGS[param.name];
    if (kind) {
      const list = Array.isArray(value) ? value : [value];
      const shown = await Promise.all(
        list.map(async (item) => {
          const named = await runtime
            .refName?.(instanceId, param.name, textOf(item), args)
            .catch(() => null);
          if (named) return named;
          const noun = kind.replace(/_/g, ' ');
          return `${/^[aeiou]/.test(noun) ? 'An' : 'A'} ${noun}`;
        })
      );
      fields.push({ label: param.name, value: shown.join(', ') });
      continue;
    }
    const unnamed = UNNAMED_RECORDS[param.name];
    if (unnamed) {
      fields.push({ label: param.name, value: unnamed });
      continue;
    }
    fields.push({
      label: param.name,
      value: Array.isArray(value) ? value.map(String).join(', ') : textOf(value),
    });
  }
  const body = operation.body;
  const bodyNames =
    body === undefined
      ? []
      : body.kind === 'form'
        ? body.fields.map((field) => field.name)
        : body.kind === 'multipart'
          ? body.parts.map((part) => part.name)
          : [body.name];
  for (const name of bodyNames) {
    // why: a document's XML is not something a person reads on a card, and
    // the file's id is not for a person either, so it is named by its file
    // and opened from a link.
    const document = documents.xml[name];
    if (document !== undefined) {
      const filename = documents.filenames[name];
      const fileId = args[xmlArg(name)];
      const href = typeof fileId === 'string' ? runtime.xmlFiles.link(fileId.trim()) : null;
      fields.push({
        label: name,
        value: `${filename} (${document.length.toLocaleString('en')} characters)`,
        ...(href ? { link: { href, label: `Open ${filename}` } } : {}),
      });
      continue;
    }
    const value = args[name];
    if (typeof value === 'string' && value.trim())
      fields.push({ label: name, value: clip(value, BODY_PREVIEW_CHARS) });
    else if (typeof value === 'object' && value !== null && !Array.isArray(value))
      fields.push({ label: name, value: clip(JSON.stringify(value), BODY_PREVIEW_CHARS) });
    else if (Array.isArray(value))
      fields.push({ label: name, value: value.map(String).join(', ') });
    else if (value !== undefined && value !== null && value !== '')
      fields.push({ label: name, value: textOf(value) });
  }
  fields.push({ label: 'Undo', value: 'None — Mirth applies it immediately' });
  return fields;
}

/**
 * security: registration only means the caller holds the permission on some
 * connected instance. The per-instance check runs again on every call.
 */
export function registerOperationTools(
  server: McpServer,
  runtime: OperationRuntime,
  granted: ReadonlySet<string>,
  operations: readonly OperationSpec[] = MIRTH_OPERATIONS
): void {
  for (const operation of operations.filter((candidate) => granted.has(candidate.permission))) {
    const name = `mirth_${operation.tool}`;
    const inputSchema = inputSchemaFor(operation);

    const execute = async (args: Record<string, unknown>): Promise<ToolResult> => {
      const instanceId = typeof args.instanceId === 'string' ? args.instanceId : '';
      const refusal = await runtime.exposureRefusal(instanceId, operation.permission);
      if (refusal) return errText(refusal);
      const documents = await documentsFor(operation, args, runtime.xmlFiles);
      if (!documents.ok) return errText(documents.error);
      const built = requestFor(operation, args, documents.xml);
      if (!built.ok) return errText(built.error);
      const answered = await runtime.call(instanceId, operation.title.toLowerCase(), built.request);
      if (!answered.ok) return errText(answered.message);
      await runtime.recordAccess?.(operation.tool, args);
      if (answersXml(operation, args) && answered.response.body.trim()) {
        const staged = await runtime.xmlFiles.stage(operation.title, answered.response.body);
        if (!staged.ok)
          return errText(`Mirth answered, but the document was not staged: ${staged.message}`);
        return text(stagedLine(operation.title, staged));
      }
      return text(phrase(answered.response, runtime.maxChars));
    };

    if (operation.kind !== 'destructive') {
      server.registerTool(
        name,
        {
          title: titleFor(operation),
          description: descriptionFor(operation),
          annotations: { readOnlyHint: operation.kind === 'read' },
          inputSchema,
        },
        execute
      );
      continue;
    }

    server.registerTool(
      `${name}_preview`,
      {
        title: `${titleFor(operation)} (preview)`,
        description:
          `Show the user an interactive card to confirm or cancel: ${descriptionFor(operation)} ` +
          `This is the only way to run it here.`,
        annotations: { readOnlyHint: false },
        _meta: previewToolMeta(ISSUE_PREVIEW_URI),
        inputSchema,
      },
      async (args: Record<string, unknown>) => {
        const instanceId = typeof args.instanceId === 'string' ? args.instanceId : '';
        const refusal = await runtime.exposureRefusal(instanceId, operation.permission);
        if (refusal) return errText(refusal);
        const documents = await documentsFor(operation, args, runtime.xmlFiles);
        if (!documents.ok) return errText(documents.error);
        const built = requestFor(operation, args, documents.xml);
        if (!built.ok) return errText(built.error);
        const instanceName = await runtime.instanceName(instanceId);
        return {
          content: [
            {
              type: 'text' as const,
              text:
                `${operation.title} is awaiting the user's decision on the preview card. Do not do ` +
                `it another way and do not repeat its contents in your reply; the user confirms or ` +
                `cancels from the card. If no card appeared in this client, ask the user how to proceed.`,
            },
          ],
          structuredContent: {
            kind: 'issue',
            previewId: newPreviewId(),
            title: operation.title,
            subtitle: `${instanceName} · ${operation.title}`,
            confirmTool: `${name}_confirm`,
            confirmLabel: 'Run it',
            confirmArgs: args,
            fields: await cardFields(operation, args, instanceName, runtime, documents),
          },
        };
      }
    );

    server.registerTool(
      `${name}_confirm`,
      {
        title: `${titleFor(operation)} (confirmed)`,
        description: `Run the operation the user confirmed on the preview card. ${confirmGuard(`${name}_preview`)}`,
        annotations: { readOnlyHint: false },
        _meta: APP_ONLY_META,
        inputSchema,
      },
      execute
    );
  }
}

export const SAMPLE_FILE_ID = 'ffffffff-2222-4333-8444-555555555555';

/** why: exported for the tests only. */
export function sampleArgsFor(operation: OperationSpec): Record<string, unknown> {
  const args: Record<string, unknown> = { instanceId: '11111111-2222-4333-8444-555555555555' };
  const sample = (param: ParamSpec): unknown => {
    if (typeof param.type === 'object')
      return param.type.multiple ? [param.type.enum[0]] : param.type.enum[0];
    switch (param.type) {
      case 'int':
        return 1;
      case 'boolean':
        return true;
      case 'string[]':
        return ['x'];
      case 'int[]':
        return [1];
      default:
        return 'x';
    }
  };
  for (const param of operation.params) if (param.required) args[param.name] = sample(param);
  const body: BodySpec | undefined = operation.body;
  if (body) {
    if (body.kind === 'xml') args[xmlArg(body.name)] = SAMPLE_FILE_ID;
    else if (body.kind === 'text') args[body.name] = 'x';
    else if (body.kind === 'xml-value') {
      args[body.name] = body.shape === 'string-map' ? { key: 'value' } : 'x';
    } else if (body.kind === 'form') {
      for (const field of body.fields) if (field.required) args[field.name] = sample(field);
    } else if (body.kind === 'multipart') {
      for (const part of body.parts) if (part.required) args[xmlArg(part.name)] = SAMPLE_FILE_ID;
    }
  }
  return args;
}
