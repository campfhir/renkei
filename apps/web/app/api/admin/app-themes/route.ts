/**
 * The organization's app themes (@renkei/user-prefs' app-themes.ts): the
 * list of themes a person picks from, and which is the default for whoever
 * has not picked. Read and replaced whole; the editor is
 * components/app-themes-editor.tsx on Settings › General.
 *
 * A save is checked before anything is written (`checkOrgAppThemes`): a
 * theme that is not whole, or whose text could not be read, is refused
 * with the reason and the setting stays as it was.
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkOrgAppThemes, getOrgAppThemes, setOrgAppThemes } from '@renkei/user-prefs';
import { recordAuditEvent } from '@/lib/audit-events';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(_request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await getOrgAppThemes({ fresh: true }));
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const checked = checkOrgAppThemes(await request.json().catch(() => null));
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });

  const saved = await setOrgAppThemes(checked.value);
  if (!saved.ok) {
    logger.error(
      '{actor} saved the organization’s app themes, but the setting could not be written; nothing was saved: {error}',
      {
        component: 'api/admin/app-themes',
        ...who(session),
        error: saved.err.message ?? saved.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
  const { value } = checked;
  const changed = {
    themes: value.themes.map((theme) => theme.name),
    default: value.default,
    fonts: value.fonts.map((font) => font.name),
    defaultFont: value.defaultFont,
    densities: value.densities.map((density) => density.name),
    defaultDensity: value.defaultDensity,
  };
  logger.info(
    '{actor} saved the organization’s app themes: {count} themes, {fontCount} fonts and {densityCount} spacings; defaults {default}, {defaultFont}, {defaultDensity}',
    {
      component: 'api/admin/app-themes',
      ...who(session),
      count: changed.themes.length,
      fontCount: changed.fonts.length,
      densityCount: changed.densities.length,
      ...changed,
    }
  );
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'settings.updated',
    targetKind: 'settings',
    targetLabel: 'app themes',
    details: { changed },
  });
  return NextResponse.json(value);
}
