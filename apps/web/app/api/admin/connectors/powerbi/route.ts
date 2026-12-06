/**
 * Org-admin configuration of the Power BI app registration — a
 * FOURTH Entra app, separate from Microsoft 365 and Entra Developer (see
 * lib/powerbi-app.ts). Same contract as the microsoft route: GET
 * reports presence only — secret values never leave the server — and the
 * scopes saved here ARE the org's ceiling, which a person connecting can
 * narrow, never widen.
 *
 * The setup page works by tool: GET lists every powerbi_ tool with the
 * scopes it asks for and names the ones switched off; a PUT that carries
 * `disabledTools` stores those names in the org's settings (where the
 * capability projection reads them, so such a tool registers for nobody)
 * and works the ceiling out here, from the tools left on. A PUT without
 * it stores the ceiling as sent and leaves the tools alone.
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { loadKeyring } from '@renkei/crypto';
import {
  getConnectorConfig,
  setConnectorConfig,
  invalidateConnectorConfigCache,
} from '@renkei/connector-config';
import { POWERBI_CONNECTOR, DEFAULT_POWERBI_SCOPES } from '@/lib/powerbi-app';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { isRecord, isString } from '@renkei/guards';
import { getOrgSettings, setOrgSettings } from '@renkei/settings';
import { listPowerBiTools } from '@/lib/powerbi-tool-list';
import { powerbiCeilingFor, powerbiToolDefaultOn } from '@/lib/powerbi-tools';
import { invalidateToolCatalogCache } from '@/lib/mcp-tools/tool-catalog';

/** The connector as a log line names it. */
const CONNECTOR_LABEL = 'Power BI';

