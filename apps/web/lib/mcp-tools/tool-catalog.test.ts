/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * Enumerating a caller's tools.
 *
 * The page's whole claim is "these are the tools you have", so the properties
 * worth pinning are the ones that would make that claim false: a connector the
 * caller has not connected must not appear, scopes must narrow the list the
 * same way they narrow the real server, org read-only must remove mutating
 * tools, and enumeration must not reach the network — a page render is not
 * allowed to transact with anyone's provider.
 */

const fetchSpy = jest.fn();

// Kysely 0.29 ships ESM only, with no CJS build to map to, and app modules
// pulled in by registration import `sql` at module scope. Registration never
// builds a query — only handlers do — so a stub is enough to let the real
// registration code load.
jest.mock('kysely', () => ({
  sql: Object.assign(() => ({ as: () => ({}) }), {
    raw: () => ({}),
    join: () => ({}),
    ref: () => ({}),
    lit: () => ({}),
  }),
}));

jest.mock('@/lib/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  },
  secure: (value: unknown) => value,
}));

interface GrantRow {
  requested_scopes: string[];
  granted_scopes: string[] | null;
}

let grants: Record<string, GrantRow | undefined> = {};
let embeddingProvider: string | null = null;
/** Whether an admin has switched on the org-wide web-search connector. */
let webSearchProvisioned = false;
let readOnly = false;
let disabledConnectors: string[] = [];
/** The caller's file-share exposure rows, as the data store returns them (snake_case here). */
let fileshareConnections: Array<{ tool_access: string; allow_delete: boolean }> = [];

jest.mock('@renkei/db', () => ({
  // File shares are connection rows in Renkei's own table, not
  // provider_grants — availability is the exposure aggregate the data
  // store answers.
  getDataStore: () => ({
    // The organization holds no accounts here: every connection is the caller's own.
    organizationAccounts: { listForProduct: async () => [] },
    // The caller's grants, as the data store answers them: one per provider.
    providerGrants: {
      listForSubject: async (subject: string, options: { provider?: string } = {}) => {
        const row = grants[options.provider ?? ''];
        return row
          ? [
              {
                provider: options.provider ?? '',
                accountId: 'acct-1',
                subject,
                displayName: 'acct-1',
                requestedScopes: row.requested_scopes,
                grantedScopes: row.granted_scopes,
                metadata: {},
              },
            ]
          : [];
      },
    },
    fileShares: {
      connectionExposures: async () =>
        fileshareConnections.map((row) => ({
          toolAccess: row.tool_access,
          allowDelete: row.allow_delete,
        })),
    },
  }),
}));

jest.mock('@renkei/settings', () => ({
  getOrgSettings: async () => ({
    ok: true,
    val: {
      readOnly,
      disabledConnectors,
      maxJqlResults: 50,
      maxAttachmentBytes: 1_000_000,
    },
  }),
}));

// Stubbed rather than requireActual'd: the real module reaches kysely, whose
// published build is ESM and unparseable under this jest config. Only the
// functions registration touches are needed — handlers never run here.
jest.mock('@renkei/knowledge', () => ({
  resolveEmbeddingProvider: async () => embeddingProvider,
  searchKnowledge: jest.fn(),
  listRecentKnowledge: jest.fn(),
}));

// Only the availability probe is stubbed: registration itself is the real
// module, so the test sees the tool the way a caller would. The real probe
// reads connector_configs through the encryption key, which this suite has
// no business supplying.
jest.mock('@/lib/mcp-tools/web-search', () => ({
  ...jest.requireActual('@/lib/mcp-tools/web-search'),
  webSearchConfigured: async () => webSearchProvisioned,
}));

import { listAvailableTools, invalidateToolCatalogCache } from './tool-catalog';
import { PREVIEW_EXEMPT_CONNECTORS, previewTwinOf } from './act-preview';

// Granular scopes, not the classic `read:jira-work` pair: the Jira tools gate
// on the granular catalog, so classic scopes would register nothing and the
// fixture would be quietly testing an empty list.
const ATLASSIAN_GRANT: GrantRow = {
  requested_scopes: [
    'read:issue:jira',
    'write:issue:jira',
    'read:user:jira',
    'read:board-scope:jira-software',
  ],
  granted_scopes: null,
};

