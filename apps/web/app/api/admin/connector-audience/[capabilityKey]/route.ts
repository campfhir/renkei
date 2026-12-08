/**
 * One connector's audience: the IdP group values a person must carry (any
 * one of them) to be offered it. An empty list is everyone.
 *
 * Keyed by capability key, not config key, because that is what the gate
 * reads — SharePoint can be scoped without scoping mail, which shares its
 * Entra app — and mounted outside /connectors/<configKey>/ so the two
 * namespaces cannot collide ('jira' the capability vs 'atlassian' the
 * config).
 *
 * Takes effect immediately for tools (the catalog cache is invalidated
 * here and the settings row moves the tool-surface version) — a connected
 * person outside the new audience loses the tools on their next request.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getOrgSettings, setOrgSettings } from '@renkei/settings';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { togglableConnectors } from '@/lib/connector-catalog';
import { getInstance as getMirthInstance } from '@renkei/connector-mirth';
import { getInstance as getAdManagerInstance } from '@renkei/connector-admanager';
import { parseInstanceKey } from '@/lib/connectors/instance-keys';
import { listSalesforceConnectors } from '@/lib/salesforce-app';
import { SALESFORCE_ADMIN_KIND, SALESFORCE_CRM_KIND } from '@/lib/salesforce-kinds';
import { invalidateToolCatalogCache } from '@/lib/mcp-tools/tool-catalog';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

const MAX_VALUES = 50;
const MAX_VALUE_CHARS = 255;

/**
 * A product's key, or the key of a registered Mirth or ADManager Plus
 * server or of a Salesforce org: each is a connector of its own.
 */
async function knownKey(capabilityKey: string): Promise<boolean> {
  if (togglableConnectors().some((entry) => entry.capabilityKey === capabilityKey)) return true;
  const instance = parseInstanceKey(capabilityKey);
  if (!instance) return false;
  switch (instance.product) {
    case 'mirth': {
      const found = await getMirthInstance(instance.instanceId);
      return found.ok && found.val !== null;
    }
    case 'admanager': {
      const found = await getAdManagerInstance(instance.instanceId);
      return found.ok && found.val !== null;
    }
    case 'salesforce':
    case 'salesforce-admin': {
      const kind = instance.product === 'salesforce' ? SALESFORCE_CRM_KIND : SALESFORCE_ADMIN_KIND;
      const orgs = await listSalesforceConnectors(kind);
      return orgs.some((org) => org.key === instance.instanceId);
    }
  }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ capabilityKey: string }> }
): Promise<NextResponse> {
  const { capabilityKey } = await params;
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await knownKey(capabilityKey))) {
    return NextResponse.json({ error: 'Unknown connector' }, { status: 404 });
  }
  const settings = await getOrgSettings();
  if (!settings.ok) {
    logger.error(
      '{actor} opened the audience of the {capabilityKey} connector, but the org settings could not be read; the page got a 500: {error}',
      {
        component: 'api/admin/connector-audience',
        ...who(session),
        capabilityKey,
        error: settings.err.message ?? settings.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not read org settings' }, { status: 500 });
  }
  return NextResponse.json({ claimValues: settings.val.connectorAudiences[capabilityKey] ?? [] });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ capabilityKey: string }> }
): Promise<NextResponse> {
  const { capabilityKey } = await params;
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await knownKey(capabilityKey))) {
    return NextResponse.json({ error: 'Unknown connector' }, { status: 404 });
  }

  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: 'JSON body required' }, { status: 400 });
  }
  const submitted = 'claimValues' in body ? body.claimValues : undefined;
  if (!Array.isArray(submitted)) {
    return NextResponse.json({ error: 'claimValues must be an array' }, { status: 400 });
  }
  const claimValues = [
    ...new Set(
      submitted
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.trim())
        .filter((value) => value.length > 0)
    ),
  ];
  if (claimValues.length > MAX_VALUES) {
    return NextResponse.json({ error: `At most ${MAX_VALUES} groups` }, { status: 400 });
  }
  if (claimValues.some((value) => value.length > MAX_VALUE_CHARS)) {
    return NextResponse.json({ error: 'A group value is too long' }, { status: 400 });
  }

  const settings = await getOrgSettings();
  if (!settings.ok) {
    logger.error(
      '{actor} set the audience of the {capabilityKey} connector, but the org settings could not be read; nothing was saved: {error}',
      {
        component: 'api/admin/connector-audience',
        ...who(session),
        capabilityKey,
        groups: claimValues.length,
        error: settings.err.message ?? settings.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not read org settings' }, { status: 500 });
  }
  // Rewrite the whole map: an emptied rule is dropped rather than kept as
  // an empty list, so "everyone" has one representation.
  const connectorAudiences = { ...settings.val.connectorAudiences };
  if (claimValues.length === 0) delete connectorAudiences[capabilityKey];
  else connectorAudiences[capabilityKey] = claimValues;

  const saved = await setOrgSettings({ connectorAudiences });
  if (!saved.ok) {
    logger.error(
      '{actor} set the audience of the {capabilityKey} connector to {groups} group(s), but the org settings were not saved: {error}',
      {
        component: 'api/admin/connector-audience',
        ...who(session),
        capabilityKey,
        groups: claimValues.length,
        error: saved.err.message ?? saved.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not save org settings' }, { status: 500 });
  }
  // Org-wide: every cached catalog in the tenant may now be wrong about
  // which tools register for whom.
  invalidateToolCatalogCache();
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'connector.audience_updated',
    targetKind: 'connector',
    targetLabel: capabilityKey,
    details: { groups: claimValues.length },
  });
  return NextResponse.json({ claimValues });
}