export async function GET(_request: NextRequest): Promise<NextResponse> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyResult.ok) {
    logger.error(
      '{actor} opened the {connector} connector settings, but the token encryption key could not be loaded; the page got a 500: {error}',
      {
        component: 'api/admin/connectors/powerbi',
        ...who(access),
        connector: CONNECTOR_LABEL,
        error: keyResult.err.message ?? keyResult.err.type,
      }
    );
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }

  const configResult = await getConnectorConfig(POWERBI_CONNECTOR, keyResult.val);
  if (!configResult.ok) {
    logger.error(
      '{actor} opened the {connector} connector settings, but the stored configuration could not be read; the page got a 500: {error}',
      {
        component: 'api/admin/connectors/powerbi',
        ...who(access),
        connector: CONNECTOR_LABEL,
        error: configResult.err.message ?? configResult.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not read connector config' }, { status: 500 });
  }

  const config = configResult.val;
  const [tools, settings] = await Promise.all([listPowerBiTools(), getOrgSettings()]);
  const listed = new Set(tools.map((tool) => tool.name));
  return NextResponse.json({
    tools: tools.map((tool) => ({ ...tool, defaultOn: powerbiToolDefaultOn(tool.name) })),
    disabledTools: settings.ok ? settings.val.disabledTools.filter((name) => listed.has(name)) : [],
    connector: POWERBI_CONNECTOR,
    configured: config !== null,
    enabled: config?.enabled ?? false,
    clientId: typeof config?.settings.clientId === 'string' ? config.settings.clientId : null,
    directoryTenantId:
      typeof config?.settings.directoryTenantId === 'string'
        ? config.settings.directoryTenantId
        : null,
    scopes: typeof config?.settings.scopes === 'string' ? config.settings.scopes : null,
    hasClientSecret: Boolean(config?.secrets.clientSecret),
  });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) {
    return NextResponse.json({ error: 'JSON body required' }, { status: 400 });
  }
  const { clientId, clientSecret, directoryTenantId } = body;
  if (typeof clientId !== 'string' || clientId.length === 0) {
    return NextResponse.json({ error: 'clientId is required' }, { status: 400 });
  }
  if (typeof directoryTenantId !== 'string' || directoryTenantId.length === 0) {
    return NextResponse.json(
      { error: 'directoryTenantId (the Entra directory / tenant ID) is required' },
      { status: 400 }
    );
  }
  const enabled = typeof body.enabled === 'boolean' ? body.enabled : true;
  // By tool: the names switched off, and the ceiling worked out from the rest.
  const tools = (await listPowerBiTools()).map((tool) => tool.name);
  let disabledTools: string[] | null = null;
  if ('disabledTools' in body) {
    const submitted = body.disabledTools;
    if (!Array.isArray(submitted) || !submitted.every(isString)) {
      return NextResponse.json({ error: 'disabledTools must be a list of names' }, { status: 400 });
    }
    // Only names of tools there are: an unknown one would switch nothing off.
    disabledTools = tools.filter((name) => submitted.includes(name));
  }
  const off = new Set(disabledTools ?? []);
  const scopes = disabledTools
    ? powerbiCeilingFor(tools.filter((name) => !off.has(name)))
    : typeof body.scopes === 'string' && body.scopes
      ? body.scopes
      : DEFAULT_POWERBI_SCOPES;

  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyResult.ok) {
    logger.error(
      '{actor} saved the {connector} connector settings, but the token encryption key could not be loaded; nothing was saved: {error}',
      {
        component: 'api/admin/connectors/powerbi',
        ...who(access),
        connector: CONNECTOR_LABEL,
        error: keyResult.err.message ?? keyResult.err.type,
      }
    );
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }

  // Secrets survive settings-only saves: setConnectorConfig replaces secrets
  // wholesale, so a blank/omitted secret is merged with the stored one here.
  // A secret is required only when none is stored yet.
  const existing = await getConnectorConfig(POWERBI_CONNECTOR, keyResult.val);
  const storedSecrets = existing.ok && existing.val ? existing.val.secrets : {};
  const mergedClientSecret =
    typeof clientSecret === 'string' && clientSecret.length > 0
      ? clientSecret
      : storedSecrets.clientSecret;
  if (!mergedClientSecret) {
    return NextResponse.json(
      { error: 'clientSecret is required (none stored yet)' },
      { status: 400 }
    );
  }

  const writeResult = await setConnectorConfig(
    POWERBI_CONNECTOR,
    {
      enabled,
      settings: { clientId, directoryTenantId, scopes },
      secrets: { clientSecret: mergedClientSecret },
    },
    keyResult.val
  );
  if (!writeResult.ok) {
    logger.error(
      '{actor} saved the {connector} connector settings (switched {onOff}), but they were not stored: {error}',
      {
        component: 'api/admin/connectors/powerbi',
        ...who(access),
        connector: CONNECTOR_LABEL,
        enabled,
        onOff: enabled ? 'on' : 'off',
        error: writeResult.err.message ?? writeResult.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not store connector config' }, { status: 500 });
  }

  invalidateConnectorConfigCache(POWERBI_CONNECTOR);

  if (disabledTools) {
    // Other connectors' switched-off tools stay as they are.
    const settings = await getOrgSettings();
    const others = settings.ok
      ? settings.val.disabledTools.filter((name) => !tools.includes(name))
      : null;
    const saved = others
      ? await setOrgSettings({ disabledTools: [...others, ...disabledTools] })
      : settings;
    if (!saved.ok) {
      logger.error(
        '{actor} saved the {connector} connector settings with "{disabled}" switched off; the registration and its scopes were stored, but the switched-off tools were not: {error}',
        {
          component: 'api/admin/connectors/powerbi',
          ...who(access),
          connector: CONNECTOR_LABEL,
          disabledTools,
          disabled: disabledTools.join(', ') || 'no tools',
          error: saved.err.message ?? saved.err.type,
        }
      );
      return NextResponse.json(
        { error: 'The registration was saved, but which tools are off was not. Save again.' },
        { status: 500 }
      );
    }
    // Org-wide: every cached catalog may now be wrong about which tools register.
    invalidateToolCatalogCache();
  }
  return NextResponse.json({ connector: POWERBI_CONNECTOR, configured: true, enabled, scopes });
}
