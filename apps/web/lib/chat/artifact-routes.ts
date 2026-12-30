/**
 * The artifact routes share one body each (the grant-routes.ts idiom):
 * the library, one artifact (details, rename, replace, delete or leave),
 * its shares, hand-over and copy, and a space's attachments. Every
 * route resolves the caller's access through artifact-access.ts and
 * answers 404 — never 403 — for what they may not see, matching the
 * structural-ownership rule everywhere else; 403 is kept for what they
 * can see but may not change.
 */

import { loadKeyring } from '@renkei/crypto';
import { officeScheme, openLinkPath } from './office-app';
import { OPEN_LINK_TTL_MS, openLinkKey, sealOpenLink } from './open-link';
import type { NextRequest } from 'next/server';
import { NextResponse, after } from 'next/server';
import { getOrgSettings } from '@renkei/settings';
import { tenantBlobStoreConfigured } from '@renkei/blob-store';
import { isUuid } from '@/lib/uuid';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import type { Session } from '@/lib/session';
import { isGrantRole } from './access';
import { isReferenceMode, listSpaceArtifacts, type ReferenceMode } from './attachments';
import { resolveArtifactAccess, type ArtifactAccess } from './artifact-access';
import { claimArtifactOcr, ocrRefusalFor, runArtifactOcr, type OcrRefusal } from './artifact-ocr';
import {
  ALWAYS_BUDGET_TOKENS,
  alwaysTokensOf,
  artifactImpact,
  attachToSpace,
  copyArtifact,
  deleteArtifact,
  detachFromSpace,
  leaveArtifact,
  libraryItemFor,
  listArtifactGrants,
  listLibrary,
  renameArtifact,
  replaceArtifactBytes,
  revokeArtifactShare,
  setSpaceArtifactMode,
  shareArtifact,
  transferArtifact,
  type ArtifactActError,
} from './artifact-library';
import {
  MAX_COMMENT_CHARS,
  addArtifactComment,
  deleteArtifactComment,
  listArtifactComments,
  resolveArtifactComment,
  type CommentError,
} from './artifact-comments';
import { deferDigest } from './artifact-digest';
import { parseOps } from '@renkei/document-edit';
import { EDIT_ERROR_STATUS, editArtifact, readArtifactOutline } from './artifact-edit';
import {
  listOriginalVersions,
  refreshFromOriginal,
  restoreOriginalVersion,
  saveArtifactBack,
  sourceViewOf,
  takeOptions,
  takeOriginal,
  type TakeOriginalOutcome,
} from './artifact-save-back';
import { listArtifactVersions, restoreArtifactVersion, undoArtifactTo } from './artifact-versions';
import { parseLibraryQuery } from './artifact-library-params';
import { queryLibrary } from './artifact-library-query';
import { createOutboundRedactor } from './outbound-redaction';
import { parseExpiry } from './grant-input';
import { resolveSpaceAccess } from './access';
import { isString } from '@renkei/guards';
import { chatRequestContext, jsonError, readBytesError, readJsonBody } from './route-support';
import { notifyArtifactEvent } from './artifact-notifications';
import { startCopyTransfer } from '@/lib/transfers/transfers';
import { refusalResponse } from '@/lib/uploads/uploads';
import { fits, overAllowance } from '@/lib/uploads/storage-allowance';
import { storageUse } from '@/lib/uploads/storage-use';

/** What a failed act was, so a store or key failure reaches the log with the person who tried it. */
interface ActFailure {
  action: string;
  session: Pick<Session, 'subject' | 'actor'>;
  artifactId: string;
  spaceId?: string;
}

