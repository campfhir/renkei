/**
 * Where a file to go on an email lives, and how it goes.
 *
 * A send tool is given references, not bytes: `chat:<file id>` for a file
 * of the chat, `onedrive:<path or link>` for one in the person's OneDrive,
 * `sharepoint:<link>` for one in SharePoint. The part before the colon
 * says where to look, so a new place a file can live is a new scheme here
 * and nothing else about the tools changes.
 *
 * A file goes as a sharing link unless the person asked for a copy: the
 * recipient opens the one file in OneDrive or SharePoint rather than a
 * copy that is out of date the day after. A chat's file is put in the
 * person's OneDrive first (or the SharePoint folder they named). A copy
 * is attached only when they said so, or when they have no OneDrive to
 * share from; a OneDrive that is connected and switched off in the chat is
 * offered first.
 *
 * Pure: the tools read and decide with it (file-attachments.ts makes the
 * calls). Tested in file-refs.test.ts.
 */

import { isRecord, isString } from '@renkei/guards';

/** How many files one email may carry. */
export const MAX_ATTACHED_FILES = 10;

/** What the mail servers take in one message: more is refused before anything is read. */
export const MAX_ATTACHED_BYTES = 25 * 1024 * 1024;

/** The folder of the person's OneDrive a chat's file is put in before it is shared. */
export const ONEDRIVE_UPLOAD_FOLDER = 'Email attachments';

export type FileRef =
  | { kind: 'chat'; ref: string; fileId: string }
  | { kind: 'onedrive'; ref: string; path: string }
  | { kind: 'onedrive'; ref: string; link: string }
  | { kind: 'sharepoint'; ref: string; link: string };

export type FileRefParse = { ok: true; file: FileRef } | { ok: false; error: string };

const SCHEMES =
  '"chat:<file id>" for a file of this chat, "onedrive:<path or link>" for one in the ' +
  'person\u2019s OneDrive, "sharepoint:<link>" for one in SharePoint';

const isLink = (value: string) => /^https:\/\//i.test(value);

/** One reference, read. */
export function parseFileRef(value: string): FileRefParse {
  const ref = value.trim();
  const colon = ref.indexOf(':');
  const scheme = colon === -1 ? '' : ref.slice(0, colon).toLowerCase();
  const rest = colon === -1 ? '' : ref.slice(colon + 1).trim();
  if (!scheme || !rest) {
    return { ok: false, error: `"${value}" does not say where the file lives. Give ${SCHEMES}.` };
  }
  switch (scheme) {
    case 'chat':
      return /^[0-9a-f-]{36}$/i.test(rest)
        ? { ok: true, file: { kind: 'chat', ref, fileId: rest } }
        : { ok: false, error: `"${value}" is not a chat file: give its id, as "chat:<file id>".` };
    case 'onedrive':
      return {
        ok: true,
        file: isLink(rest)
          ? { kind: 'onedrive', ref, link: rest }
          : { kind: 'onedrive', ref, path: rest.replace(/^\/+/, '') },
      };
    case 'sharepoint':
      return isLink(rest)
        ? { ok: true, file: { kind: 'sharepoint', ref, link: rest } }
        : {
            ok: false,
            error: `"${value}" is not a SharePoint file: give its link, as "sharepoint:https://\u2026".`,
          };
    default:
      return {
        ok: false,
        error: `"${scheme}:" is not a place a file can come from. Give ${SCHEMES}.`,
      };
  }
}

export type FileRefsParse = { ok: true; files: FileRef[] } | { ok: false; error: string };

/** Every reference of a call, each once; the first that cannot be read fails them all. */
export function parseFileRefs(value: unknown): FileRefsParse {
  const given = Array.isArray(value) ? [...new Set(value.map(String).filter(Boolean))] : [];
  if (given.length > MAX_ATTACHED_FILES) {
    return { ok: false, error: `At most ${MAX_ATTACHED_FILES} files can go on one email.` };
  }
  const files: FileRef[] = [];
  for (const entry of given) {
    const parsed = parseFileRef(entry);
    if (!parsed.ok) return parsed;
    files.push(parsed.file);
  }
  return { ok: true, files };
}

/** Where a chat's file is put before it is shared: the person's OneDrive, or a SharePoint folder. */
export type UploadTarget =
  { kind: 'onedrive'; folder: string } | { kind: 'sharepoint'; link: string };

export type UploadTargetParse = { ok: true; target: UploadTarget } | { ok: false; error: string };

export function parseUploadTarget(value: string): UploadTargetParse {
  if (!value.trim())
    return { ok: true, target: { kind: 'onedrive', folder: ONEDRIVE_UPLOAD_FOLDER } };
  const parsed = parseFileRef(value);
  if (parsed.ok && parsed.file.kind === 'onedrive' && 'path' in parsed.file) {
    return { ok: true, target: { kind: 'onedrive', folder: parsed.file.path } };
  }
  if (parsed.ok && parsed.file.kind === 'sharepoint') {
    return { ok: true, target: { kind: 'sharepoint', link: parsed.file.link } };
  }
  return {
    ok: false,
    error:
      `"${value}" is not a folder to upload to. Give "onedrive:<folder path>", or ` +
      '"sharepoint:<link to the folder>" when the person asked for SharePoint.',
  };
}

