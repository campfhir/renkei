/**
 * What each registration's setup page knows about its scopes, by its
 * connector_configs key: the capability boxes its form ticks, the scopes
 * always asked, and where a connector's tools want headings of their own.
 * tool-setup-specs.test.ts runs every one against the real tools: each
 * tool's boxes cover what its registration gate checks.
 */

import {
  ATLASSIAN_ADMIN_SCOPE_GROUPS,
  ATLASSIAN_ADMIN_SCOPE_OPTIONS,
  ATLASSIAN_BITBUCKET_SCOPE_GROUPS,
  ATLASSIAN_BITBUCKET_SCOPE_OPTIONS,
  ATLASSIAN_CONFLUENCE_SCOPE_GROUPS,
  ATLASSIAN_CONFLUENCE_SCOPE_OPTIONS,
  ATLASSIAN_JSM_SCOPE_GROUPS,
  ATLASSIAN_JSM_SCOPE_OPTIONS,
  ATLASSIAN_REQUIRED_SCOPES,
  ATLASSIAN_SCOPE_GROUPS,
  ATLASSIAN_SCOPE_OPTIONS,
  BITBUCKET_REQUIRED_SCOPES,
} from '@/lib/atlassian-scopes';
import {
  ENTRA_DEVELOPER_REQUIRED_SCOPES,
  ENTRA_DEVELOPER_SCOPE_GROUPS,
  ENTRA_DEVELOPER_SCOPE_OPTIONS,
} from '@/lib/entra-developer-scopes';
import {
  FABRIC_REQUIRED_SCOPES,
  FABRIC_SCOPE_GROUPS,
  FABRIC_SCOPE_OPTIONS,
  shortFabricScope,
} from '@/lib/fabric-scopes';
import { GITHUB_SCOPE_GROUPS, GITHUB_SCOPE_OPTIONS } from '@/lib/github-scopes';
import {
  MICROSOFT_REQUIRED_SCOPES,
  MICROSOFT_SCOPE_GROUPS,
  MICROSOFT_SCOPE_OPTIONS,
} from '@/lib/microsoft-scopes';
import {
  POWERBI_REQUIRED_SCOPES,
  POWERBI_SCOPE_GROUPS,
  POWERBI_SCOPE_OPTIONS,
  shortPowerBiScope,
} from '@/lib/powerbi-scopes';
import { POWERBI_GROUP_FLAGS, POWERBI_SCOPE_NOTES, powerbiToolGroup } from '@/lib/powerbi-tools';
import {
  SALESFORCE_ADMIN_SCOPE_GROUPS,
  SALESFORCE_ADMIN_SCOPE_OPTIONS,
} from '@/lib/salesforce-admin-scopes';
import { SALESFORCE_SCOPE_GROUPS, SALESFORCE_SCOPE_OPTIONS } from '@/lib/salesforce-scopes';
import {
  WEBEX_REQUIRED_SCOPES,
  WEBEX_SCOPE_GROUPS,
  WEBEX_USER_SCOPE_OPTIONS,
} from '@/lib/webex-scopes';
import { ZOOM_REQUIRED_SCOPES, ZOOM_SCOPE_GROUPS, ZOOM_SCOPE_OPTIONS } from '@/lib/zoom-scopes';
import type { ToolSetupSpec } from './tool-setup.model';

export const TOOL_SETUP_SPECS = {
  atlassian: {
    options: ATLASSIAN_SCOPE_OPTIONS,
    groups: ATLASSIAN_SCOPE_GROUPS,
    alwaysScopes: ATLASSIAN_REQUIRED_SCOPES,
  },
  'atlassian-jsm': {
    options: ATLASSIAN_JSM_SCOPE_OPTIONS,
    groups: ATLASSIAN_JSM_SCOPE_GROUPS,
    alwaysScopes: ATLASSIAN_REQUIRED_SCOPES,
  },
  'atlassian-confluence': {
    options: ATLASSIAN_CONFLUENCE_SCOPE_OPTIONS,
    groups: ATLASSIAN_CONFLUENCE_SCOPE_GROUPS,
    alwaysScopes: ATLASSIAN_REQUIRED_SCOPES,
  },
  'atlassian-admin': {
    options: ATLASSIAN_ADMIN_SCOPE_OPTIONS,
    groups: ATLASSIAN_ADMIN_SCOPE_GROUPS,
    alwaysScopes: ATLASSIAN_REQUIRED_SCOPES,
  },
  'atlassian-bitbucket': {
    options: ATLASSIAN_BITBUCKET_SCOPE_OPTIONS,
    groups: ATLASSIAN_BITBUCKET_SCOPE_GROUPS,
    alwaysScopes: BITBUCKET_REQUIRED_SCOPES,
  },
  'entra-developer': {
    options: ENTRA_DEVELOPER_SCOPE_OPTIONS,
    groups: ENTRA_DEVELOPER_SCOPE_GROUPS,
    alwaysScopes: ENTRA_DEVELOPER_REQUIRED_SCOPES,
    where: 'in Entra, under Microsoft Graph',
  },
  fabric: {
    options: FABRIC_SCOPE_OPTIONS,
    groups: FABRIC_SCOPE_GROUPS,
    alwaysScopes: FABRIC_REQUIRED_SCOPES,
    short: shortFabricScope,
    where: 'in Entra, under Microsoft Fabric',
  },
  github: {
    options: GITHUB_SCOPE_OPTIONS,
    groups: GITHUB_SCOPE_GROUPS,
    alwaysScopes: [],
  },
  microsoft: {
    options: MICROSOFT_SCOPE_OPTIONS,
    groups: MICROSOFT_SCOPE_GROUPS,
    alwaysScopes: MICROSOFT_REQUIRED_SCOPES,
    where: 'in Entra, under Microsoft Graph',
  },
  powerbi: {
    options: POWERBI_SCOPE_OPTIONS,
    groups: POWERBI_SCOPE_GROUPS,
    alwaysScopes: POWERBI_REQUIRED_SCOPES,
    short: shortPowerBiScope,
    where: 'in Entra, under Power BI Service',
    notes: POWERBI_SCOPE_NOTES,
    groupOf: powerbiToolGroup,
    flags: POWERBI_GROUP_FLAGS,
  },
  salesforce: {
    options: SALESFORCE_SCOPE_OPTIONS,
    groups: SALESFORCE_SCOPE_GROUPS,
    alwaysScopes: [],
    boxesOnly: true,
  },
  'salesforce-admin': {
    options: SALESFORCE_ADMIN_SCOPE_OPTIONS,
    groups: SALESFORCE_ADMIN_SCOPE_GROUPS,
    alwaysScopes: [],
    boxesOnly: true,
  },
  'webex-user': {
    options: WEBEX_USER_SCOPE_OPTIONS,
    groups: WEBEX_SCOPE_GROUPS,
    alwaysScopes: WEBEX_REQUIRED_SCOPES,
  },
  zoom: {
    options: ZOOM_SCOPE_OPTIONS,
    groups: ZOOM_SCOPE_GROUPS,
    alwaysScopes: ZOOM_REQUIRED_SCOPES,
  },
} satisfies Record<string, ToolSetupSpec>;

export type ToolSetupKey = keyof typeof TOOL_SETUP_SPECS;
