/**
 * why: tests the unsaved form payload, falling back to the stored row for
 * anything the body omits: the admin is testing what they are about to save,
 * not what was saved last. A failed test is a successful request, so failures
 * come back as ok:false fields at HTTP 200.
 *
 * invariant: `connector: 'onbase-admin'` picks the Administration API's probe
 * path and config row in the OnBase worker, not the Document API's.
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { obTestConnection, onbaseClientFailure } from '@/lib/onbase/service-client';
import { ONBASE_ADMIN_CONNECTOR } from '@/lib/onbase-app';
import { isRecord } from '@renkei/guards';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => null);
  const unsavedRecord = isRecord(body) ? body : {};
  const unsaved = {
    ...(typeof unsavedRecord.apiBaseUrl === 'string' && unsavedRecord.apiBaseUrl
      ? { apiBaseUrl: unsavedRecord.apiBaseUrl }
      : {}),
    ...(typeof unsavedRecord.idpIssuer === 'string' && unsavedRecord.idpIssuer
      ? { idpIssuer: unsavedRecord.idpIssuer }
      : {}),
    ...(typeof unsavedRecord.allowInsecureHttp === 'boolean'
      ? { allowInsecureHttp: unsavedRecord.allowInsecureHttp }
      : {}),
  };

  const tested = await obTestConnection({
    connector: ONBASE_ADMIN_CONNECTOR,
    unsaved,
  });
  if (!tested.ok) {
    const failure = onbaseClientFailure(tested.err);
    return NextResponse.json({ error: failure.message }, { status: failure.status });
  }
  return NextResponse.json(tested.val);
}