function actError(error: ArtifactActError, failure?: ActFailure): Response {
  if (failure && (error === 'CONTENT_KEY' || error === 'STORE' || error === 'UNCONFIGURED')) {
    logger.warn('{actor} tried to {action} a file, but it failed ({error}); nothing was changed', {
      component: 'chat/artifacts',
      ...who(failure.session),
      action: failure.action,
      artifactId: failure.artifactId,
      ...(failure.spaceId ? { spaceId: failure.spaceId } : {}),
      error,
    });
  }
  const { status, code, message } = ACT_ERRORS[error];
  return jsonError(status, code, message);
}

/** What each refused act answers, here and in a bulk job's line for the file. */
const ACT_ERRORS: Record<ArtifactActError, { status: number; code: string; message: string }> = {
  NOT_FOUND: { status: 404, code: 'not-found', message: 'No such file' },
  FORBIDDEN: { status: 403, code: 'forbidden', message: 'You may use this file, not change it.' },
  CONTENT_KEY: {
    status: 409,
    code: 'content-key',
    message: 'The file’s text could not be re-keyed. Its owner has to be signed in for this.',
  },
  UNCONFIGURED: { status: 503, code: 'uploads-off', message: 'File storage is not set up.' },
  STORE: { status: 502, code: 'store', message: 'The file store refused.' },
  SELF: { status: 400, code: 'self', message: 'That is you' },
  BUDGET: {
    status: 409,
    code: 'budget',
    message: `Keeping this file in context would exceed the space’s ${Math.round(ALWAYS_BUDGET_TOKENS / 1000)}k-token budget. Make room, or use it on demand.`,
  },
  INVALID: { status: 400, code: 'invalid', message: 'This file has no text to keep in context.' },
};

/** The sentence a refused act shows the person. */
export const actErrorMessage = (error: ArtifactActError): string => ACT_ERRORS[error].message;

/** What a refused OCR request says, and its status. */
export const OCR_REFUSALS: Record<OcrRefusal, { status: number; message: string }> = {
  unsupported: { status: 422, message: 'OCR reads PDFs and images only.' },
  unconfigured: { status: 503, message: 'OCR is not set up for this organization.' },
  running: { status: 409, message: 'OCR is already running on this file.' },
};

const modeOf = (value: unknown): ReferenceMode => (isReferenceMode(value) ? value : 'on_demand');

/**
 * GET: a page of the library, chosen by the same parameters the page's
 * URL carries (artifact-library-params.ts) — or, with `all=1`, the whole
 * of it, for a picker that lists everything at once.
 */
export async function listLibraryRoute(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const params = request.nextUrl.searchParams;
  const uploads = await tenantBlobStoreConfigured();
  if (params.get('all') === '1') {
    return NextResponse.json({ artifacts: await listLibrary(session.subject), uploads });
  }
  const page = await queryLibrary(session.subject, parseLibraryQuery(params));
  return NextResponse.json({ ...page, uploads });
}

export async function artifactDetailRoute(
  request: NextRequest,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  const item = await libraryItemFor(session.subject, access);
  if (!item) return jsonError(404, 'not-found', 'No such file');
  const owner = access.role === 'owner';
  return NextResponse.json({
    artifact: item,
    access: { role: access.role, via: access.via, spaceId: access.spaceId },
    impact: owner ? await artifactImpact(access.row) : null,
    grants: owner ? await listArtifactGrants(session.subject, artifactId) : [],
  });
}

export async function renameArtifactRoute(
  request: NextRequest,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  const filename = typeof body.filename === 'string' ? body.filename.trim() : '';
  if (!filename) return jsonError(400, 'invalid', 'Give the file a name');
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role !== 'owner') return actError('FORBIDDEN');
  await renameArtifact({ ownerSubject: session.subject, artifactId, filename });
  return NextResponse.json({ ok: true });
}

