import { NextRequest, NextResponse } from 'next/server';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { deleteCleanerScript, listCleanerScripts } from '@renkei/email-sanitizer';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

/** why: there is no edit here; edits go through POST on the collection. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const { id } = await params;
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // why: read first to name the script in the audit trail; after the delete
  // there is no row to ask.
  const existing = await listCleanerScripts();
  const name = existing.ok ? existing.val.find((script) => script.id === id)?.name : undefined;

  const deleted = await deleteCleanerScript(id);
  if (!deleted.ok) {
    logger.error('{actor} deleted the cleaner script "{script}", but it was not deleted: {error}', {
      component: 'api/admin/email-sanitizer/scripts',
      ...who(access),
      scriptId: id,
      script: name ?? '(unknown script)',
      error: deleted.err.message ?? deleted.err.type,
    });
    return NextResponse.json({ error: 'Could not delete' }, { status: 500 });
  }

  recordAuditEvent({
    actorSubject: access.subject,
    action: 'sanitizer.script_deleted',
    targetKind: 'cleaner-script',
    targetLabel: name ?? id,
  });
  return NextResponse.json({ deleted: true });
}
