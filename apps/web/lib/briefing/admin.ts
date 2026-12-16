/**
 * why: one read for the admin Briefings page and for the route's answer,
 * so the screen always redraws from what is stored.
 */

import { CONNECTOR_SUMMARIES } from '@renkei/briefing';
import { getOrgSettings } from '@renkei/settings';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';

export interface BriefingAdminConnector {
  key: string;
  /**
   * why: the connector as the catalog names it, because this page is the
   * operator's and names products.
   */
  name: string;
  /** example: what a person would call what it holds, "mail and calendar". */
  holds: string;
  allowed: boolean;
  /** invariant: the organization's own words, or null while the built-in ones stand. */
  lookFor: string | null;
  builtInLookFor: string;
}

export interface BriefingAdminView {
  enabled: boolean;
  connectors: BriefingAdminConnector[];
}

export async function readBriefingAdminView(): Promise<BriefingAdminView | null> {
  const settings = await getOrgSettings();
  if (!settings.ok) return null;
  const rules = settings.val.briefingConnectors;
  const connectors = Object.entries(CONNECTOR_SUMMARIES)
    .map(([key, summary]) => ({
      key,
      name: CONNECTOR_CATALOG.find((entry) => entry.capabilityKey === key)?.label ?? key,
      holds: summary.label,
      allowed: rules[key]?.allowed ?? true,
      lookFor: rules[key]?.lookFor ?? null,
      builtInLookFor: summary.lookFor,
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  return { enabled: settings.val.briefingEnabled, connectors };
}