/** PUT with raw bytes: the owner replaces the file, keeping every attachment and share. */
export async function replaceArtifactRoute(
  request: NextRequest,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role !== 'owner') return actError('FORBIDDEN');
  const settingsResult = await getOrgSettings();
  const settings = settingsResult.ok ? settingsResult.val : null;
  const maxBytes = settings?.maxAttachmentBytes ?? 20_971_520;
  const url = new URL(request.url);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) return jsonError(400, 'empty', 'The file is empty.');
  if (bytes.byteLength > maxBytes) {
    return jsonError(
      413,
      'too-large',
      `Files are limited to ${Math.round(maxBytes / 1_048_576)} MB.`
    );
  }
  const replaced = await replaceArtifactBytes({
    access,
    bytes,
    contentType:
      url.searchParams.get('contentType') ??
      request.headers.get('content-type') ??
      'application/octet-stream',
    filename: url.searchParams.get('filename'),
    maxBytes,
    redactor: settings ? createOutboundRedactor(settings) : null,
  });
  if (!replaced.ok) {
    return actError(replaced.err.type, { action: 'replace', session, artifactId });
  }
  deferDigest(session.subject, [replaced.val], after);
  return NextResponse.json({ ok: true, extractStatus: replaced.val.extractStatus });
}

/** GET: the file as parts and fields, for the editor, to anyone who may read it. */
export async function outlineRoute(request: NextRequest, artifactId: string): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  const asked = request.nextUrl.searchParams.get('version');
  if (asked !== null && !/^[1-9]\d{0,8}$/.test(asked)) {
    return jsonError(404, 'not-found', 'No such version');
  }
  // A file that lives in SharePoint or OneDrive is opened as it is there now.
  let opened = access;
  if (asked === null && (await refreshFromOriginal(session.subject, access, await takeOptions()))) {
    opened = (await resolveArtifactAccess(session.subject, artifactId)) ?? access;
  }
  const read = await readArtifactOutline(opened, asked === null ? null : Number(asked));
  if (!read.ok) {
    return jsonError(
      EDIT_ERROR_STATUS[read.err.type],
      read.err.type.toLowerCase(),
      read.err.message ?? 'The file could not be read.'
    );
  }
  return NextResponse.json({
    ...read.val,
    filename: access.row.filename,
    canEdit: access.role === 'owner',
    source: await sourceViewOf(access.row.id),
  });
}

/** POST `{ baseVersion, ops }`: the owner changes the file; the answer is the file as it is now. */
export async function editRoute(request: NextRequest, artifactId: string): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role !== 'owner') return actError('FORBIDDEN');
  const body = await readJsonBody(request);
  const parsed = parseOps(body.ops);
  if (!parsed.ok) return jsonError(400, 'invalid', parsed.why);
  if (!Number.isInteger(body.baseVersion)) {
    return jsonError(400, 'invalid', 'Say which version the changes are to.');
  }
  const settingsResult = await getOrgSettings();
  const settings = settingsResult.ok ? settingsResult.val : null;
  const edited = await editArtifact({
    access,
    ops: parsed.ops,
    baseVersion: Number(body.baseVersion),
    maxBytes: settings?.maxAttachmentBytes ?? 20_971_520,
    redactor: settings ? createOutboundRedactor(settings) : null,
  });
  if (!edited.ok) {
    const code = edited.err.type;
    if (code === 'CONTENT_KEY' || code === 'STORE' || code === 'UNREADABLE') {
      logger.warn('{actor} tried to edit a file, but it failed ({error}); nothing was changed', {
        component: 'chat/artifacts',
        ...who(session),
        artifactId,
        error: code,
      });
    }
    return jsonError(
      EDIT_ERROR_STATUS[code],
      code.toLowerCase(),
      edited.err.message ?? 'The file could not be changed.'
    );
  }
  deferDigest(session.subject, [edited.val.row], after);
  logger.info('{actor} edited "{filename}": {summary}', {
    component: 'chat/artifacts',
    ...who(session),
    artifactId,
    filename: edited.val.row.filename,
    summary: edited.val.summary,
    version: edited.val.version,
  });
  return NextResponse.json({
    version: edited.val.version,
    outline: edited.val.outline,
    summary: edited.val.summary,
    moved: edited.val.moved,
  });
}

