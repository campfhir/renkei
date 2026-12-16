/**
 * invariant: a tool named in the organization's `disabledTools` registers for
 * nobody, whatever their grant carries. A save here touches only this
 * registration's tools; the scope ceiling is the registration's own form's.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isRecord, isString } from '@renkei/guards';
import { getOrgSettings, setOrgSettings } from '@renkei/settings';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import {
  invalidateToolCatalogCache,
  listSetupTools,
  type SetupToolListing,
} from '@/lib/mcp-tools/tool-catalog';

type Params = { params: Promise<{ configKey: string }> };
const COMPONENT = 'api/admin/connector-tools';

interface Registration {
  label: string;
  tools: (SetupToolListing & { product: string })[];
}

/** invariant: null is a key that is no registration. */
async function registrationOf(configKey: string): Promise<Registration | null> {
  const entries = CONNECTOR_CATALOG.filter((entry) => entry.configKey === configKey);
  if (entries.length === 0) return null;
  const products = new Map(entries.map((entry) => [entry.capabilityKey, entry.label]));
  const tools = (await listSetupTools()).flatMap((tool) => {
    const product = products.get(tool.connector);
    return product === undefined ? [] : [{ ...tool, product }];
  });
  return { label: entries.map((entry) => entry.label).join(', '), tools };
}

export async function GET(_request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const registration = await registrationOf((await params).configKey);
  if (!registration) return NextResponse.json({ error: 'Not a connector' }, { status: 404 });
  const settings = await getOrgSettings();
  if (!settings.ok) {
    logger.error(
      '{actor} opened the tools of {connector}, but the org settings could not be read; the page got a 500: {error}',
      {
        component: COMPONENT,
        ...who(session),
        connector: registration.label,
        error: settings.err.message ?? settings.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not read org settings' }, { status: 500 });
  }
  const names = new Set(registration.tools.map((tool) => tool.name));
  return NextResponse.json({
    tools: registration.tools,
    disabledTools: settings.val.disabledTools.filter((name) => names.has(name)),
  });
}

export async function PUT(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const registration = await registrationOf((await params).configKey);
  if (!registration) return NextResponse.json({ error: 'Not a connector' }, { status: 404 });

  const body: unknown = await request.json().catch(() => null);
  const submitted = isRecord(body) ? body.disabledTools : undefined;
  if (!Array.isArray(submitted) || !submitted.every(isString)) {
    return NextResponse.json({ error: 'disabledTools must be a list of names' }, { status: 400 });
  }
  // why: only names of this registration's tools are taken. Another would
  // switch nothing off here, and must not be switched off from here.
  const names = registration.tools.map((tool) => tool.name);
  const disabledTools = names.filter((name) => submitted.includes(name));
  const about = {
    component: COMPONENT,
    ...who(session),
    connector: registration.label,
    disabledTools,
    disabled: disabledTools.join(', ') || 'none',
  };

  const settings = await getOrgSettings();
  // invariant: other registrations' switched-off tools stay as they are.
  const saved = settings.ok
    ? await setOrgSettings({
        disabledTools: [
          ...settings.val.disabledTools.filter((name) => !names.includes(name)),
          ...disabledTools,
        ],
      })
    : settings;
  if (!saved.ok) {
    logger.error(
      '{actor} set the switched-off tools of {connector} to "{disabled}", but the org settings were not saved; nothing changed: {error}',
      { ...about, error: saved.err.message ?? saved.err.type }
    );
    return NextResponse.json({ error: 'Could not save which tools are off' }, { status: 500 });
  }
  // why: org-wide, because every cached catalog may now be wrong about which
  // tools register.
  invalidateToolCatalogCache();
  logger.info('{actor} set the switched-off tools of {connector} to "{disabled}"', about);
  return NextResponse.json({ disabledTools });
}
