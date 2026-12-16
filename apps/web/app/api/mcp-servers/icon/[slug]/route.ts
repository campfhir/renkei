/**
 * why: keyed by the server's slug, so anything that knows only a capability key
 * (`mcp-<slug>`) can draw it (`mcpIconSources`, components/connector-icon.tsx).
 *
 * invariant: the plain address answers with the picture to prefer: a redirect
 * to the one kept elsewhere where the admin gave an address, else the uploaded
 * one. `?uploaded=1` answers with the uploaded one alone, which is what a page
 * asks for when the picture kept elsewhere did not load. With neither it is a
 * 404 and the page draws the server's initial.
 *
 * security: an uploaded picture is somebody's file. It is served as a picture
 * and nothing else: its own media type (checked against its bytes on upload),
 * `nosniff`, and a policy that lets an SVG opened on its own run no script and
 * load nothing. Drawn in an `<img>`, an SVG runs nothing anyway.
 */

import { NextRequest, NextResponse } from 'next/server';
import { ICON_TYPES, getServerBySlug, getServerIcon } from '@renkei/connector-mcp';
import { getSessionFromRequest } from '@/lib/session';

type Params = { params: Promise<{ slug: string }> };

/** why: a page of connectors asks for the same few pictures over and over. */
const CACHE = 'private, max-age=300';

function none(): NextResponse {
  return new NextResponse(null, {
    status: 404,
    headers: { 'cache-control': 'private, max-age=60' },
  });
}

export async function GET(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { slug } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) return new NextResponse(null, { status: 401 });
  const server = await getServerBySlug(slug);
  if (!server.ok) return new NextResponse(null, { status: 500 });
  if (!server.val) return none();

  const uploadedOnly = request.nextUrl.searchParams.has('uploaded');
  if (!uploadedOnly && server.val.iconUrl) {
    return new NextResponse(null, {
      status: 302,
      headers: { location: server.val.iconUrl, 'cache-control': CACHE },
    });
  }
  if (!server.val.hasIcon) return none();
  const icon = await getServerIcon(server.val.id);
  if (!icon.ok) return new NextResponse(null, { status: 500 });
  const contentType = ICON_TYPES.find((type) => type === icon.val?.contentType);
  if (!icon.val || !contentType) return none();
  return new NextResponse(Buffer.from(icon.val.bytes), {
    status: 200,
    headers: {
      'content-type': contentType,
      'cache-control': CACHE,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'content-disposition': 'inline',
    },
  });
}
