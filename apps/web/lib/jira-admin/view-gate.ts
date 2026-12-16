import { getOrgSettings } from '@renkei/settings';
import { resolveAudience } from '@/lib/connectors/audience';
import { resolveConnectorAvailability } from '@/lib/mcp-tools/registry';
import { JIRA_ADMIN_MCP_CONNECTOR } from '@/lib/mcp-tools/jira-admin';

export type Gate = { ok: true } | { ok: false; reason: string };

/**
 * security: who may see Jira Administration's own records (the org's space
 * templates) is decided by the connector's off switch, its audience and a
 * connected grant, as they decide whether its tools register.
 *
 * why: read-only mode does not gate it, since looking changes nothing.
 */
export async function viewGate(subject: string): Promise<Gate> {
  const settingsResult = await getOrgSettings();
  if (!settingsResult.ok)
    return { ok: false, reason: 'Could not read your organization’s settings.' };
  if (settingsResult.val.disabledConnectors.includes(JIRA_ADMIN_MCP_CONNECTOR)) {
    return { ok: false, reason: 'Jira Administration is switched off for your organization.' };
  }
  const [availability, audience] = await Promise.all([
    resolveConnectorAvailability(subject),
    resolveAudience(subject),
  ]);
  if (
    audience.restrictedConnectors.includes(JIRA_ADMIN_MCP_CONNECTOR) &&
    !audience.allowedConnectors.includes(JIRA_ADMIN_MCP_CONNECTOR)
  ) {
    return {
      ok: false,
      reason:
        'Your organization limits Jira Administration to certain people, and you are not one.',
    };
  }
  if (!availability.jiraAdminAvailable) {
    return {
      ok: false,
      reason: 'Jira Administration is not connected. Connect it on the Connectors page first.',
    };
  }
  return { ok: true };
}
