/**
 * The document, folder, metadata and sharing tools — registered under BOTH
 * the SharePoint and OneDrive namespaces.
 *
 * They share one implementation because they are one API: a OneDrive is a
 * drive and a SharePoint document library is a drive, and once /me/drive has
 * been resolved to an id the calls are identical. What differs is the naming
 * a person expects and which scopes gate it, so each namespace supplies a
 * prefix, a title word, and how to find its default drive.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { MCPToolContext } from '../common';
import type { AuthedFetch } from '@renkei/delegate-client';
import type { GraphAuth } from './graph-auth';
import { withPresentationHint, callerFields } from '../common';
import {
  graphGet,
  graphPost,
  graphPatch,
  graphDelete,
  graphContentDownloadUrl,
  values,
  str,
  num,
  rec,
  textResult,
  errText,
  byteSize,
} from './client';
import { graphDownload } from '@renkei/connector-microsoft';
import { extractText } from '@renkei/document-text';
import { logger } from '@/lib/logger';
import type { ArtifactSource } from '@/lib/chat/artifact-source';
import {
  resolveDriveItem,
  resolveMyDriveId,
  type DriveItemRef,
  type ItemSelector,
} from './resolve';
import { createUploadSlot, throughAccount, type UploadSlotKind } from '../upload-slots';

export interface NamespaceOptions {
  /** 'sharepoint' | 'onedrive' */
  prefix: string;
  /** 'SharePoint' | 'OneDrive' — the title word. */
  title: string;
  /** OneDrive resolves /me/drive; SharePoint requires an explicit site. */
  usesMyDrive: boolean;
  /** The upload-slot kind this namespace's request-upload tool mints. */
  slotKind: UploadSlotKind;
}

type UploadPlan =
  | { ok: true; destination: Record<string, unknown>; summary: string }
  | { ok: false; error: string };

/**
 * Where a request-upload's bytes go. The selectors usually name a folder, but
 * a model given a link to a file passes that link: uploading "into" a file
 * is a path under a file, which Graph answers 404. So a file means its
 * folder — and, asked to replace it under its own name, the file itself,
 * written as a new version so its link, sharing and history stay.
 */
export function uploadPlanFor(
  target: DriveItemRef,
  filename: string,
  ifNameTaken: string
): UploadPlan {
  if (target.isFolder) {
    return {
      ok: true,
      destination: { driveId: target.driveId, parentItemId: target.itemId, ifNameTaken },
      summary: `Destination: ${target.name || 'the drive root'}.`,
    };
  }
  const sameName = target.name.toLowerCase() === filename.toLowerCase();
  if (sameName && ifNameTaken === 'replace') {
    return {
      ok: true,
      destination: { driveId: target.driveId, replaceItemId: target.itemId },
      summary: `Destination: replaces "${target.name}" in place, as a new version.`,
    };
  }
  if (sameName && ifNameTaken === 'fail') {
    return {
      ok: false,
      error: `"${target.name}" already exists there and ifNameTaken is "fail"; nothing was set up.`,
    };
  }
  if (!target.parentItemId) {
    return { ok: false, error: `Could not find the folder holding "${target.name}".` };
  }
  return {
    ok: true,
    destination: { driveId: target.driveId, parentItemId: target.parentItemId, ifNameTaken },
    summary: `Destination: the folder holding "${target.name}".`,
  };
}

/** The selector fields every document tool accepts. See resolve.ts for why. */
function selectorSchema(options: NamespaceOptions): Record<string, z.ZodTypeAny> {
  const base: Record<string, z.ZodTypeAny> = {
    itemUrl: z
      .string()
      .describe('A pasted SharePoint/OneDrive link to the file or folder. The easiest option.')
      .optional(),
    driveId: z
      .string()
      .describe('Drive id, echoed by listings and searches. Pair with itemId or path.')
      .optional(),
    itemId: z
      .string()
      .describe('Item id, echoed by listings and searches. Pair it with that driveId.')
      .optional(),
    path: z
      .string()
      .describe('Slash-separated path inside the drive, e.g. "Specs/2026/plan.docx".')
      .optional(),
  };
  if (!options.usesMyDrive) {
    base.site = z
      .string()
      .describe('Site URL or id. Use with library+path to name a document the human way.')
      .optional();
    base.library = z
      .string()
      .describe('Document library name; omit for the site default.')
      .optional();
  }
  return base;
}