/**
 * POST: a link a desktop app opens the file from (open-link.ts), for
 * anyone who may read it and a kind of file such an app opens.
 */
export async function openLinkRoute(request: NextRequest, artifactId: string): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  const keyring = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!officeScheme(access.row.filename) || !keyring.ok) {
    return jsonError(409, 'no-app', 'This file is opened by downloading it.');
  }
  const token = sealOpenLink(openLinkKey(keyring.val), {
    subject: session.subject,
    artifactId: access.row.id,
    expiresAt: Date.now() + OPEN_LINK_TTL_MS,
  });
  return NextResponse.json({ path: openLinkPath(token, access.row.filename) });
}

/** POST: writes the file as it is now over the original it was copied from; the owner's. */
export async function saveBackRoute(request: NextRequest, artifactId: string): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role !== 'owner') {
    return jsonError(403, 'forbidden', 'Only the file’s owner can save it back.');
  }
  const body = await readJsonBody(request);
  const saved = await saveArtifactBack(session.subject, access, {
    overwrite: body.overwrite === true,
    now: new Date(),
  });
  if (saved.ok) {
    logger.info('{actor} saved "{filename}" back over its original in {connector}', {
      component: 'chat/artifact-save-back',
      ...who(session),
      filename: access.row.filename,
      artifactId: access.row.id,
      connector: (await sourceViewOf(access.row.id))?.connector ?? 'its drive',
      version: saved.savedVersion,
    });
    return NextResponse.json({ savedVersion: saved.savedVersion });
  }
  if (saved.reason === 'no-source') {
    return jsonError(409, 'no-source', 'This file was not copied from SharePoint or OneDrive.');
  }
  if (saved.reason === 'changed') {
    return jsonError(409, 'changed', 'The original was changed while this copy was being edited.');
  }
  if (saved.reason === 'unreadable') return readBytesError(saved.error);
  logger.warn(
    '{actor} tried to save "{filename}" back over its original, but it was refused ({detail}); the original is unchanged',
    {
      component: 'chat/artifact-save-back',
      ...who(session),
      filename: access.row.filename,
      artifactId: access.row.id,
      detail: saved.detail,
    }
  );
  return jsonError(502, 'refused', saved.detail);
}

/**
 * POST: takes the original as it is now as the file's next version
 * (artifact-save-back.ts), for an owner whose save was refused because
 * the original had changed.
 */
export async function takeOriginalRoute(
  request: NextRequest,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role !== 'owner') return actError('FORBIDDEN');
  const taken = await takeOriginal(session.subject, access, await takeOptions());
  return takenResponse(session, access, taken);
}

/** GET: the original's versions, newest first, to the file's owner. */
export async function originalVersionsRoute(
  request: NextRequest,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role !== 'owner') return actError('FORBIDDEN');
  const versions = await listOriginalVersions(session.subject, access.row.id);
  if (!versions) return jsonError(502, 'refused', 'The versions could not be listed.');
  return NextResponse.json({ versions });
}

/** POST: brings an earlier version of the original back, there and here; the owner's. */
export async function restoreOriginalVersionRoute(
  request: NextRequest,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role !== 'owner') return actError('FORBIDDEN');
  const body = await readJsonBody(request);
  if (!isString(body.id) || !body.id) return jsonError(400, 'invalid', 'Name a version.');
  const taken = await restoreOriginalVersion(session.subject, access, body.id, await takeOptions());
  return takenResponse(session, access, taken);
}

