/**
 * The organization's say over Home briefings: whether anyone gets one,
 * the model they are written with (`modelId`, null for the default), and per connector, whether briefings may read it and what its digest is
 * told to look for. Read and written here for the admin Briefings page.
 *
 * A PUT carries only what changed. Connectors are patched one by one
 * (`connectors: { <key>: { allowed?, lookFor? } }`), so two operators
 * changing different connectors do not undo each other; `lookFor: null`
 * puts the built-in words back.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isRecord } from '@renkei/guards';
import { CONNECTOR_SUMMARIES } from '@renkei/briefing';
import {
  BRIEFING_LOOK_FOR_MAX_CHARS,
  getOrgSettings,
  setOrgSettings,
  type BriefingConnectorRule,
  type OrgSettings,
} from '@renkei/settings';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { readBriefingAdminView } from '@/lib/briefing/admin';
import { listChatModels } from '@/lib/chat/models';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const view = await readBriefingAdminView();
  if (!view) {
    logger.error(
      '{actor} opened the briefing settings, but they could not be read; the page got a 500',
      { component: 'api/admin/briefing', ...who(session) }
    );
    return NextResponse.json({ error: 'Could not read the briefing settings' }, { status: 500 });
  }
  return NextResponse.json(view);
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) return NextResponse.json({ error: 'JSON body required' }, { status: 400 });

  const current = await getOrgSettings();
  if (!current.ok) {
    logger.error(
      '{actor} saved the briefing settings, but the current ones could not be read; nothing was saved: {error}',
      {
        component: 'api/admin/briefing',
        ...who(session),
        error: current.err.message ?? current.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not read the briefing settings' }, { status: 500 });
  }

  const updates: Partial<OrgSettings> = {};
  const changed: Record<string, { from: unknown; to: unknown }> = {};

  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') {
      return NextResponse.json({ error: 'enabled must be true or false' }, { status: 400 });
    }
    if (body.enabled !== current.val.briefingEnabled) {
      updates.briefingEnabled = body.enabled;
      changed.enabled = { from: current.val.briefingEnabled, to: body.enabled };
    }
  }

  if ('modelId' in body) {
    if (body.modelId !== null && typeof body.modelId !== 'string') {
      return NextResponse.json(
        { error: 'modelId is a model, or null for the default' },
        { status: 400 }
      );
    }
    const modelId = body.modelId ?? '';
    if (modelId && !(await listChatModels()).some((model) => model.id === modelId)) {
      return NextResponse.json({ error: 'There is no such chat model' }, { status: 404 });
    }
    if (modelId !== current.val.briefingModelId) {
      updates.briefingModelId = modelId;
      changed.modelId = { from: current.val.briefingModelId || null, to: modelId || null };
    }
  }

  if ('connectors' in body) {
    if (!isRecord(body.connectors)) {
      return NextResponse.json({ error: 'connectors must be an object' }, { status: 400 });
    }
    const next: Record<string, BriefingConnectorRule> = { ...current.val.briefingConnectors };
    for (const [key, value] of Object.entries(body.connectors)) {
      if (!CONNECTOR_SUMMARIES[key]) {
        return NextResponse.json({ error: `No briefing reads "${key}"` }, { status: 404 });
      }
      if (!isRecord(value)) {
        return NextResponse.json(
          { error: 'A connector is { allowed, lookFor }, either or both' },
          { status: 400 }
        );
      }
      const before: BriefingConnectorRule = next[key] ?? { allowed: true, lookFor: null };
      const after: BriefingConnectorRule = { ...before };
      if ('allowed' in value) {
        if (typeof value.allowed !== 'boolean') {
          return NextResponse.json({ error: 'allowed must be true or false' }, { status: 400 });
        }
        after.allowed = value.allowed;
      }
      if ('lookFor' in value) {
        if (value.lookFor !== null && typeof value.lookFor !== 'string') {
          return NextResponse.json(
            { error: 'lookFor is words, or null for the built-in ones' },
            { status: 400 }
          );
        }
        const words = (value.lookFor ?? '').trim();
        if (words.length > BRIEFING_LOOK_FOR_MAX_CHARS) {
          return NextResponse.json(
            { error: `What to look for is at most ${BRIEFING_LOOK_FOR_MAX_CHARS} characters` },
            { status: 400 }
          );
        }
        after.lookFor = words || null;
      }
      if (after.allowed === before.allowed && after.lookFor === before.lookFor) continue;
      // Read, with the built-in words, is the same as no entry.
      if (after.allowed && after.lookFor === null) delete next[key];
      else next[key] = after;
      changed[`connectors.${key}`] = { from: before, to: after };
    }
    if (JSON.stringify(next) !== JSON.stringify(current.val.briefingConnectors)) {
      updates.briefingConnectors = next;
    }
  }

  if (Object.keys(updates).length > 0) {
    const saved = await setOrgSettings(updates);
    if (!saved.ok) {
      logger.error(
        '{actor} changed the briefing settings ({keys}), but they were not saved: {error}',
        {
          component: 'api/admin/briefing',
          ...who(session),
          keys: Object.keys(changed).join(', '),
          changed,
          error: saved.err.message ?? saved.err.type,
        }
      );
      return NextResponse.json({ error: 'Could not save the briefing settings' }, { status: 500 });
    }
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'briefing_settings.updated',
      targetKind: 'settings',
      details: { changed },
    });
    logger.info('{actor} changed the briefing settings: {keys}', {
      component: 'api/admin/briefing',
      ...who(session),
      keys: Object.keys(changed).join(', '),
      changed,
    });
  }

  const view = await readBriefingAdminView();
  if (!view) {
    return NextResponse.json(
      { error: 'Saved, but the settings could not be read back' },
      { status: 500 }
    );
  }
  return NextResponse.json(view);
}
