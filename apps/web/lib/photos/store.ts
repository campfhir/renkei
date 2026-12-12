/**
 * Photos on the server: reading one to serve it, keeping one that was
 * sent, and the list of who has one that every page is handed
 * (app/(app)/layout.tsx). What a photo may be is photo.ts; where it is
 * kept is the data store's `photos` (migration 235).
 */

import { NextResponse } from 'next/server';
import { getDataStore, type PhotoOwner } from '@renkei/db';
import { iconTypeOf } from '@renkei/connector-mcp/pure';
import { MAX_PHOTO_BYTES, photoKey, photoTypeOf } from './photo';

/** Why a sent photo was not kept, with the status that says so. */
export type PhotoRefusal = { status: 400 | 413 | 415; error: string };

const TOO_LARGE: PhotoRefusal = {
  status: 413,
  error: 'The photo is too large (256 KB at most).',
};

/**
 * The picture in a request's body, checked: something was sent, it is
 * small, and its own bytes say it is a PNG, a JPEG or a WebP. The name
 * and type the browser sent with it are not read.
 */
export async function photoFromRequest(
  request: Request
): Promise<{ contentType: string; data: string } | PhotoRefusal> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_PHOTO_BYTES) return TOO_LARGE;
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) return { status: 400, error: 'Send the photo as the request body.' };
  if (bytes.byteLength > MAX_PHOTO_BYTES) return TOO_LARGE;
  const contentType = photoTypeOf(iconTypeOf(bytes));
  if (!contentType) {
    return { status: 415, error: 'That is not a photo. Use a PNG, a JPEG or a WebP.' };
  }
  return { contentType, data: Buffer.from(bytes).toString('base64') };
}

/**
 * An owner's photo as a response. It is somebody's file, served as a
 * picture and nothing else: its own type, `nosniff`, and a policy under
 * which it runs and loads nothing if opened on its own. The address
 * carries when the photo was set, so the browser may keep it for a day.
 */
export async function photoResponse(owner: PhotoOwner): Promise<NextResponse> {
  const photo = await getDataStore().photos.get(owner);
  const contentType = photoTypeOf(photo?.contentType ?? null);
  if (!photo || !contentType) {
    return new NextResponse(null, {
      status: 404,
      headers: { 'cache-control': 'private, max-age=60' },
    });
  }
  return new NextResponse(Buffer.from(photo.data, 'base64'), {
    status: 200,
    headers: {
      'content-type': contentType,
      'cache-control': 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'content-disposition': 'inline',
    },
  });
}

/**
 * Who has a photo, as the pages read it: `agent:<id>` or
 * `person:<subject>` to when it was set. Empty when the store cannot be
 * read: every face then shows its letters, which is what it showed before
 * there were photos.
 */
export async function photoIndex(): Promise<Record<string, string>> {
  try {
    const versions = await getDataStore().photos.listVersions();
    return Object.fromEntries(
      versions.map((photo) => [photoKey(photo.kind, photo.id), photo.updatedAt])
    );
  } catch {
    return {};
  }
}
