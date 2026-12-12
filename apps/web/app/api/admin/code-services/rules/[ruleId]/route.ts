/**
 * One image rule: change it (PUT — its pattern, note, and credential
 * when one is given or `clearCredential` asks) or delete it (DELETE).
 * Operator-only; the worker does the work.
 */

import { NextRequest, NextResponse } from 'next/server';
import {
  clientFailure,
  sandboxServicesEnabled,
  sbImageRuleDelete,
  sbImageRuleSet,
} from '@renkei/sandbox-client';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { parseImageRulePayload } from '@/lib/code/image-rules';
import { isUuid } from '@/lib/uuid';
import { logger } from '@/lib/logger';

async function operatorGate(): Promise<NextResponse | null> {
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!(await sandboxServicesEnabled())) {
    return NextResponse.json(
      { error: 'Code project services are not enabled on this deployment', enabled: false },
      { status: 503 }
    );
  }
  return null;
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ ruleId: string }> }
): Promise<NextResponse> {
  const { ruleId } = await params;
  const denied = await operatorGate();
  if (denied) return denied;
  if (!isUuid(ruleId)) return NextResponse.json({ error: 'Rule not found' }, { status: 404 });
  const body: unknown = await request.json().catch(() => null);
  const parsed = parseImageRulePayload(body);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const set = await sbImageRuleSet({ id: ruleId, ...parsed });
  if (!set.ok) {
    const failure = clientFailure(set.err);
    if (failure.status !== 400 && failure.status !== 404) {
      logger[failure.status >= 500 ? 'error' : 'warn'](
        'Sandbox request failed ({status}): {error}',
        {
          component: 'api/admin/code-services/rules',
          ruleId,
          operation: 'set',
          status: failure.status,
          error: 'message' in set.err && set.err.message ? set.err.message : failure.message,
        }
      );
    }
    return NextResponse.json({ error: failure.message }, { status: failure.status });
  }
  return NextResponse.json({ rule: set.val.rule, dropped: set.val.dropped });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ ruleId: string }> }
): Promise<NextResponse> {
  const { ruleId } = await params;
  const denied = await operatorGate();
  if (denied) return denied;
  if (!isUuid(ruleId)) return NextResponse.json({ error: 'Rule not found' }, { status: 404 });
  const deleted = await sbImageRuleDelete(ruleId);
  if (!deleted.ok) {
    const failure = clientFailure(deleted.err);
    if (failure.status !== 400 && failure.status !== 404) {
      logger[failure.status >= 500 ? 'error' : 'warn'](
        'Sandbox request failed ({status}): {error}',
        {
          component: 'api/admin/code-services/rules',
          ruleId,
          operation: 'deleted',
          status: failure.status,
          error:
            'message' in deleted.err && deleted.err.message ? deleted.err.message : failure.message,
        }
      );
    }
    return NextResponse.json({ error: failure.message }, { status: failure.status });
  }
  return NextResponse.json({ ok: true });
}