function takenResponse(
  session: Session,
  access: ArtifactAccess,
  taken: TakeOriginalOutcome
): Response {
  if (taken.ok) {
    deferDigest(session.subject, [taken.row], after);
    logger.info('{actor} took "{filename}" as it is in its original, as version {version} here', {
      component: 'chat/artifact-save-back',
      ...who(session),
      filename: access.row.filename,
      artifactId: access.row.id,
      version: taken.version,
    });
    return NextResponse.json({ version: taken.version });
  }
  if (taken.reason === 'no-source') {
    return jsonError(409, 'no-source', 'This file was not copied from SharePoint or OneDrive.');
  }
  logger.warn(
    '{actor} tried to take "{filename}" as it is in its original, but it was refused ({detail}); the file here is unchanged',
    {
      component: 'chat/artifact-save-back',
      ...who(session),
      filename: access.row.filename,
      artifactId: access.row.id,
      detail: taken.detail,
    }
  );
  return jsonError(502, 'refused', taken.detail);
}

/** GET: the file's versions, newest first, to anyone who may read it. */
export async function listVersionsRoute(
  request: NextRequest,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  return NextResponse.json({
    versions: await listArtifactVersions(session.subject, access.row),
    canRestore: access.role === 'owner',
  });
}

/** GET: the file's comments, oldest first, for anyone who may open it. */
export async function listCommentsRoute(
  request: NextRequest,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  return NextResponse.json({ comments: await listArtifactComments(session.subject, access) });
}

/** POST `{ partId, anchor, body }`: anyone who may open the file comments on it. */
export async function addCommentRoute(request: NextRequest, artifactId: string): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  const body = await readJsonBody(request);
  if (!isString(body.body) || !isString(body.anchor)) {
    return jsonError(400, 'invalid', 'Say what the comment is and what it is on.');
  }
  if (body.partId !== null && body.partId !== undefined && !isString(body.partId)) {
    return jsonError(400, 'invalid', 'The part is named by its id.');
  }
  const added = await addArtifactComment({
    access,
    authorSubject: session.subject,
    partId: isString(body.partId) ? body.partId : null,
    anchor: body.anchor,
    body: body.body,
  });
  if (!added.ok) return commentError(added.err.type);
  logger.info('{actor} commented on {anchor} of "{filename}"', {
    component: 'chat/artifacts',
    ...who(session),
    artifactId,
    filename: access.row.filename,
    anchor: body.anchor.trim().slice(0, 200),
  });
  return NextResponse.json({
    id: added.val.id,
    comments: await listArtifactComments(session.subject, access),
  });
}

/** PATCH `{ resolved }`: a comment is settled, or opened again. */
export async function resolveCommentRoute(
  request: NextRequest,
  artifactId: string,
  commentId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  const body = await readJsonBody(request);
  if (typeof body.resolved !== 'boolean' || !UUID.test(commentId)) {
    return jsonError(400, 'invalid', 'Say whether the comment is settled.');
  }
  const done = await resolveArtifactComment({
    access,
    id: commentId,
    resolved: body.resolved,
    now: new Date(),
  });
  if (!done.ok) return commentError(done.err.type);
  return NextResponse.json({ comments: await listArtifactComments(session.subject, access) });
}