beforeEach(() => {
  grants = { atlassian: ATLASSIAN_GRANT };
  embeddingProvider = null;
  webSearchProvisioned = false;
  readOnly = false;
  disabledConnectors = [];
  fileshareConnections = [];
  fetchSpy.mockReset();
  global.fetch = fetchSpy as unknown as typeof fetch;
  // Every test below reuses the same subject with different mocked
  // state, so a cached result from the previous test must not leak in.
  invalidateToolCatalogCache();
});

const namesOf = (tools: { name: string }[]) => tools.map((tool) => tool.name);

describe('listAvailableTools', () => {
  it('omits Jira tools — but not other connectors — when Jira is not connected', async () => {
    // The scope gate registers no Jira/JSM tools for an empty scope set, and
    // Outlook's availability is its own question. The old behavior returned
    // [] outright, which would leave the agent builder claiming a Microsoft-
    // only caller has no tools at all.
    grants = {
      microsoft: { requested_scopes: ['Mail.Read', 'Mail.Send'], granted_scopes: null },
    };
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools.some((name) => name.startsWith('jira_'))).toBe(false);
    expect(tools.some((name) => name.startsWith('outlook_'))).toBe(true);
  });

  it('lists the Jira tools for a connected caller', async () => {
    const tools = await listAvailableTools('subject-1');
    expect(namesOf(tools)).toContain('jira_search_issues');
    expect(namesOf(tools)).toContain('whoami');
  });

  it('never calls out to a provider while enumerating', async () => {
    // Rendering a page must not transact with anyone's Jira, Graph or Zoom.
    await listAvailableTools('subject-1');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('omits connectors the caller has not connected', async () => {
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools.some((name) => name.startsWith('outlook_'))).toBe(false);
    expect(tools.some((name) => name.startsWith('zoom_'))).toBe(false);
    expect(tools.some((name) => name.startsWith('confluence_'))).toBe(false);
    expect(tools.some((name) => name.startsWith('bitbucket_'))).toBe(false);
    expect(tools.some((name) => name.startsWith('jira_admin_'))).toBe(false);
  });

  it('includes Jira Administration on its own grant, narrowed by its classic scopes', async () => {
    // The fifth Atlassian app: a separate grant from Jira's, carrying classic
    // scopes. Without manage:jira-configuration, the tools that read field
    // contexts and space schemes cannot register — they could only 401.
    grants = {
      atlassian: ATLASSIAN_GRANT,
      'atlassian-admin': {
        requested_scopes: ['read:jira-user', 'read:jira-work', 'offline_access'],
        granted_scopes: ['read:jira-user', 'read:jira-work'],
      },
    };
    let tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('jira_admin_check_access');
    expect(tools).toContain('jira_admin_list_fields');
    expect(tools).toContain('jira_admin_list_plans');
    expect(tools).not.toContain('jira_admin_get_field');
    expect(tools).not.toContain('jira_admin_get_space_configuration');

    grants = {
      atlassian: ATLASSIAN_GRANT,
      'atlassian-admin': {
        requested_scopes: ['read:jira-user', 'read:jira-work', 'manage:jira-configuration'],
        granted_scopes: ['read:jira-user', 'read:jira-work', 'manage:jira-configuration'],
      },
    };
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('jira_admin_get_field');
    expect(tools).toContain('jira_admin_get_space_configuration');
    expect(tools).toContain('jira_admin_propose_option_changes');
    expect(tools).toContain('jira_admin_list_changes');
    expect(tools).toContain('jira_admin_save_space_template');
    expect(tools).toContain('jira_admin_compare_space_to_template');
    expect(tools).toContain('jira_admin_propose_space');
  });

  it('offers request types in Jira Administration only when the JSM grant carries the box too', async () => {
    // The create call is documented under a granular JSM scope only, so the
    // tool is a Jira Administration one that writes on the JSM grant: it
    // needs both connected, and the JSM one with "Set up request types".
    const admin = {
      requested_scopes: ['read:jira-user', 'read:jira-work', 'manage:jira-configuration'],
      granted_scopes: ['read:jira-user', 'read:jira-work', 'manage:jira-configuration'],
    };
    grants = { atlassian: ATLASSIAN_GRANT, 'atlassian-admin': admin };
    let tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('jira_admin_propose_work_type');
    expect(tools).not.toContain('jira_admin_propose_request_type');

    grants = {
      atlassian: ATLASSIAN_GRANT,
      'atlassian-admin': admin,
      'atlassian-jsm': {
        requested_scopes: ['read:request:jira-service-management'],
        granted_scopes: ['read:request:jira-service-management'],
      },
    };
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).not.toContain('jira_admin_propose_request_type');

    const withBox = [
      'read:request:jira-service-management',
      'read:servicedesk:jira-service-management',
      'read:requesttype:jira-service-management',
      'write:requesttype:jira-service-management',
    ];
    grants = {
      atlassian: ATLASSIAN_GRANT,
      'atlassian-admin': admin,
      'atlassian-jsm': { requested_scopes: withBox, granted_scopes: withBox },
    };
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('jira_admin_propose_request_type');

    // And never without Jira Administration, whatever the JSM grant holds.
    grants = {
      atlassian: ATLASSIAN_GRANT,
      'atlassian-jsm': { requested_scopes: withBox, granted_scopes: withBox },
    };
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).not.toContain('jira_admin_propose_request_type');
  });

  it('offers automation rules only once the Atlassian API token grant sits beside the admin one', async () => {
    const admin = {
      requested_scopes: ['read:jira-user', 'read:jira-work', 'manage:jira-configuration'],
      granted_scopes: ['read:jira-user', 'read:jira-work', 'manage:jira-configuration'],
    };
    grants = { atlassian: ATLASSIAN_GRANT, 'atlassian-admin': admin };
    let tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).not.toContain('jira_admin_list_automation_rules');

    grants = {
      atlassian: ATLASSIAN_GRANT,
      'atlassian-admin': admin,
      'atlassian-admin-token': { requested_scopes: [], granted_scopes: null },
    };
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('jira_admin_list_automation_rules');
    expect(tools).toContain('jira_admin_propose_automation_rule');

    // A token without the admin grant is nothing: it rides that connector.
    grants = {
      atlassian: ATLASSIAN_GRANT,
      'atlassian-admin-token': { requested_scopes: [], granted_scopes: null },
    };
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).not.toContain('jira_admin_list_automation_rules');
  });

  it('hides Jira admin proposals in read-only mode, since applying one would be refused', async () => {
    // A proposal changes nothing in Jira, but it is the first half of a
    // write — an Act tool — and the apply route refuses read-only orgs.
    grants = {
      atlassian: ATLASSIAN_GRANT,
      'atlassian-admin': {
        requested_scopes: ['read:jira-user', 'read:jira-work', 'manage:jira-configuration'],
        granted_scopes: ['read:jira-user', 'read:jira-work', 'manage:jira-configuration'],
      },
    };
    readOnly = true;
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).not.toContain('jira_admin_propose_option_changes');
    expect(tools).not.toContain('jira_admin_propose_space');
    expect(tools).not.toContain('jira_admin_save_space_template');
    expect(tools).not.toContain('jira_admin_delete_space_template');
    expect(tools).toContain('jira_admin_list_changes');
    expect(tools).toContain('jira_admin_list_space_templates');
    expect(tools).toContain('jira_admin_compare_space_to_template');
    expect(tools).toContain('jira_admin_get_field');
  });

  it('switches Jira Administration off on its own key, leaving Jira as it was', async () => {
    grants = {
      atlassian: ATLASSIAN_GRANT,
      'atlassian-admin': {
        requested_scopes: ['read:jira-user', 'read:jira-work', 'manage:jira-configuration'],
        granted_scopes: null,
      },
    };
    disabledConnectors = ['jira-admin'];
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools.some((name) => name.startsWith('jira_admin_'))).toBe(false);
    expect(tools).toContain('jira_search_issues');
  });

  it('includes Entra Developer only on its own grant, narrowed to its scopes, apart from Microsoft 365', async () => {
    // A Microsoft 365 grant alone brings Outlook, never entra_: the second
    // Entra app registration is a separate connection.
    grants = {
      atlassian: ATLASSIAN_GRANT,
      microsoft: {
        requested_scopes: ['Mail.Read', 'offline_access'],
        granted_scopes: ['Mail.Read', 'offline_access'],
      },
    };
    let tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('outlook_list_messages');
    expect(tools.some((name) => name.startsWith('entra_'))).toBe(false);

    // A read-only Entra Developer grant registers the reads and none of
    // the preview/confirm writes.
    grants = {
      atlassian: ATLASSIAN_GRANT,
      'entra-developer': {
        requested_scopes: ['Application.Read.All', 'User.Read', 'offline_access'],
        granted_scopes: ['Application.Read.All', 'User.Read'],
      },
    };
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('entra_check_access');
    expect(tools).toContain('entra_get_application');
    expect(tools).not.toContain('entra_create_application_preview');
    expect(tools).not.toContain('entra_assign_app_role_preview');
    // And no Microsoft 365 grant means no Outlook.
    expect(tools).not.toContain('outlook_list_messages');

    grants = {
      atlassian: ATLASSIAN_GRANT,
      'entra-developer': {
        requested_scopes: [
          'Application.Read.All',
          'Application.ReadWrite.All',
          'AppRoleAssignment.ReadWrite.All',
        ],
        granted_scopes: [
          'Application.Read.All',
          'Application.ReadWrite.All',
          'AppRoleAssignment.ReadWrite.All',
        ],
      },
    };
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('entra_create_application_preview');
    expect(tools).toContain('entra_assign_app_role_preview');
    // The confirm half is app-only, but it is still a registered tool.
    expect(tools).toContain('entra_assign_app_role_confirm');
  });

  it('hides Entra Developer writes in read-only mode and switches it off on its own key', async () => {
    grants = {
      atlassian: ATLASSIAN_GRANT,
      'entra-developer': {
        requested_scopes: ['Application.Read.All', 'Application.ReadWrite.All'],
        granted_scopes: null,
      },
    };
    readOnly = true;
    let tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('entra_get_application');
    expect(tools).not.toContain('entra_create_application_preview');
    expect(tools).not.toContain('entra_create_application_confirm');

    readOnly = false;
    disabledConnectors = ['entra-developer'];
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools.some((name) => name.startsWith('entra_'))).toBe(false);
    expect(tools).toContain('jira_search_issues');
  });

  it('includes Salesforce on its own grant, narrowed to the capabilities the person chose', async () => {
    // An opaque token: granted is null, and requested is the narrowing.
    grants = {
      atlassian: ATLASSIAN_GRANT,
      salesforce: { requested_scopes: ['sf-records-read', 'sf-reports'], granted_scopes: null },
    };
    let tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('salesforce_get_record');
    expect(tools).toContain('salesforce_run_report');
    expect(tools).not.toContain('salesforce_update_record');
    expect(tools).not.toContain('salesforce_delete_records_preview');

    grants = {
      atlassian: ATLASSIAN_GRANT,
      salesforce: {
        requested_scopes: ['sf-records-read', 'sf-records-write', 'sf-records-delete'],
        granted_scopes: null,
      },
    };
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('salesforce_update_record');
    expect(tools).toContain('salesforce_delete_records_preview');
    expect(tools).not.toContain('salesforce_change_owner_preview');

    // Read-only mode keeps the reads; the org switch takes all of it away.
    readOnly = true;
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('salesforce_query');
    expect(tools).not.toContain('salesforce_update_record');
    readOnly = false;
    disabledConnectors = ['salesforce'];
    invalidateToolCatalogCache('subject-1');
    tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools.some((name) => name.startsWith('salesforce_'))).toBe(false);
  });

  it('includes Bitbucket once its grant exists, narrowed to requested ∩ granted', async () => {
    // The Zoom arrangement: the token always carries the consumer's full
    // scope set, so the user's narrowing lives in requested_scopes and the
    // intersection is what registers. Here the user kept repository reads
    // and pull requests but dropped the write and pipeline bundles.
    grants = {
      atlassian: ATLASSIAN_GRANT,
      'atlassian-bitbucket': {
        requested_scopes: ['account', 'repository', 'project', 'pullrequest'],
        granted_scopes: [
          'account',
          'repository',
          'repository:write',
          'project',
          'pullrequest',
          'pullrequest:write',
          'pipeline',
          'pipeline:write',
        ],
      },
    };
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('bitbucket_list_repositories');
    expect(tools).toContain('bitbucket_list_pull_requests');
    expect(tools.some((name) => name.startsWith('bitbucket_'))).toBe(true);
    // Dropped bundles register nothing, whatever the token carries.
    expect(tools).not.toContain('bitbucket_create_branch');
    expect(tools).not.toContain('bitbucket_create_pull_request');
    expect(tools).not.toContain('bitbucket_list_pipelines');
  });

  it('includes Outlook once Microsoft is connected', async () => {
    grants = {
      atlassian: ATLASSIAN_GRANT,
      microsoft: { requested_scopes: ['Mail.Read', 'Mail.Send'], granted_scopes: null },
    };
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools.some((name) => name.startsWith('outlook_'))).toBe(true);
    // Mail scopes alone are not SharePoint, OneDrive, Teams or OneNote — one
    // grant, five namespaces, separated by scope.
    expect(tools.some((name) => name.startsWith('sharepoint_'))).toBe(false);
    expect(tools.some((name) => name.startsWith('onedrive_'))).toBe(false);
    expect(tools.some((name) => name.startsWith('teams_'))).toBe(false);
    expect(tools.some((name) => name.startsWith('onenote_'))).toBe(false);
  });

  it('adds Teams and OneNote on the scopes that back them, each gated per tool', async () => {
    grants = {
      atlassian: ATLASSIAN_GRANT,
      microsoft: {
        requested_scopes: ['Mail.Read', 'Chat.Read', 'Notes.Read'],
        granted_scopes: null,
      },
    };
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('teams_list_chats');
    expect(tools).toContain('onenote_read_page');
    // Read-only grants register no send and no write.
    expect(tools).not.toContain('teams_send_chat_message');
    expect(tools).not.toContain('teams_list_channels');
    expect(tools).not.toContain('onenote_create_page');
    // Not SharePoint or OneDrive either.
    expect(tools.some((name) => name.startsWith('sharepoint_'))).toBe(false);
    expect(tools.some((name) => name.startsWith('onedrive_'))).toBe(false);
  });

  it('adds SharePoint and OneDrive on the scopes that back them', async () => {
    grants = {
      atlassian: ATLASSIAN_GRANT,
      microsoft: {
        requested_scopes: ['Mail.Read', 'Sites.Read.All', 'Files.Read.All'],
        granted_scopes: null,
      },
    };
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools.some((name) => name.startsWith('sharepoint_'))).toBe(true);
    expect(tools.some((name) => name.startsWith('onedrive_'))).toBe(true);
  });

  it('gates the JSM family on the second Atlassian app grant, like the MCP route', async () => {
    // Post-split, the JSM scopes live on the "Renkei JSM" grant, not the main
    // one. A catalog that only reads the main grant silently drops every
    // jsm_* tool from the agent builder while the live server still serves
    // them — the exact drift this module exists to prevent.
    grants = {
      atlassian: ATLASSIAN_GRANT,
      'atlassian-jsm': {
        requested_scopes: [
          'read:request:jira-service-management',
          'write:request:jira-service-management',
        ],
        granted_scopes: null,
      },
    };
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('jsm_list_request_types');
    expect(tools).toContain('jsm_create_request');
  });

  it('omits JSM tools when neither Atlassian grant carries the JSM scopes', async () => {
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools.some((name) => name.startsWith('jsm_'))).toBe(false);
  });

  it('drops mutating tools in org read-only mode', async () => {
    readOnly = true;
    const tools = await listAvailableTools('subject-1');
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.every((tool) => tool.kind === 'read')).toBe(true);
  });

  it('omits every fileshare tool for a caller with no connected share', async () => {
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools.some((name) => name.startsWith('fileshare_'))).toBe(false);
  });

  it('mounts only the read tools for a read-only connection', async () => {
    // No provider_grants involvement: Renkei's own connections table IS
    // the provisioning signal for this connector.
    fileshareConnections = [{ tool_access: 'read', allow_delete: false }];
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('fileshare_list_shares');
    expect(tools).toContain('fileshare_read_file');
    expect(tools).not.toContain('fileshare_request_file_upload');
    expect(tools).not.toContain('fileshare_delete_entry_preview');
  });

  it('write and delete opt-ins mount their tool families', async () => {
    fileshareConnections = [{ tool_access: 'read_write', allow_delete: true }];
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('fileshare_request_file_upload');
    expect(tools).toContain('fileshare_move_entry');
    expect(tools).toContain('fileshare_rename_entry');
    expect(tools).toContain('fileshare_delete_entry_preview');
  });

  it('marks the fileshare delete confirm app-only, like every card button', async () => {
    fileshareConnections = [{ tool_access: 'read_write', allow_delete: true }];
    const tools = await listAvailableTools('subject-1');
    const confirm = tools.find((tool) => tool.name === 'fileshare_delete_entry_confirm');
    expect(confirm?.appOnly).toBe(true);
    const preview = tools.find((tool) => tool.name === 'fileshare_delete_entry_preview');
    expect(preview?.appOnly).toBe(false);
  });

  it("classifies each preview tool's widget as an approval or a display card", async () => {
    const tools = await listAvailableTools('subject-1');
    const widgetKindOf = (name: string) => tools.find((tool) => tool.name === name)?.widgetKind;

    // Confirm/cancel cards — a write awaiting the user's decision.
    expect(widgetKindOf('jira_create_issue_preview')).toBe('approval');
    expect(widgetKindOf('jira_update_issue_preview')).toBe('approval');

    // Read-only results cards — nothing to confirm, same RESULTS_LIST_URI
    // template as any other, but explicitly opted out of 'approval'.
    expect(widgetKindOf('jira_search_issues_preview')).toBe('display');
    expect(widgetKindOf('jira_list_comments_preview')).toBe('display');

    // A tool with no card at all classifies as null, not 'approval' — and
    // a confirm tool (its own card-invoked twin) has no card of its own to
    // classify either, even though `visibility` sits in the same `ui` meta.
    expect(widgetKindOf('jira_search_issues')).toBeNull();
    expect(widgetKindOf('jira_create_issue_confirm')).toBeNull();
  });

  it('gives every act tool a preview — hand-written or generated — so chat never has to offer it plain', async () => {
    grants = {
      atlassian: {
        requested_scopes: [
          'read:issue:jira',
          'write:issue:jira',
          'write:comment:jira',
          'delete:issue:jira',
          'read:user:jira',
        ],
        granted_scopes: null,
      },
      microsoft: {
        requested_scopes: [
          'Mail.Read',
          'Mail.Send',
          'Mail.ReadWrite',
          'Calendars.ReadWrite',
          'Sites.ReadWrite.All',
          'Sites.Manage.All',
          'Files.ReadWrite.All',
        ],
        granted_scopes: null,
      },
    };
    const tools = await listAvailableTools('subject-1');
    const names = new Set(tools.map((tool) => tool.name));
    const unpreviewed = tools
      .filter(
        (tool) =>
          tool.kind === 'act' &&
          !tool.appOnly &&
          !tool.name.endsWith('_preview') &&
          !/_request_\w*upload$/.test(tool.name) &&
          !PREVIEW_EXEMPT_CONNECTORS.includes(tool.connector ?? '') &&
          previewTwinOf(tool.name, names) === null
      )
      .map((tool) => tool.name);
    expect(unpreviewed).toEqual([]);
    // The registration reaches past the hand-written ones: a Jira comment
    // and an Outlook calendar write had no card until now.
    expect(names).toContain('jira_add_comment_preview');
    expect(names).toContain('outlook_create_event_preview');
    // The hand-written ones are kept, not shadowed by a generated twin.
    expect(names).not.toContain('outlook_reply_message_preview');
    expect(names).not.toContain('jira_create_issue_preview_preview');
  });

  it('marks a generated preview with the tool it replaces, and its confirm app-only', async () => {
    const tools = await listAvailableTools('subject-1');
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    expect(byName.get('jira_add_comment_preview')?.previewOf).toBe('jira_add_comment');
    expect(byName.get('jira_add_comment_preview')?.widgetKind).toBe('approval');
    expect(byName.get('jira_add_comment_confirm')?.appOnly).toBe(true);
    // A hand-written preview is not "generated": agents are not told to avoid it.
    expect(byName.get('jira_create_issue_preview')?.previewOf).toBeNull();
    expect(byName.get('jira_add_comment')?.previewOf).toBeNull();
  });

  it('drops the fileshare act tools in org read-only mode, keeps the reads', async () => {
    fileshareConnections = [{ tool_access: 'read_write', allow_delete: true }];
    readOnly = true;
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).toContain('fileshare_list_folder');
    expect(tools.some((name) => name === 'fileshare_request_file_upload')).toBe(false);
    expect(tools.some((name) => name === 'fileshare_create_folder')).toBe(false);
  });

  it('drops the fileshare tools when the org admin switches the connector off', async () => {
    fileshareConnections = [{ tool_access: 'read_write', allow_delete: true }];
    disabledConnectors = ['fileshares'];
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools.some((name) => name.startsWith('fileshare_'))).toBe(false);
  });

  it('drops a connector the org admin has switched off', async () => {
    grants = {
      atlassian: ATLASSIAN_GRANT,
      microsoft: { requested_scopes: ['Mail.Read'], granted_scopes: null },
    };
    disabledConnectors = ['microsoft'];
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools.some((name) => name.startsWith('outlook_'))).toBe(false);
    expect(tools.some((name) => name.startsWith('jira_'))).toBe(true);
  });

  it('withdraws a disabled connector’s summary tools too', async () => {
    // The summary tools all register behind the Jira gate, so a Microsoft
    // provider would otherwise survive its own connector being switched off
    // and keep calling Graph.
    grants = {
      atlassian: ATLASSIAN_GRANT,
      microsoft: { requested_scopes: ['Mail.Read'], granted_scopes: null },
    };
    const enabled = namesOf(await listAvailableTools('subject-1', { fresh: true }));
    expect(enabled).toContain('outlook_mail_summary');

    disabledConnectors = ['microsoft'];
    const disabled = namesOf(await listAvailableTools('subject-1', { fresh: true }));
    expect(disabled).not.toContain('outlook_mail_summary');
    // The orchestrator itself is Jira-gated and stays.
    expect(disabled).toContain('daily_summary');
  });

  it('lists web_search once the org provisions it — even for a caller with nothing linked', async () => {
    // Org-wide, like knowledge: no grant of the caller's own is involved, so
    // someone who has connected nothing still gets it, and the chat's
    // picker (which reads this list) can offer it.
    grants = {};
    expect(namesOf(await listAvailableTools('subject-1'))).not.toContain('web_search');

    webSearchProvisioned = true;
    const tools = namesOf(await listAvailableTools('subject-1', { fresh: true }));
    expect(tools).toContain('web_search');
  });

  it('keeps a cached list until the catalog is invalidated — what an org-wide config save must do', async () => {
    // The web-search and embeddings admin routes call
    // invalidateToolCatalogCache() after a save for exactly this
    // reason: nothing else would make a caller's cached list notice a
    // connector that appeared for everyone at once.
    const before = namesOf(await listAvailableTools('subject-1'));
    expect(before).not.toContain('web_search');

    webSearchProvisioned = true;
    const stale = namesOf(await listAvailableTools('subject-1'));
    expect(stale).not.toContain('web_search');

    invalidateToolCatalogCache();
    const fresh = namesOf(await listAvailableTools('subject-1'));
    expect(fresh).toContain('web_search');
  });

  it('drops web_search when the org admin switches the connector off', async () => {
    webSearchProvisioned = true;
    disabledConnectors = ['web-search'];
    const tools = namesOf(await listAvailableTools('subject-1'));
    expect(tools).not.toContain('web_search');
  });

  it('carries an outcome set on every tool, catch-all included', async () => {
    const tools = await listAvailableTools('subject-1');
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      expect(tool.outcomes.success.label.length).toBeGreaterThan(0);
      expect(tool.outcomes.failures.some((f) => f.code === 'other')).toBe(true);
    }
  });

  it('serves curated outcomes for the tools that have them', async () => {
    const tools = await listAvailableTools('subject-1');
    const createIssue = tools.find((tool) => tool.name === 'jira_create_issue');
    expect(createIssue?.outcomes.failures.map((f) => f.code)).toContain('project-not-found');
    // A tool with no curated entry still enumerates the generic conditions.
    const listComments = tools.find((tool) => tool.name === 'jira_list_comments');
    expect(listComments?.outcomes.failures.map((f) => f.code)).toContain('not-found');
  });

  it('labels each tool with a catalog connector key, not a name prefix', async () => {
    grants = {
      atlassian: ATLASSIAN_GRANT,
      microsoft: { requested_scopes: ['Mail.Read'], granted_scopes: null },
    };
    const tools = await listAvailableTools('subject-1');
    const outlook = tools.find((tool) => tool.name.startsWith('outlook_'));
    // 'microsoft' is what the catalog, the logo and the admin toggle all use.
    expect(outlook?.connector).toBe('microsoft');
  });
});
