/**
 * What the admin Briefings page shows an operator: whether anyone gets a
 * briefing, and for each connector that offers a summary, whether the
 * organization lets briefings read it and what its digest is told to look
 * for (the organization's words, beside the built-in ones they replace).
 * One read for the page and for the route's answer, so the screen always
 * redraws from what is stored.
 */

import { CONNECTOR_SUMMARIES } from '@renkei/briefing';
import { getOrgSettings } from '@renkei/settings';
import { listChatModels } from '@/lib/chat/models';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';

export interface BriefingAdminConnector {
  key: string;
  /** The connector as the catalog names it: this page is the operator's, and names products. */
  name: string;
  /** What a person would call what it holds: "mail and calendar". */
  holds: string;
  allowed: boolean;
  /** The organization's own words for what to look for, or null while the built-in ones stand. */
  lookFor: string | null;
  builtInLookFor: string;
}

export interface BriefingAdminView {
  enabled: boolean;
  /** The model briefings are written with, or null for the organization's default. */
  modelId: string | null;
  /** The models there are to pick from, the default first. */
  models: { id: string; label: string; isDefault: boolean }[];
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
  const models = (await listChatModels()).map(({ id, label, isDefault }) => ({
    id,
    label,
    isDefault,
  }));
  // One since removed or turned off is the default again, as the worker takes it.
  const picked = models.find((model) => model.id === settings.val.briefingModelId);
  return { enabled: settings.val.briefingEnabled, modelId: picked?.id ?? null, models, connectors };
}
