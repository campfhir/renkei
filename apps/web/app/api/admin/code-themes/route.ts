/**
 * The organization's code themes (@renkei/user-prefs' code-themes.ts): the
 * VS Code themes an administrator imported, which theme (one of those, or
 * a predefined one) is the default on a light page and on a dark one, and
 * the rules by file extension. Read and replaced whole; the
 * editor is components/code-themes-editor.tsx on Settings › General.
 *
 * A save is checked before anything is written (`checkOrgCodeThemes`):
 * anything that is not a whole, well-formed setting is refused and the
 * setting stays as it was.
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkOrgCodeThemes, getOrgCodeThemes, setOrgCodeThemes } from '@renkei/user-prefs';
import { recordAuditEvent } from '@/lib/audit-events';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { isBuiltinCodeTheme } from '@/lib/code-highlight/catalog';

export async function GET(_request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await getOrgCodeThemes({ fresh: true }));
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const checked = checkOrgCodeThemes(await request.json().catch(() => null), isBuiltinCodeTheme);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });

  const saved = await setOrgCodeThemes(checked.value);
  if (!saved.ok) {
    logger.error(
      '{actor} saved the organization’s code themes, but the setting could not be written; nothing was saved: {error}',
      {
        component: 'api/admin/code-themes',
        ...who(session),
        error: saved.err.message ?? saved.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
  const names = checked.value.themes.map((theme) => theme.name);
  logger.info('{actor} saved the organization’s code themes: {count} themes', {
    component: 'api/admin/code-themes',
    ...who(session),
    count: names.length,
    themes: names,
    light: checked.value.light,
    dark: checked.value.dark,
  });
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'settings.updated',
    targetKind: 'settings',
    targetLabel: 'code themes',
    details: {
      changed: { themes: names, light: checked.value.light, dark: checked.value.dark },
    },
  });
  return NextResponse.json(checked.value);
}