/** DELETE: the author takes a comment back; the file's owner may take back anyone's. */
export async function deleteCommentRoute(
  request: NextRequest,
  artifactId: string,
  commentId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (!UUID.test(commentId)) return jsonError(404, 'not-found', 'No such comment');
  const done = await deleteArtifactComment({ access, subject: session.subject, id: commentId });
  if (!done.ok) return commentError(done.err.type);
  return NextResponse.json({ comments: await listArtifactComments(session.subject, access) });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function commentError(error: CommentError): Response {
  switch (error) {
    case 'INVALID':
      return jsonError(
        400,
        'invalid',
        `A comment says something, in at most ${MAX_COMMENT_CHARS} characters.`
      );
    case 'CONTENT_KEY':
      return jsonError(
        409,
        'content-key',
        'The file is sealed under a key this session cannot open.'
      );
    case 'NOT_FOUND':
      return jsonError(404, 'not-found', 'No such comment');
  }
}

/** POST: the owner brings an earlier version back; that is a new version. */
export async function restoreVersionRoute(
  request: NextRequest,
  artifactId: string,
  version: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role !== 'owner') return actError('FORBIDDEN');
  const number = /^[1-9]\d{0,8}$/.test(version) ? Number(version) : 0;
  if (!number) return jsonError(404, 'not-found', 'No such version');
  const settingsResult = await getOrgSettings();
  const settings = settingsResult.ok ? settingsResult.val : null;
  const restored = await restoreArtifactVersion({
    access,
    version: number,
    maxBytes: settings?.maxAttachmentBytes ?? 20_971_520,
    redactor: settings ? createOutboundRedactor(settings) : null,
  });
  if (!restored.ok) {
    if (restored.err.type === 'NOT_FOUND') return jsonError(404, 'not-found', 'No such version');
    return actError(restored.err.type, { action: 'restore a version of', session, artifactId });
  }
  deferDigest(session.subject, [restored.val], after);
  logger.info('{actor} restored version {version} of "{filename}"', {
    component: 'chat/artifacts',
    ...who(session),
    artifactId,
    version: number,
    filename: restored.val.filename,
  });
  return NextResponse.json({
    ok: true,
    versions: await listArtifactVersions(session.subject, restored.val),
  });
}

/** POST: the owner undoes back to an earlier version; the answer is the file as it then is. */
export async function undoRoute(request: NextRequest, artifactId: string): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role !== 'owner') return actError('FORBIDDEN');
  const body = await readJsonBody(request);
  const version = Number.isInteger(body.version) ? Number(body.version) : 0;
  if (version < 1) return jsonError(400, 'invalid', 'Say which version to go back to.');
  const settingsResult = await getOrgSettings();
  const settings = settingsResult.ok ? settingsResult.val : null;
  const undone = await undoArtifactTo({
    access,
    version,
    maxBytes: settings?.maxAttachmentBytes ?? 20_971_520,
    redactor: settings ? createOutboundRedactor(settings) : null,
  });
  if (!undone.ok) {
    if (undone.err.type === 'NOT_FOUND') return jsonError(404, 'not-found', 'No such version');
    return actError(undone.err.type, { action: 'undo a change to', session, artifactId });
  }
  deferDigest(session.subject, [undone.val], after);
  const read = await readArtifactOutline({ ...access, row: undone.val });
  if (!read.ok) {
    return jsonError(
      EDIT_ERROR_STATUS[read.err.type],
      read.err.type.toLowerCase(),
      read.err.message ?? 'The file could not be read.'
    );
  }
  logger.info('{actor} undid a change to "{filename}", back to version {version}', {
    component: 'chat/artifacts',
    ...who(session),
    artifactId,
    version,
    filename: undone.val.filename,
  });
  return NextResponse.json({ version: read.val.version, outline: read.val.outline });
}

/** DELETE: the owner removes it for everyone; a person it was shared with takes it off their list. */
export async function deleteArtifactRoute(
  request: NextRequest,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role === 'owner') {
    await deleteArtifact(access.row);
    return NextResponse.json({ ok: true, outcome: 'deleted' });
  }
  if (access.role === 'use') {
    await leaveArtifact({ subject: session.subject, artifactId });
    return NextResponse.json({ ok: true, outcome: 'left' });
  }
  return actError('FORBIDDEN');
}

/**
 * Starts OCR on a file the owner holds. The answer comes back at once with
 * 202; the read runs after it, and the library shows its progress.
 */
export async function startOcrRoute(request: NextRequest, artifactId: string): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role !== 'owner') return actError('FORBIDDEN');
  const refusal = ocrRefusalFor(access) ?? (await claimArtifactOcr(artifactId));
  if (refusal) {
    return jsonError(OCR_REFUSALS[refusal].status, refusal, OCR_REFUSALS[refusal].message);
  }
  after(() => runArtifactOcr(artifactId, session.subject));
  return NextResponse.json({ ok: true }, { status: 202 });
}