/**
 * Where the person's OneDrive stands for this call: `on`, theirs to share
 * from; `off`, connected and switched off in the chat; `none`, they have
 * no OneDrive this can write to.
 */
export type OneDriveState = 'on' | 'off' | 'none';

export type Delivery =
  { ok: true; as: 'link' | 'copy'; note: string } | { ok: false; error: string };

/** What the model is told when the person's OneDrive is one press away. */
export const OFFER_ONEDRIVE_TEXT =
  'Nothing was drafted or sent. The person has OneDrive connected and it is switched off in ' +
  'this chat, and a file goes on an email as a OneDrive link unless they say otherwise. Offer ' +
  'it with chat_offer_connectors (connectors: ["onedrive"]), and call this again once their ' +
  'next message says it is on. If they would rather attach the file itself, call this again ' +
  'with attachAs: "copy".';

/**
 * Whether the files go as links or as copies. `needsOneDrive` is whether
 * any of them is in, or has to be put in, the person's OneDrive: a file
 * already in SharePoint, or a chat's file bound for a SharePoint folder,
 * is shared from there whatever OneDrive's state.
 */
export function planDelivery(input: {
  asked: 'link' | 'copy' | null;
  needsOneDrive: boolean;
  oneDrive: OneDriveState;
}): Delivery {
  if (input.asked === 'copy') return { ok: true, as: 'copy', note: '' };
  if (!input.needsOneDrive || input.oneDrive === 'on') return { ok: true, as: 'link', note: '' };
  if (input.oneDrive === 'off') return { ok: false, error: OFFER_ONEDRIVE_TEXT };
  if (input.asked === 'link') {
    return {
      ok: false,
      error:
        'Nothing was drafted or sent. The person has no OneDrive this can share from (it is not ' +
        'connected, or not with permission to add and share files). Attach the file itself with ' +
        'attachAs: "copy", or name a SharePoint folder in uploadTo if they asked for SharePoint.',
    };
  }
  return {
    ok: true,
    as: 'copy',
    note: 'The person has no OneDrive to share from, so the files are attached as copies.',
  };
}

/**
 * Who a sharing link is for and what they may do with the file. Everyone
 * in the organization may view unless the call says otherwise: sharing
 * can be widened or narrowed after the email has gone, and a link nobody
 * outside can open is the safe one to start from.
 */
export type ShareAccess =
  | { who: 'organization' | 'anyone'; can: 'view' | 'edit' }
  | { who: 'people'; people: string[]; can: 'view' | 'edit' };

export const DEFAULT_SHARE_ACCESS: ShareAccess = { who: 'organization', can: 'view' };

export type ShareAccessParse = { ok: true; access: ShareAccess } | { ok: false; error: string };

/**
 * What a call asked for. `recipients` are the people the email is
 * addressed to, as far as the call names them: "people" with nobody named
 * means them.
 */
export function parseShareAccess(value: unknown, recipients: readonly string[]): ShareAccessParse {
  if (!isRecord(value)) return { ok: true, access: DEFAULT_SHARE_ACCESS };
  const can = value.can === 'edit' ? 'edit' : 'view';
  const named = Array.isArray(value.people)
    ? [...new Set(value.people.filter(isString).map((each) => each.trim()))].filter(Boolean)
    : [];
  const who = isString(value.with) ? value.with : named.length > 0 ? 'people' : 'organization';
  if (who === 'organization' || who === 'anyone') return { ok: true, access: { who, can } };
  if (who !== 'people') {
    return {
      ok: false,
      error: `shareAccess.with is "organization", "people" or "anyone", not "${who}".`,
    };
  }
  const people = named.length > 0 ? named : [...new Set(recipients)];
  if (people.length === 0) {
    return {
      ok: false,
      error:
        'shareAccess names no people, and this call names no recipients to share with. Give ' +
        'their addresses in shareAccess.people. Nothing was drafted or sent.',
    };
  }
  return { ok: true, access: { who, people, can } };
}

/** Who can open the links, as the tool's answer says it. */
export function describeShareAccess(access: ShareAccess): string {
  const who =
    access.who === 'people'
      ? access.people.join(', ')
      : access.who === 'anyone'
        ? 'anyone with the link'
        : 'everyone in the organization';
  return `${who} can ${access.can}`;
}

/** The lines a message's text ends with for the files shared as links, in Markdown. */
export function sharedFilesMarkdown(links: readonly { name: string; url: string }[]): string {
  if (links.length === 0) return '';
  const safe = (name: string) => name.replace(/([\\[\]])/g, '\\$1');
  return `**Shared files**\n\n${links.map((link) => `- [${safe(link.name)}](<${link.url}>)`).join('\n')}`;
}

/** A message's text with the shared files' links under it. */
export function withSharedFiles(
  text: string,
  links: readonly { name: string; url: string }[]
): string {
  const block = sharedFilesMarkdown(links);
  if (!block) return text;
  return text.trim() ? `${text.trimEnd()}\n\n${block}` : block;
}
