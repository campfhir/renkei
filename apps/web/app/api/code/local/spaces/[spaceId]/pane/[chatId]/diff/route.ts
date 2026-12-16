/**
 * A local chat's working tree against HEAD, on its owner's machine, as a
 * repository's `…/diff` answers it: one unified diff with per-file counts
 * (`context`, `path`, `stat=1`). `git` false is a folder with no
 * repository: files to edit, nothing to commit. While the machine is away
 * nothing is shown (`available` false), as before a repository is cloned.
 * A single commit (`commit=`) is not shown from here.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { jsonError } from '@/lib/chat/route-support';
import { pagePath } from '@/lib/code/local/files';
import { paneDiff } from '@/lib/code/local/pane';
import { paneError, paneRequest, type PaneParams } from '@/lib/code/local/pane-route';

const NOTHING = { branch: '', diff: '', files: [], truncated: false, available: false, git: false };

export async function GET(request: NextRequest, context: PaneParams): Promise<Response> {
  const ready = await paneRequest(request, context);
  if (!ready.ok) return ready.response;
  const url = request.nextUrl;
  if (url.searchParams.get('commit')) return NextResponse.json({ ...NOTHING, commit: null });
  const rawPath = url.searchParams.get('path');
  const path = rawPath === null ? null : pagePath(rawPath);
  if (rawPath !== null && !path)
    return jsonError(400, 'invalid', 'That is not a file in the space.');
  const around = Number(url.searchParams.get('context') ?? 3);
  const diff = await paneDiff(ready.target, {
    context: Number.isFinite(around) ? around : 3,
    paths: path ? [path] : [],
    statOnly: url.searchParams.get('stat') === '1',
  });
  if (!diff.ok) {
    if (diff.err.code === 'machine-offline') return NextResponse.json(NOTHING);
    return paneError(diff.err);
  }
  const { repo, ...shown } = diff.val;
  return NextResponse.json({ ...shown, available: true, git: repo });
}
