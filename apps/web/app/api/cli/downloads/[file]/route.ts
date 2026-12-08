/**
 * One build of the renkei command (lib/cli/downloads.ts). No session: see
 * there for why.
 */

import { readFile } from 'node:fs/promises';
import type { NextRequest } from 'next/server';
import { jsonError } from '@/lib/chat/route-support';
import { cliDownloadPath } from '@/lib/cli/downloads';

type Params = { params: Promise<{ file: string }> };

export async function GET(_request: NextRequest, { params }: Params): Promise<Response> {
  const { file } = await params;
  // Only the names on the list: nothing of the request reaches the disk.
  const path = cliDownloadPath(file);
  // A build is a few megabytes: read whole, not streamed.
  const bytes = path ? await readFile(path).catch(() => null) : null;
  if (!bytes) {
    return jsonError(404, 'not_found', 'This server does not have that build of the CLI.');
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      'content-type': 'application/octet-stream',
      'content-length': String(bytes.byteLength),
      'content-disposition': `attachment; filename="${file}"`,
      'cache-control': 'no-cache',
    },
  });
}
