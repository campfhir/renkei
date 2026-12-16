/**
 * invariant: keyed by `provider_grants.provider` (grantProvider), not by the
 * connector catalog's config or capability keys. Pure data, client-safe.
 *
 * why: 'microsoft' is one grant that powers Outlook, SharePoint, OneDrive,
 * Teams and OneNote, so its label says the platform rather than picking
 * one product.
 */

export const GRANT_PROVIDER_LABELS: Record<string, string> = {
  atlassian: 'Jira',
  'atlassian-jsm': 'Jira Service Management',
  'atlassian-confluence': 'Confluence',
  'atlassian-bitbucket': 'Bitbucket',
  'atlassian-admin': 'Jira Administration',
  microsoft: 'Microsoft 365',
  'entra-developer': 'Entra Developer',
  fabric: 'Microsoft Fabric',
  powerbi: 'Power BI',
  webex: 'WebEx',
  zoom: 'Zoom',
  onbase: 'OnBase',
  'onbase-admin': 'OnBase Administration',
  salesforce: 'Salesforce',
};

export function grantProviderLabel(provider: string): string {
  return GRANT_PROVIDER_LABELS[provider] ?? provider;
}