export async function impactRoute(request: NextRequest, artifactId: string): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, artifactId);
  if (!access || access.role !== 'owner') return jsonError(404, 'not-found', 'No such file');
  return NextResponse.json({ impact: await artifactImpact(access.row) });
}

export async function transferRoute(request: NextRequest, artifactId: string): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  const newOwnerSubject =
    typeof body.newOwnerSubject === 'string' ? body.newOwnerSubject.trim() : '';
  if (!newOwnerSubject) return jsonError(400, 'invalid', 'Choose a person');
  // A file handed over counts against its new owner, and has to fit.
  const mine = isUuid(artifactId) ? await resolveArtifactAccess(session.subject, artifactId) : null;
  if (mine?.role === 'owner' && newOwnerSubject !== session.subject) {
    const theirs = await storageUse(newOwnerSubject);
    if (!fits(theirs, mine.row.sizeBytes)) {
      return jsonError(
        413,
        'over-allowance',
        overAllowance(theirs, mine.row.sizeBytes, 'they have')
      );
    }
  }
  const result = await transferArtifact({
    ownerSubject: session.subject,
    artifactId,
    newOwnerSubject,
  });
  if (!result.ok) {
    return actError(result.err.type, { action: 'transfer', session, artifactId });
  }
  return NextResponse.json({ ok: true });
}

export async function copyRoute(request: NextRequest, artifactId: string): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  const settingsResult = await getOrgSettings();
  const settings = settingsResult.ok ? settingsResult.val : null;
  const attachSpaceId =
    typeof body.attachSpaceId === 'string' && isUuid(body.attachSpaceId)
      ? body.attachSpaceId
      : null;
  const filename = typeof body.filename === 'string' && body.filename.trim() ? body.filename : null;
  const directLimit = settings?.maxAttachmentBytes ?? 20_971_520;
  // A file over the direct limit is copied in the background, part by
  // part; the answer is the transfer to watch, not the copy.
  const source = isUuid(artifactId)
    ? await resolveArtifactAccess(session.subject, artifactId)
    : null;
  if (source && source.row.sizeBytes > directLimit) {
    const started = await startCopyTransfer(who(session), { artifactId, filename });
    if (!started.ok) return refusalResponse(started.refusal);
    notifyArtifactEvent({
      kind: 'artifact_copied',
      recipientSubject: source.row.ownerSubject,
      actorSubject: session.subject,
      artifactId: source.row.id,
      filename: source.row.filename,
    });
    return NextResponse.json({ ok: true, transfer: started.val }, { status: 202 });
  }
  if (source && source.role !== 'owner') {
    const use = await storageUse(session.subject);
    if (!fits(use, source.row.sizeBytes)) {
      return jsonError(413, 'over-allowance', overAllowance(use, source.row.sizeBytes));
    }
  }
  const result = await copyArtifact({
    actorSubject: session.subject,
    artifactId,
    filename,
    attachSpaceId,
    mode: modeOf(body.mode),
    maxBytes: directLimit,
    redactor: settings ? createOutboundRedactor(settings) : null,
  });
  if (!result.ok) {
    return result.err.type === 'SELF'
      ? jsonError(400, 'self', 'It is yours already; a copy is for a file someone shared with you.')
      : actError(result.err.type, { action: 'copy', session, artifactId });
  }
  // A copy of an undigested file is digested as the copier's own.
  deferDigest(session.subject, [result.val], after);
  return NextResponse.json({ ok: true, artifactId: result.val.id }, { status: 201 });
}

export async function listArtifactGrantsRoute(
  request: NextRequest,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  return NextResponse.json({
    grants: await listArtifactGrants(session.subject, artifactId),
  });
}

