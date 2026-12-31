/**
 * The connectors as the admin console configures them: one definition per
 * connector_configs row (configKey), binding the catalog's metadata to the
 * form that edits that row.
 *
 * This is the only module that imports the forms. `lib/connector-catalog.ts`
 * stays pure data so chat, agents and usage can import it anywhere; this
 * file is what the admin (server) pages import, and it grows by one entry
 * in `FORMS` when a connector gains a form. The forms are client
 * components; the definitions themselves are server data, so there is no
 * 'use client' here — that directive would turn the array into a client
 * reference the page could not iterate. A definition with no form is a
 * connector Renkei provides without credentials (cards, agents, the
 * sandbox…) or one configured elsewhere (file shares, Mirth and ADManager
 * Plus instances are registered one at a time on their own pages).
 *
 * User cards are deliberately NOT bound here: they are suite cards with
 * server-built props, wired by `suite` in `(app)/preferences/connectors/page.tsx`.
 * Binding them by reference would be a fiction the page could not use.
 */

import type { ComponentType } from 'react';
import { CONNECTOR_CATALOG, type ConnectorEntry } from '@/lib/connector-catalog';
import {
  AtlassianForm,
  AtlassianJsmForm,
  AtlassianConfluenceForm,
  AtlassianBitbucketForm,
  AtlassianAdminForm,
} from '@/app/(app)/admin/connectors/forms/atlassian-forms';
import { GitHubForm } from '@/app/(app)/admin/connectors/forms/github-form';
import {
  SalesforceAdminForm,
  SalesforceForm,
} from '@/app/(app)/admin/connectors/forms/salesforce-form';
import { WebexUserForm } from '@/app/(app)/admin/connectors/forms/webex-user-form';
import { WebexBotForm } from '@/app/(app)/admin/connectors/forms/webex-bot-form';
import { MicrosoftForm } from '@/app/(app)/admin/connectors/forms/microsoft-form';
import { EntraDeveloperForm } from '@/app/(app)/admin/connectors/forms/entra-developer-form';
import { FabricForm } from '@/app/(app)/admin/connectors/forms/fabric-form';
import { PowerBiForm } from '@/app/(app)/admin/connectors/forms/powerbi-form';
import { ZoomForm } from '@/app/(app)/admin/connectors/forms/zoom-form';
import { OnBaseForm } from '@/app/(app)/admin/connectors/forms/onbase-form';
import { OnBaseAdminForm } from '@/app/(app)/admin/connectors/forms/onbase-admin-form';
import { MistralOcrForm } from '@/app/(app)/admin/connectors/forms/mistral-ocr-form';
import { EmbeddingsForm } from '@/app/(app)/admin/connectors/forms/embeddings-form';
import { WebSearchForm } from '@/app/(app)/admin/connectors/forms/web-search-form';
import { VoiceForm } from '@/app/(app)/admin/connectors/forms/voice-form';

/** Every admin form takes the same props, so the detail page can render any. */
export interface AdminFormProps {
  origin: string | null;
}

export interface ConnectorDefinition {
  /** The connector_configs row — and the admin URL segment. */
  configKey: string;
  /** What the admin list calls it; a multi-product config gets a suite name. */
  label: string;
  /** The catalog entries this config provisions (Outlook, SharePoint and OneDrive for 'microsoft'). */
  entries: ConnectorEntry[];
  /** The form editing this config's credentials and settings, when it has any. */
  adminForm?: ComponentType<AdminFormProps>;
  /** Where the connector is really managed, when not on its own page here. */
  manageHref?: () => string;
}

/** The forms, by the configKey whose row they edit. Add a form here and it has a page. */
const FORMS: Record<string, ComponentType<AdminFormProps>> = {
  atlassian: AtlassianForm,
  'atlassian-jsm': AtlassianJsmForm,
  'atlassian-confluence': AtlassianConfluenceForm,
  'atlassian-bitbucket': AtlassianBitbucketForm,
  'atlassian-admin': AtlassianAdminForm,
  github: GitHubForm,
  salesforce: SalesforceForm,
  'salesforce-admin': SalesforceAdminForm,
  'webex-user': WebexUserForm,
  'webex-bot': WebexBotForm,
  microsoft: MicrosoftForm,
  'entra-developer': EntraDeveloperForm,
  fabric: FabricForm,
  powerbi: PowerBiForm,
  zoom: ZoomForm,
  onbase: OnBaseForm,
  'onbase-admin': OnBaseAdminForm,
  'mistral-ocr': MistralOcrForm,
  embeddings: EmbeddingsForm,
  'web-search': WebSearchForm,
  voice: VoiceForm,
};

/** Labels for a config row that provisions several products. */
const CONFIG_LABELS: Record<string, string> = {
  microsoft: 'Microsoft 365',
};

const MANAGE_ELSEWHERE: Record<string, () => string> = {
  fileshares: () => '/admin/file-shares',
  mirth: () => '/admin/mirth',
  admanager: () => '/admin/admanager',
  mcp: () => '/admin/mcp',
};

function build(): ConnectorDefinition[] {
  const byConfig = new Map<string, ConnectorEntry[]>();
  for (const entry of CONNECTOR_CATALOG) {
    const list = byConfig.get(entry.configKey) ?? [];
    list.push(entry);
    byConfig.set(entry.configKey, list);
  }
  return [...byConfig.entries()].map(([configKey, entries]) => ({
    configKey,
    label: CONFIG_LABELS[configKey] ?? entries[0].label,
    entries,
    adminForm: FORMS[configKey],
    manageHref: MANAGE_ELSEWHERE[configKey],
  }));
}

/** One per configKey, in catalog order. */
export const CONNECTOR_DEFINITIONS: ConnectorDefinition[] = build();

export function definitionFor(configKey: string): ConnectorDefinition | undefined {
  return CONNECTOR_DEFINITIONS.find((definition) => definition.configKey === configKey);
}

/** The config keys that have a form — the ones with something to configure. */
export const CONFIGURABLE_KEYS: readonly string[] = Object.keys(FORMS);
