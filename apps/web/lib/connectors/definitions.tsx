/**
 * invariant: one definition per connector_configs row (configKey), binding the
 * catalog's metadata to the form that edits that row. This is the only module
 * that imports the forms. `lib/connector-catalog.ts` stays pure data so chat,
 * agents and usage can import it anywhere.
 *
 * why: the forms are client components, but the definitions themselves are
 * server data, so there is no 'use client' here. That directive would turn the
 * array into a client reference the page could not iterate.
 *
 * invariant: a definition with no form is a connector Renkei provides without
 * credentials (cards, agents, the sandbox…) or one configured elsewhere (file
 * shares, Mirth and ADManager Plus instances are registered one at a time on
 * their own pages).
 *
 * why: user cards are deliberately NOT bound here. They are suite cards with
 * server-built props, wired by `suite` in `(app)/connectors/page.tsx`. Binding
 * them by reference would be a fiction the page could not use.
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

/**
 * why: every admin form takes the same props, so the detail page can render
 * any.
 */
export interface AdminFormProps {
  origin: string | null;
}

export interface ConnectorDefinition {
  /** invariant: the connector_configs row, and also the admin URL segment. */
  configKey: string;
  /**
   * invariant: what the admin list calls it. A multi-product config gets a
   * suite name.
   */
  label: string;
  /** example: Outlook, SharePoint and OneDrive for 'microsoft'. */
  entries: ConnectorEntry[];
  /** invariant: absent when the config has no credentials or settings to edit. */
  adminForm?: ComponentType<AdminFormProps>;
  /**
   * invariant: where the connector is really managed, when not on its own page
   * here.
   */
  manageHref?: () => string;
}

/**
 * invariant: keyed by the configKey whose row the form edits. A form added here
 * has a page.
 */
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

/** invariant: one per configKey, in catalog order. */
export const CONNECTOR_DEFINITIONS: ConnectorDefinition[] = build();

export function definitionFor(configKey: string): ConnectorDefinition | undefined {
  return CONNECTOR_DEFINITIONS.find((definition) => definition.configKey === configKey);
}

export const CONFIGURABLE_KEYS: readonly string[] = Object.keys(FORMS);
