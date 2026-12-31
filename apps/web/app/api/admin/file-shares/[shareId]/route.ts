/**
 * One share's config — operator-only, connection details only. Credentials
 * are each person's own, stored via the connectors page, and never pass
 * through the admin surface.
 */

import { NextRequest, NextResponse } from 'next/server';
import { deleteShare, getShare, updateShare } from '@renkei/connector-fileshares';
import { SHARE_KNOWLEDGE_PROVIDER, deleteChunksByMetadata } from '@renkei/knowledge';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { parseSharePayload } from '@/lib/file-shares/parse';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ shareId: string }> }
): Promise<NextResponse> {
  const { shareId } = await params;
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const share = await getShare(shareId);
  if (!share.ok) {
    logger.error(
      '{actor} opened a file share, but it could not be read; the page got a 500: {error}',
      {
        component: 'api/admin/file-shares',
        ...who(session),
        shareId,
        error: share.err.message ?? share.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not read the share' }, { status: 500 });
  }
  if (!share.val) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json({
    share: { ...share.val.summary, updatedAt: share.val.updatedAt.toISOString() },
  });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ shareId: string }> }
): Promise<NextResponse> {
  const { shareId } = await params;
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body: unknown = await request.json().catch(() => null);
  const parsed = parseSharePayload(body);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const updated = await updateShare(shareId, parsed.input);
  if (!updated.ok) {
    if (updated.err.type === 'DUPLICATE_NAME') {
      return NextResponse.json({ error: 'A share with that name exists' }, { status: 409 });
    }
    logger.error('{actor} saved the file share "{name}", but it was not updated: {error}', {
      component: 'api/admin/file-shares',
      ...who(session),
      shareId,
      name: parsed.input.name,
      error: updated.err.message ?? updated.err.type,
    });
    return NextResponse.json({ error: 'Could not update the share' }, { status: 500 });
  }
  if (!updated.val) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  recordAuditEvent({
    actorSubject: session.subject,
    action: 'fileshare.updated',
    targetKind: 'fileshare',
    targetLabel: parsed.input.name,
    // The pinned host key is part of what an admin can change, so the trail says what it became.
    details: { hostKeyFingerprint: parsed.input.hostKeyFingerprint },
  });
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ shareId: string }> }
): Promise<NextResponse> {
  const { shareId } = await params;
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Read the name before the row goes, so the audit line names the thing.
  const share = await getShare(shareId);
  const name = share.ok && share.val ? share.val.summary.name : shareId;

  const deleted = await deleteShare(shareId);
  // Its files leave the index with it; the worker's sweep only knows shares that exist.
  if (deleted.ok && deleted.val) {
    await deleteChunksByMetadata(SHARE_KNOWLEDGE_PROVIDER, 'scopeKey', shareId);
  }
  if (!deleted.ok) {
    logger.error('{actor} deleted the file share "{name}", but it was not deleted: {error}', {
      component: 'api/admin/file-shares',
      ...who(session),
      shareId,
      name,
      error: deleted.err.message ?? deleted.err.type,
    });
    return NextResponse.json({ error: 'Could not delete the share' }, { status: 500 });
  }
  if (!deleted.val) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  recordAuditEvent({
    actorSubject: session.subject,
    action: 'fileshare.deleted',
    targetKind: 'fileshare',
    targetLabel: name,
  });
  return NextResponse.json({ ok: true });
}