function selectorOf(args: Record<string, unknown>): ItemSelector {
  return {
    itemUrl: str(args.itemUrl) || undefined,
    driveId: str(args.driveId) || undefined,
    itemId: str(args.itemId) || undefined,
    path: str(args.path) || undefined,
    site: str(args.site) || undefined,
    library: str(args.library) || undefined,
  };
}

/** parentReference.path → a human path ("/Specs/2026"), or '' when absent. */
export function folderPathOf(entry: Record<string, unknown>): string {
  const raw = str(rec(entry.parentReference).path);
  if (!raw) return '';
  return (
    decodeURIComponent(
      raw.replace(/^\/drives\/[^/]+\/root:?/, '').replace(/^\/drive\/root:?/, '')
    ) || '/'
  );
}

/**
 * One line per child in a listing. The id is labelled `itemId` — the exact
 * parameter name the other tools take — because a listing whose labels do
 * not match the parameters makes the follow-up call a guessing game.
 */
function itemLine(entry: Record<string, unknown>): string {
  const isFolder = entry.folder !== undefined;
  const size = byteSize(num(entry.size));
  const modified = str(entry.lastModifiedDateTime).slice(0, 10);
  const by = str(rec(rec(entry.lastModifiedBy).user).displayName);
  const location = folderPathOf(entry);
  const bits = [size, modified && `modified ${modified}`, by && `by ${by}`].filter(Boolean);
  return (
    `${isFolder ? '📁' : '📄'} ${str(entry.name)}${bits.length ? ` — ${bits.join(', ')}` : ''}` +
    (location ? `\n    in ${location}` : '') +
    `\n    itemId: ${str(entry.id)}`
  );
}

function permissionLine(entry: Record<string, unknown>): string {
  const roles = Array.isArray(entry.roles) ? entry.roles.join('/') : '';
  const invitation = rec(entry.invitation);
  const link = rec(entry.link);
  const granted = rec(entry.grantedToV2);
  const who =
    str(rec(granted.user).displayName) ||
    str(rec(granted.siteGroup).displayName) ||
    str(invitation.email) ||
    (link.scope ? `${str(link.scope)} link` : '') ||
    'unknown';
  return `${who} — ${roles || 'no role'}${link.webUrl ? `\n    ${str(link.webUrl)}` : ''}\n    permission id: ${str(entry.id)}`;
}

/**
 * Resolve the drive a namespace works in when the caller gave no explicit
 * one. OneDrive has an obvious answer; SharePoint does not, and guessing
 * would silently act on the wrong library.
 */
async function defaultDriveFor(
  options: NamespaceOptions,
  context: MCPToolContext,
  auth: AuthedFetch
): Promise<string | undefined> {
  if (!options.usesMyDrive) return undefined;
  const mine = await resolveMyDriveId(context, auth);
  return mine.ok ? mine.driveId : undefined;
}