export async function addArtifactGrantRoute(
  request: NextRequest,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  const granteeSubject = typeof body.granteeSubject === 'string' ? body.granteeSubject.trim() : '';
  if (!granteeSubject) return jsonError(400, 'invalid', 'Choose a person');
  // Artifacts are shared to use, never to edit; a role sent along is ignored.
  void isGrantRole;
  const expiresAt = parseExpiry(body.expiresAt);
  if (expiresAt === undefined) return jsonError(400, 'invalid', 'Invalid expiry');
  const result = await shareArtifact({
    ownerSubject: session.subject,
    artifactId,
    granteeSubject,
    expiresAt,
  });
  if (!result.ok) {
    return actError(result.err.type, { action: 'share', session, artifactId });
  }
  return NextResponse.json({ ok: true });
}

export async function revokeArtifactGrantRoute(
  request: NextRequest,
  artifactId: string,
  grantId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const revoked = await revokeArtifactShare({
    ownerSubject: session.subject,
    artifactId,
    grantId,
  });
  if (!revoked) return jsonError(404, 'not-found', 'No such share');
  return NextResponse.json({ ok: true });
}

/** A space's artifacts with how each is used, and the "always" budget. */
export async function listSpaceArtifactsRoute(
  request: NextRequest,
  spaceId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  if (!isUuid(spaceId)) return jsonError(404, 'not-found', 'No such space');
  const access = await resolveSpaceAccess(session.subject, spaceId);
  if (!access) return jsonError(404, 'not-found', 'No such space');
  const rows = await listSpaceArtifacts(spaceId);
  return NextResponse.json({
    artifacts: rows.map((row) => ({
      id: row.id,
      filename: row.filename,
      contentType: row.contentType,
      sizeBytes: row.sizeBytes,
      extractStatus: row.extractStatus,
      origin: row.origin,
      ownerSubject: row.ownerSubject,
      mode: row.mode,
      createdAt: row.createdAt.toISOString(),
    })),
    alwaysTokens: { used: await alwaysTokensOf(spaceId), budget: ALWAYS_BUDGET_TOKENS },
    role: access.role,
  });
}

export async function attachArtifactRoute(
  request: NextRequest,
  spaceId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  const artifactId = typeof body.artifactId === 'string' ? body.artifactId : '';
  if (!isUuid(artifactId) || !isUuid(spaceId)) return jsonError(404, 'not-found', 'No such file');
  const result = await attachToSpace({
    actorSubject: session.subject,
    artifactId,
    spaceId,
    mode: modeOf(body.mode),
  });
  if (!result.ok) {
    return actError(result.err.type, {
      action: 'attach',
      session,
      artifactId,
      spaceId,
    });
  }
  return NextResponse.json({ ok: true, mode: result.val.mode });
}

export async function setArtifactModeRoute(
  request: NextRequest,
  spaceId: string,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  if (!isReferenceMode(body.mode)) return jsonError(400, 'invalid', 'Say always or on_demand');
  if (!isUuid(artifactId) || !isUuid(spaceId)) return jsonError(404, 'not-found', 'No such file');
  const result = await setSpaceArtifactMode({
    actorSubject: session.subject,
    artifactId,
    spaceId,
    mode: body.mode,
  });
  if (!result.ok) {
    return actError(result.err.type, {
      action: 'set mode',
      session,
      artifactId,
      spaceId,
    });
  }
  return NextResponse.json({ ok: true, alwaysTokens: await alwaysTokensOf(spaceId) });
}

export async function detachArtifactRoute(
  request: NextRequest,
  spaceId: string,
  artifactId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  if (!isUuid(artifactId) || !isUuid(spaceId)) return jsonError(404, 'not-found', 'No such file');
  const result = await detachFromSpace({
    actorSubject: session.subject,
    artifactId,
    spaceId,
  });
  if (!result.ok) {
    return actError(result.err.type, {
      action: 'detach',
      session,
      artifactId,
      spaceId,
    });
  }
  return NextResponse.json({ ok: true });
}