export function registerDocumentTools(
  server: McpServer,
  context: MCPToolContext,
  auth: GraphAuth,
  options: NamespaceOptions
): void {
  const { prefix, title } = options;
  const selector = selectorSchema(options);

  server.registerTool(
    `${prefix}_list_folder`,
    {
      title: `${title} · Read — List what is in a folder`,
      description:
        `Files and folders inside a ${title} folder, newest first. Omit every selector to ` +
        `list the root. Each entry carries the itemId — and the header the driveId — that ` +
        `the other ${prefix}_* tools take.`,
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        ...selector,
        max: z.number().int().min(1).max(200).describe('How many (default 50).').optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const max = num(args.max) ?? 50;
      const listing = await graphGet(
        context,
        access.auth,
        `/drives/${resolved.item.driveId}/items/${resolved.item.itemId}/children` +
          `?$top=${max}&$orderby=lastModifiedDateTime desc` +
          '&$select=id,name,size,folder,file,webUrl,lastModifiedDateTime,lastModifiedBy'
      );
      if (!listing.ok) return errText(listing.error);

      const entries = values(listing.body);
      if (entries.length === 0)
        return textResult(`${resolved.item.name || 'That folder'} is empty.`);
      return textResult(
        withPresentationHint(
          `${resolved.item.name || 'Root'} — ${entries.length} item(s)\n` +
            `driveId: ${resolved.item.driveId} (pair it with an itemId below in other ${prefix}_* calls)\n\n` +
            entries.map(itemLine).join('\n'),
          'Render as a list; folders first.'
        )
      );
    }
  );

  server.registerTool(
    `${prefix}_get_document`,
    {
      title: `${title} · Read — Get a document's details`,
      description: `Size, who changed it last, and its link — without reading the contents.`,
      annotations: { readOnlyHint: true },
      inputSchema: z.object(selector),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const item = await graphGet(
        context,
        access.auth,
        `/drives/${resolved.item.driveId}/items/${resolved.item.itemId}` +
          '?$select=id,name,size,file,folder,webUrl,createdBy,lastModifiedBy,lastModifiedDateTime,createdDateTime'
      );
      if (!item.ok) return errText(item.error);

      const body = item.body;
      const lines = [
        `Name: ${str(body.name)}`,
        `Type: ${body.folder !== undefined ? 'folder' : str(rec(body.file).mimeType) || 'file'}`,
        `Size: ${byteSize(num(body.size)) || 'unknown'}`,
        `Created: ${str(body.createdDateTime).slice(0, 10)} by ${str(rec(rec(body.createdBy).user).displayName)}`,
        `Modified: ${str(body.lastModifiedDateTime).slice(0, 10)} by ${str(rec(rec(body.lastModifiedBy).user).displayName)}`,
        `Link: ${str(body.webUrl)}`,
        `driveId: ${resolved.item.driveId}`,
        `itemId: ${str(body.id)}`,
      ];
      return textResult(lines.join('\n'));
    }
  );

  server.registerTool(
    `${prefix}_read_document`,
    {
      title: `${title} · Read — Read a document's text`,
      description:
        `The text inside a document — Word, Excel, PowerPoint, PDF, or plain text — ready to ` +
        `quote or summarize. Spreadsheets come back as labelled rows and decks include speaker ` +
        `notes. Scanned PDFs have no text layer and are reported as such rather than returning ` +
        `nothing: there is no OCR here.`,
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        ...selector,
        maxChars: z
          .number()
          .int()
          .min(500)
          .max(200_000)
          .describe('Cap the returned text (default 60000).')
          .optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const downloaded = await graphDownload(
        access.auth,
        resolved.item.driveId,
        resolved.item.itemId,
        // Someone asked for this file and is waiting; it must not queue
        // behind a library re-index.
        { lane: 'interactive' }
      );
      if (!downloaded.ok) {
        return errText(
          downloaded.err.type === 'CONTENT_TOO_LARGE'
            ? `"${resolved.item.name}" is too large to read here.`
            : `Could not download "${resolved.item.name}".`
        );
      }

      const extracted = await extractText(downloaded.val.bytes, {
        fileName: resolved.item.name,
        contentType: downloaded.val.contentType ?? undefined,
        maxChars: num(args.maxChars) ?? 60_000,
      });
      if (!extracted.ok) {
        // A broken PDF backend is the one failure here that is NOT about the
        // file, and saying otherwise sends the reader off to fix a document
        // that was never the problem. Blaming the deployment out loud is also
        // the only way the person who can fix it ever hears about it.
        if (extracted.err.type === 'PDF_BACKEND_UNAVAILABLE') {
          logger.error(
            '{caller} asked to read "{fileName}", but the PDF extraction backend is unavailable on this deployment, so no PDF can be read: {reason}',
            {
              component: 'graph/documents',
              ...callerFields(context),
              fileName: resolved.item.name,
              reason: extracted.err.message,
            }
          );
          return textResult(
            `Cannot read "${resolved.item.name}" — PDF support is not working on this Renkei ` +
              `deployment, so no PDF can be read right now. This is a server-side fault, not a ` +
              `problem with the document; report it to whoever runs Renkei. Nothing about the ` +
              `file needs changing.\nLink: ${resolved.item.webUrl}`
          );
        }
        // Each of the rest is a fact about the file, not a failure of the
        // tool, so the model is told which one rather than "something went
        // wrong".
        const because: Record<string, string> = {
          UNSUPPORTED_FORMAT: 'its format cannot be read as text',
          ENCRYPTED: 'it is password protected',
          CORRUPT: 'the file appears to be damaged',
          EMPTY: 'it contains no text',
          INPUT_TOO_LARGE: 'it is too large',
          EXTRACTION_FAILED: 'the text could not be extracted',
        };
        return textResult(
          `Cannot read "${resolved.item.name}" — ${because[extracted.err.type] ?? 'unknown reason'}.\n` +
            `Link: ${resolved.item.webUrl}`
        );
      }

      if (extracted.val.notes.includes('scanned-pdf')) {
        return textResult(
          `"${resolved.item.name}" looks like a scan — its pages carry no text layer, and there ` +
            `is no OCR here.\nLink: ${resolved.item.webUrl}`
        );
      }

      const header = `${resolved.item.name}${extracted.val.sections ? ` (${extracted.val.sections} section(s))` : ''}`;
      const footer = extracted.val.truncated ? '\n\n[Text truncated.]' : '';
      return textResult(
        withPresentationHint(
          `${header}\n\n${extracted.val.text}${footer}`,
          'Render as the document text; summarize it if that is what was asked.'
        )
      );
    }
  );

  server.registerTool(
    `${prefix}_download_document`,
    {
      title: `${title} · Read — Get a download link for the raw file`,
      description:
        `A short-lived link to the file's exact bytes — for when the original file is needed, ` +
        `not its text (comparing versions, feeding another system, images, archives). The link ` +
        `is pre-authenticated: a plain HTTP GET with no headers fetches it, from curl, a ` +
        `browser, or any HTTP tool. It expires after about an hour; call again for a fresh ` +
        `one. To read a document's text instead, use ${prefix}_read_document.`,
      annotations: { readOnlyHint: true },
      inputSchema: z.object(selector),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const item = await graphGet(
        context,
        access.auth,
        `/drives/${resolved.item.driveId}/items/${resolved.item.itemId}` +
          '?$select=id,name,size,file,folder,webUrl,@microsoft.graph.downloadUrl'
      );
      if (!item.ok) return errText(item.error);

      const body = item.body;
      if (body.folder !== undefined) {
        return errText(
          `"${resolved.item.name}" is a folder — download its files individually ` +
            `(${prefix}_list_folder shows what is inside).`
        );
      }
      // Graph sometimes leaves the annotation off item metadata (seen on
      // items shared from another drive) even though the file downloads
      // fine — catch /content's 302 by hand before declaring defeat.
      let downloadUrl = str(body['@microsoft.graph.downloadUrl']);
      if (!downloadUrl) {
        const viaContent = await graphContentDownloadUrl(
          context,
          access.auth,
          resolved.item.driveId,
          resolved.item.itemId
        );
        if (!viaContent.ok) {
          return errText(
            `Graph offered no download link for "${resolved.item.name}" — ${viaContent.error}`
          );
        }
        downloadUrl = viaContent.url;
      }
      return textResult(
        [
          `${str(body.name)} — ${byteSize(num(body.size)) || 'unknown size'}` +
            `${str(rec(body.file).mimeType) ? ` (${str(rec(body.file).mimeType)})` : ''}`,
          '',
          'Download link (pre-authenticated, no headers needed, expires in about an hour):',
          downloadUrl,
          '',
          `driveId: ${resolved.item.driveId}`,
          `itemId: ${str(body.id)}`,
        ].join('\n')
      );
    }
  );

  server.registerTool(
    `${prefix}_open_document`,
    {
      title: `${title} · Read — Bring a file into the chat`,
      description:
        `Copies a ${title} file into the chat as a file of its own: the person sees it under ` +
        `the reply, can look at it, edit it there (Word, PowerPoint, Excel, CSV), and save ` +
        `their changes back over the original in ${title}. Use it when the person wants to ` +
        `work on the file, not only hear what it says (${prefix}_read_document does that). ` +
        `The copy remembers where it came from; the original is untouched until they save back.`,
      annotations: { readOnlyHint: true },
      inputSchema: z.object(selector),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);
      if (resolved.item.isFolder) {
        return errText(`"${resolved.item.name}" is a folder — name one file in it.`);
      }

      const downloaded = await graphDownload(
        access.auth,
        resolved.item.driveId,
        resolved.item.itemId,
        { lane: 'interactive' }
      );
      if (!downloaded.ok) {
        return errText(
          downloaded.err.type === 'CONTENT_TOO_LARGE'
            ? `"${resolved.item.name}" is too large to bring into the chat.`
            : `Could not download "${resolved.item.name}".`
        );
      }
      const source: ArtifactSource = {
        connector: options.usesMyDrive ? 'onedrive' : 'sharepoint',
        driveId: resolved.item.driveId,
        itemId: resolved.item.itemId,
        webUrl: resolved.item.webUrl,
        organizationAccountId: options.usesMyDrive
          ? null
          : (context.sharepointOrganizationAccountId ?? null),
        contentTag: str(downloaded.val.item.cTag) || str(downloaded.val.item.eTag) || null,
      };
      return {
        content: [
          {
            type: 'text' as const,
            text:
              `"${resolved.item.name}" (${byteSize(downloaded.val.bytes.byteLength)}) is now a ` +
              `file in this chat, shown under your reply with Edit and Open. Changes made ` +
              `there stay in the chat's copy until the person saves them back to ${title}.`,
          },
        ],
        _meta: {
          renkeiDocuments: [
            {
              mediaType: downloaded.val.contentType ?? 'application/octet-stream',
              dataBase64: Buffer.from(downloaded.val.bytes).toString('base64'),
              title: resolved.item.name,
              source,
            },
          ],
          // Kept as a file; the model reads it with the file tools, not from here.
          renkeiDocumentsShown: false,
        },
      };
    }
  );

  server.registerTool(
    `${prefix}_search_documents`,
    {
      title: `${title} · Read — Search for documents by name or content`,
      description:
        `Search ${title} for documents matching a query. Searches file names and, where ` +
        'the service has indexed them, contents. Each hit carries its location and itemId; ' +
        'the header carries the driveId to pair it with in the other tools.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        query: z.string().min(1).describe('What to search for.'),
        ...(options.usesMyDrive
          ? {}
          : {
              site: z.string().describe('Restrict to one site.').optional(),
              library: z.string().describe('Restrict to one library.').optional(),
            }),
        driveId: z.string().describe('Restrict to one drive.').optional(),
        max: z.number().int().min(1).max(100).describe('How many (default 25).').optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);

      let driveId = str(args.driveId);
      if (!driveId) {
        const fallback = await defaultDriveFor(options, context, access.auth);
        driveId = fallback ?? '';
      }
      if (!driveId && str(args.site)) {
        const resolved = await resolveDriveItem(
          context,
          access.auth,
          { site: str(args.site), library: str(args.library) || undefined },
          undefined
        );
        if (!resolved.ok) return errText(resolved.error);
        driveId = resolved.item.driveId;
      }
      if (!driveId) {
        return errText('Give a site (or a driveId) to search within.');
      }

      const max = num(args.max) ?? 25;
      const query = encodeURIComponent(String(args.query).replace(/'/g, "''"));
      const found = await graphGet(
        context,
        access.auth,
        `/drives/${driveId}/root/search(q='${query}')?$top=${max}` +
          '&$select=id,name,size,folder,file,webUrl,lastModifiedDateTime,parentReference'
      );
      if (!found.ok) return errText(found.error);

      const entries = values(found.body);
      if (entries.length === 0) return textResult(`Nothing in ${title} matched "${args.query}".`);
      return textResult(
        withPresentationHint(
          `${entries.length} match(es) for "${args.query}"\n` +
            `driveId: ${driveId} (pair it with an itemId below in other ${prefix}_* calls)\n\n` +
            entries.map(itemLine).join('\n'),
          'Render as a list of results.'
        )
      );
    }
  );

  server.registerTool(
    `${prefix}_create_folder`,
    {
      title: `${title} · Act — Create a folder`,
      description: `Create a folder inside another folder. Selectors name the PARENT.`,
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        ...selector,
        name: z.string().min(1).describe('Name for the new folder.'),
        ifNameTaken: z
          .enum(['rename', 'replace', 'fail'])
          .describe('What to do when a folder of that name exists (default rename).')
          .optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const parent = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!parent.ok) return errText(parent.error);

      const created = await graphPost(
        context,
        access.auth,
        `/drives/${parent.item.driveId}/items/${parent.item.itemId}/children`,
        {
          name: String(args.name),
          folder: {},
          '@microsoft.graph.conflictBehavior': str(args.ifNameTaken) || 'rename',
        }
      );
      if (!created.ok) return errText(created.error);
      return textResult(
        `Created folder "${str(created.body.name)}" in ${parent.item.name || 'the root'}.\n` +
          `driveId: ${parent.item.driveId}\nitemId: ${str(created.body.id)}`
      );
    }
  );

  server.registerTool(
    `${prefix}_rename_document`,
    {
      title: `${title} · Act — Rename a document or folder`,
      description: `Change the name of a file or folder. Works on both.`,
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        ...selector,
        newName: z.string().min(1).describe('The new name, including extension for files.'),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const renamed = await graphPatch(
        context,
        access.auth,
        `/drives/${resolved.item.driveId}/items/${resolved.item.itemId}`,
        { name: String(args.newName) }
      );
      if (!renamed.ok) return errText(renamed.error);
      return textResult(`Renamed "${resolved.item.name}" to "${str(renamed.body.name)}".`);
    }
  );

  server.registerTool(
    `${prefix}_move_document`,
    {
      title: `${title} · Act — Move a document or folder`,
      description:
        `Move a file or folder into another folder in the SAME drive. Graph cannot move ` +
        `across drives — to move a document to a different library or site, use ` +
        `${prefix}_copy_document and then ${prefix}_delete_document.`,
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        ...selector,
        destinationFolderId: z.string().describe('Item id of the destination folder.').optional(),
        destinationPath: z.string().describe('Path of the destination folder.').optional(),
        newName: z.string().describe('Optionally rename while moving.').optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const destination = await resolveDriveItem(
        context,
        access.auth,
        {
          driveId: resolved.item.driveId,
          itemId: str(args.destinationFolderId) || undefined,
          path: str(args.destinationPath) || undefined,
        },
        resolved.item.driveId
      );
      if (!destination.ok) return errText(destination.error);
      if (destination.item.driveId !== resolved.item.driveId) {
        return errText(
          `That destination is in a different drive. Graph cannot move across drives — ` +
            `use ${prefix}_copy_document then ${prefix}_delete_document instead.`
        );
      }

      const moved = await graphPatch(
        context,
        access.auth,
        `/drives/${resolved.item.driveId}/items/${resolved.item.itemId}`,
        {
          parentReference: { id: destination.item.itemId },
          ...(str(args.newName) ? { name: str(args.newName) } : {}),
        }
      );
      if (!moved.ok) return errText(moved.error);
      return textResult(
        `Moved "${resolved.item.name}" into "${destination.item.name || 'the root'}".`
      );
    }
  );

  server.registerTool(
    `${prefix}_copy_document`,
    {
      title: `${title} · Act — Copy a document or folder`,
      description:
        `Copy a file or folder, optionally into a different drive or site. Graph performs ` +
        `copies ASYNCHRONOUSLY: this returns once the copy is accepted, not once it has ` +
        `finished. Re-list the destination folder to confirm.`,
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        ...selector,
        destinationDriveId: z
          .string()
          .describe('Destination drive; defaults to the same one.')
          .optional(),
        destinationFolderId: z.string().describe('Item id of the destination folder.').optional(),
        newName: z.string().describe('Name for the copy.').optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const destinationDriveId = str(args.destinationDriveId) || resolved.item.driveId;
      const destination = await resolveDriveItem(
        context,
        access.auth,
        { driveId: destinationDriveId, itemId: str(args.destinationFolderId) || undefined },
        destinationDriveId
      );
      if (!destination.ok) return errText(destination.error);

      const copied = await graphPost(
        context,
        access.auth,
        `/drives/${resolved.item.driveId}/items/${resolved.item.itemId}/copy`,
        {
          parentReference: { driveId: destination.item.driveId, id: destination.item.itemId },
          ...(str(args.newName) ? { name: str(args.newName) } : {}),
        }
      );
      if (!copied.ok) return errText(copied.error);
      return textResult(
        `Copy of "${resolved.item.name}" queued into "${destination.item.name || 'the root'}". ` +
          `SharePoint completes copies in the background — re-list the destination to confirm.`
      );
    }
  );

  server.registerTool(
    `${prefix}_delete_document`,
    {
      title: `${title} · Act — Delete a document or folder`,
      description:
        `Delete a file or folder. It goes to the recycle bin rather than being destroyed, ` +
        `but Graph offers no way to restore it — recovery is manual, in the ${title} UI. ` +
        `Deleting a folder deletes everything inside it.`,
      annotations: { readOnlyHint: false },
      inputSchema: z.object(selector),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const deleted = await graphDelete(
        context,
        access.auth,
        `/drives/${resolved.item.driveId}/items/${resolved.item.itemId}`
      );
      if (!deleted.ok) return errText(deleted.error);
      return textResult(`Deleted "${resolved.item.name}" (moved to the recycle bin).`);
    }
  );

  server.registerTool(
    `${prefix}_request_document_upload`,
    {
      title: `${title} · Act — Request an upload endpoint for a new document`,
      description:
        `Upload a file into a folder — without base64. Selectors name the PARENT ` +
        `folder; selectors naming a FILE (a pasted link to it) mean its folder, and ` +
        `with ifNameTaken "replace" and that file's own name the bytes replace that ` +
        `file in place as a new version (same link, sharing and history). ` +
        `Returns a short-lived endpoint; send the raw bytes there ` +
        `(curl with the Authorization header, or the returned browser link). Handles ` +
        `large files via Graph upload sessions. If the file is locked or Microsoft is busy, ` +
        `send the same bytes again until the endpoint expires. Never generate file content ` +
        `as a tool argument.`,
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        ...selector,
        filename: z.string().min(1).describe('Name for the uploaded file, with extension.'),
        contentType: z
          .string()
          .describe('MIME type (default application/octet-stream).')
          .optional(),
        ifNameTaken: z
          .enum(['rename', 'replace', 'fail'])
          .describe('What to do when the name exists (default rename).')
          .optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      // Resolve the parent NOW so a bad folder fails at request time, not
      // after the user has already pushed the bytes.
      const target = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!target.ok) return errText(target.error);

      const filename = String(args.filename);
      const ifNameTaken = str(args.ifNameTaken) || 'rename';
      const plan = uploadPlanFor(target.item, filename, ifNameTaken);
      if (!plan.ok) return errText(plan.error);

      // A SharePoint upload through the organization's account remembers
      // it, and who the work was for, so the file goes out on the same
      // account when it arrives — and only if that account still may.
      const destination = throughAccount(
        plan.destination,
        options.slotKind === 'sharepoint-document'
          ? context.sharepointOrganizationAccountId
          : undefined,
        context.askedBy
      );
      const slot = await createUploadSlot(context, options.slotKind, destination, {
        filename,
        contentType: str(args.contentType) || undefined,
      });
      if (!slot.ok) return errText(slot.error);
      return textResult(`${plan.summary}\n${slot.instructions}`);
    }
  );

  // ——— sharing ———

  server.registerTool(
    `${prefix}_list_document_access`,
    {
      title: `${title} · Read — See who can reach a document`,
      description: `Everyone and every link that currently grants access to a file or folder.`,
      annotations: { readOnlyHint: true },
      inputSchema: z.object(selector),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const permissions = await graphGet(
        context,
        access.auth,
        `/drives/${resolved.item.driveId}/items/${resolved.item.itemId}/permissions`
      );
      if (!permissions.ok) return errText(permissions.error);

      const entries = values(permissions.body);
      if (entries.length === 0) {
        return textResult(`No explicit permissions on "${resolved.item.name}" — it inherits.`);
      }
      return textResult(
        withPresentationHint(
          `Access to "${resolved.item.name}"\n\n${entries.map(permissionLine).join('\n')}`,
          'Render as a list of who has access.'
        )
      );
    }
  );

  server.registerTool(
    `${prefix}_share_document`,
    {
      title: `${title} · Act — Create a sharing link`,
      description:
        `Create a link that grants access to a document. Scope "anonymous" makes a link ` +
        `anyone can use — many organizations disable it, and Graph will refuse if so.`,
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        ...selector,
        linkType: z.enum(['view', 'edit']).describe('What the link allows.'),
        scope: z
          .enum(['anonymous', 'organization', 'users'])
          .describe('Who may use the link (default organization).')
          .optional(),
        expiresOn: z.string().describe('ISO-8601 expiry, e.g. 2026-12-31T00:00:00Z.').optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const created = await graphPost(
        context,
        access.auth,
        `/drives/${resolved.item.driveId}/items/${resolved.item.itemId}/createLink`,
        {
          type: String(args.linkType),
          scope: str(args.scope) || 'organization',
          ...(str(args.expiresOn) ? { expirationDateTime: str(args.expiresOn) } : {}),
        }
      );
      if (!created.ok) return errText(created.error);
      const link = rec(created.body.link);
      return textResult(
        `Sharing link for "${resolved.item.name}" (${str(link.scope)}, ${str(link.type)}):\n${str(link.webUrl)}`
      );
    }
  );

  server.registerTool(
    `${prefix}_add_user_to_document`,
    {
      title: `${title} · Act — Give people access to a document`,
      description: `Grant named people read or write access to a file or folder.`,
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        ...selector,
        emails: z.array(z.string()).min(1).describe('Who to grant access to.'),
        role: z.enum(['read', 'write']).describe('What they may do.'),
        message: z.string().describe('Note to include in the invitation.').optional(),
        notify: z.boolean().describe('Email them about it (default true).').optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const emails = Array.isArray(args.emails) ? args.emails.map(String) : [];
      const invited = await graphPost(
        context,
        access.auth,
        `/drives/${resolved.item.driveId}/items/${resolved.item.itemId}/invite`,
        {
          recipients: emails.map((email) => ({ email })),
          roles: [String(args.role)],
          requireSignIn: true,
          sendInvitation: args.notify !== false,
          ...(str(args.message) ? { message: str(args.message) } : {}),
        }
      );
      if (!invited.ok) return errText(invited.error);
      return textResult(
        `Granted ${String(args.role)} access to "${resolved.item.name}" for ${emails.join(', ')}.`
      );
    }
  );

  server.registerTool(
    `${prefix}_remove_user_from_document`,
    {
      title: `${title} · Act — Revoke access to a document`,
      description:
        `Remove a person's access, or delete a sharing link. Give either an email or a ` +
        `permission id from ${prefix}_list_document_access.`,
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        ...selector,
        email: z.string().describe('Whose access to revoke.').optional(),
        permissionId: z.string().describe('Permission id to delete.').optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const fallback = await defaultDriveFor(options, context, access.auth);

      const resolved = await resolveDriveItem(context, access.auth, selectorOf(args), fallback);
      if (!resolved.ok) return errText(resolved.error);

      const base = `/drives/${resolved.item.driveId}/items/${resolved.item.itemId}`;
      let permissionId = str(args.permissionId);

      if (!permissionId) {
        const email = str(args.email).toLowerCase();
        if (!email) return errText('Give either an email or a permissionId.');
        const permissions = await graphGet(context, access.auth, `${base}/permissions`);
        if (!permissions.ok) return errText(permissions.error);
        for (const entry of values(permissions.body)) {
          const granted = rec(rec(entry.grantedToV2).user);
          const invitation = rec(entry.invitation);
          if (
            str(granted.email).toLowerCase() === email ||
            str(invitation.email).toLowerCase() === email
          ) {
            permissionId = str(entry.id);
            break;
          }
        }
        if (!permissionId) {
          return textResult(`${args.email} has no direct permission on "${resolved.item.name}".`);
        }
      }

      const removed = await graphDelete(
        context,
        access.auth,
        `${base}/permissions/${encodeURIComponent(permissionId)}`
      );
      if (!removed.ok) return errText(removed.error);
      return textResult(`Revoked access to "${resolved.item.name}".`);
    }
  );
}
