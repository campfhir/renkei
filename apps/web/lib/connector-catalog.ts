/**
 * The connectors as a person thinks of them — one entry per thing that shows
 * up in the UI, in the order it should be listed.
 *
 * There are three different "connector" identifiers in this codebase and
 * conflating them causes real bugs, so this is where they are reconciled:
 *
 *   configKey     the `connector_configs` row an admin fills in (credentials,
 *                 scope ceiling). Several products share one — SharePoint,
 *                 OneDrive, Teams, OneNote and Outlook all ride the single
 *                 'microsoft' app.
 *   capabilityKey what the capability registry gates tools on, and what
 *                 `disabledConnectors`, a person's catalog selections and an
 *                 admin's audience rules all name. Finer-grained than
 *                 configKey, which is the whole point: SharePoint can be
 *                 switched off without touching mail.
 *   grantProviders the `provider_grants.provider` values a person's connection
 *                 is stored under, where one exists.
 *
 * Pure data with no imports beyond types, so client components can use it.
 * Component bindings (which admin form configures a connector) live in
 * `lib/connectors/definitions.tsx`, which imports this — never the reverse.
 */

/** How the catalog groups entries, for a person scanning rather than searching. */
export type ConnectorCategory =
  | 'atlassian'
  | 'code'
  | 'microsoft'
  | 'communications'
  | 'documents'
  | 'files'
  | 'integration'
  | 'crm'
  | 'search'
  | 'renkei'
  | 'organization';

export const CONNECTOR_CATEGORY_LABELS: Record<ConnectorCategory, string> = {
  atlassian: 'Atlassian',
  code: 'Source code hosting',
  microsoft: 'Microsoft 365',
  communications: 'Meetings and messaging',
  documents: 'Document management',
  files: 'Files',
  integration: 'Integration engines',
  crm: 'CRM',
  search: 'Search and knowledge',
  renkei: 'Renkei',
  // The remote MCP servers an admin lists: each is a connector of its own
  // under its own name, and what they have in common is who set them up.
  organization: 'Set up by your organization',
};

/** The composite card on the connectors page that hosts a product's panel. */
export type ConnectorSuite = 'atlassian' | 'microsoft' | 'hyland';

export interface ConnectorEntry {
  /** Capability-registry key — what disabledConnectors switches. */
  capabilityKey: string;
  /** The connector_configs row it needs, when it needs one. */
  configKey: string;
  label: string;
  /** One line an admin can decide from. */
  summary: string;
  /** Tool name prefix, so the admin page can say what disappears. */
  toolPrefix: string;
  category: ConnectorCategory;
  /**
   * Search synonyms — what a person types when they do not know the product
   * name ("email", "tickets", "wiki"). Matched alongside label and summary.
   */
  keywords: string[];
  /** Which composite card renders this product's panel, if any. */
  suite?: ConnectorSuite;
  /**
   * The provider_grants.provider values that mean "this person connected
   * it". Empty for connectors without a per-user grant (file shares hold
   * per-share connections; Renkei's own surfaces need none).
   */
  grantProviders: string[];
  /**
   * Whether a person adds and connects this themselves on the connectors
   * page. False for Renkei's own surfaces (cards, agents, logs, memory,
   * knowledge, web search, the sandbox, batch jobs) — they are provisioned
   * org-wide or exist for every caller, so offering them in a personal
   * catalog would be a choice with nothing behind it.
   */
  userConnectable: boolean;
  /**
   * Whether the org-wide off switch applies. False only for entries that
   * register no tools (Mistral OCR is a pipeline stage, not a tool family):
   * offering a switch there would promise a control that does nothing.
   */
  togglable: boolean;
}

export const CONNECTOR_CATALOG: ConnectorEntry[] = [
  {
    capabilityKey: 'jira',
    configKey: 'atlassian',
    label: 'Jira',
    summary: 'Issues, boards, sprints, worklogs and filters.',
    toolPrefix: 'jira_*',
    category: 'atlassian',
    keywords: ['issues', 'tickets', 'boards', 'sprints', 'backlog', 'worklog', 'jql'],
    suite: 'atlassian',
    grantProviders: ['atlassian'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'jsm',
    configKey: 'atlassian-jsm',
    label: 'Jira Service Management',
    summary: 'Service desk requests, approvals and on-call operations.',
    toolPrefix: 'jsm_*',
    category: 'atlassian',
    keywords: ['jsm', 'service desk', 'requests', 'on-call', 'alerts', 'incidents', 'helpdesk'],
    suite: 'atlassian',
    grantProviders: ['atlassian-jsm'],
    userConnectable: true,
    togglable: true,
  },
  {
    // Its own key: administration has to be switchable and
    // audience-limited without touching anyone's everyday Jira.
    capabilityKey: 'jira-admin',
    configKey: 'atlassian-admin',
    label: 'Jira Administration',
    summary:
      'Look up how Jira is configured: what you can administer, custom fields and their ' +
      'options, a space’s schemes and roles, and Plans — and propose changes (field ' +
      'options, new spaces from a template, a field on a space’s screens), which reach Jira ' +
      'only when you apply them from their review page. For Jira admins — a separate ' +
      'connection from Jira above (its own Atlassian app), so connecting one does not ' +
      'connect the other.',
    toolPrefix: 'jira_admin_*',
    category: 'atlassian',
    keywords: [
      'jira admin',
      'administration',
      'configuration',
      'custom fields',
      'field options',
      'schemes',
      'workflows',
      'spaces',
      'space templates',
      'screens',
      'components',
      'plans',
      'advanced roadmaps',
    ],
    suite: 'atlassian',
    grantProviders: ['atlassian-admin'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'atlassian-confluence',
    configKey: 'atlassian-confluence',
    label: 'Confluence',
    summary: 'Pages, blogposts, spaces, comments and attachments.',
    toolPrefix: 'confluence_*',
    category: 'atlassian',
    keywords: ['wiki', 'pages', 'spaces', 'documentation', 'docs', 'blog'],
    suite: 'atlassian',
    grantProviders: ['atlassian-confluence'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'atlassian-bitbucket',
    configKey: 'atlassian-bitbucket',
    label: 'Bitbucket',
    summary: 'Repositories, branches, commits, pull requests and pipelines.',
    toolPrefix: 'bitbucket_*',
    category: 'atlassian',
    keywords: ['git', 'repos', 'repositories', 'pull requests', 'pr', 'code', 'pipelines', 'ci'],
    suite: 'atlassian',
    grantProviders: ['atlassian-bitbucket'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'github',
    configKey: 'github',
    label: 'GitHub',
    summary: 'Repositories, branches, commits, pull requests, code search and Actions.',
    toolPrefix: 'github_*',
    category: 'code',
    keywords: [
      'git',
      'repos',
      'repositories',
      'pull requests',
      'pr',
      'code',
      'actions',
      'ci',
      'workflows',
    ],
    grantProviders: ['github'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'microsoft',
    configKey: 'microsoft',
    label: 'Outlook',
    summary: 'Mail, calendar and Microsoft To Do.',
    toolPrefix: 'outlook_*',
    category: 'microsoft',
    keywords: ['email', 'mail', 'calendar', 'meetings', 'tasks', 'to do', 'inbox', 'office 365'],
    suite: 'microsoft',
    grantProviders: ['microsoft'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'sharepoint',
    configKey: 'microsoft',
    label: 'SharePoint',
    summary: 'Sites, pages, document libraries and their metadata.',
    toolPrefix: 'sharepoint_*',
    category: 'microsoft',
    keywords: ['sites', 'document library', 'intranet', 'files', 'teams files'],
    suite: 'microsoft',
    grantProviders: ['microsoft'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'onedrive',
    configKey: 'microsoft',
    label: 'OneDrive',
    summary: 'Personal files, folders and sharing.',
    toolPrefix: 'onedrive_*',
    category: 'microsoft',
    keywords: ['files', 'drive', 'documents', 'sharing', 'my files'],
    suite: 'microsoft',
    grantProviders: ['microsoft'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'teams',
    configKey: 'microsoft',
    label: 'Teams',
    summary: 'Chats, teams and channels, messages sent as you, and who is available.',
    toolPrefix: 'teams_*',
    category: 'microsoft',
    keywords: ['chat', 'channels', 'messages', 'presence', 'availability', 'ms teams'],
    suite: 'microsoft',
    grantProviders: ['microsoft'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'onenote',
    configKey: 'microsoft',
    label: 'OneNote',
    summary: 'Notebooks, sections and pages — your own and the ones shared on sites and in teams.',
    toolPrefix: 'onenote_*',
    category: 'microsoft',
    keywords: ['notes', 'notebook', 'pages', 'sections', 'note taking'],
    suite: 'microsoft',
    grantProviders: ['microsoft'],
    userConnectable: true,
    togglable: true,
  },
  {
    // Its own key, config row and grant, not a fourth panel on the
    // Microsoft 365 card: application provisioning takes directory-wide,
    // admin-consented permissions that must be switchable and
    // audience-limited (developers, say) without touching anyone's mail —
    // the jira-admin arrangement, on a second Entra app registration.
    capabilityKey: 'entra-developer',
    configKey: 'entra-developer',
    label: 'Entra Developer',
    summary:
      'Provision Microsoft Entra applications: create app registrations and enterprise ' +
      'applications, define their app roles, and assign users and groups to those roles — ' +
      'each change confirmed on a card. For developers and app owners — a separate connection ' +
      'from Microsoft 365 above (its own Entra app registration), so connecting one does not ' +
      'connect the other.',
    toolPrefix: 'entra_*',
    category: 'microsoft',
    keywords: [
      'entra',
      'azure ad',
      'app registration',
      'enterprise application',
      'service principal',
      'app roles',
      'role assignment',
      'oauth',
      'sso',
      'redirect uri',
      'developer',
    ],
    grantProviders: ['entra-developer'],
    userConnectable: true,
    togglable: true,
  },
  {
    // A third Entra app registration and its own grant, not a panel on the
    // Microsoft 365 card: Fabric is a separate resource in Entra, so a
    // Fabric token cannot carry Graph scopes (nor a Graph token Fabric's).
    capabilityKey: 'fabric',
    configKey: 'fabric',
    label: 'Microsoft Fabric',
    summary:
      'Work with Microsoft Fabric as yourself: browse workspaces, lakehouses and their tables, ' +
      'and read notebooks and data pipelines. Changes go through CI: notebooks, pipelines and ' +
      'workspaces are proposed as pull requests on a code space, and its pipeline deploys ' +
      'them when merged. Reading a definition can take Fabric a while; the page shows it ' +
      'arrive, and you are notified if you have moved on.',
    toolPrefix: 'fabric_*',
    category: 'microsoft',
    keywords: [
      'fabric',
      'power bi',
      'lakehouse',
      'warehouse',
      'notebook',
      'ipynb',
      'spark',
      'data pipeline',
      'data factory',
      'onelake',
      'analytics',
      'workspace',
    ],
    grantProviders: ['fabric'],
    userConnectable: true,
    togglable: true,
  },
  {
    // A fourth Entra app registration and its own grant: Power BI's API is
    // a resource of its own, and reading reports is for more people than
    // Fabric's notebooks and pipelines are.
    capabilityKey: 'powerbi',
    configKey: 'powerbi',
    label: 'Power BI',
    summary:
      'Read Power BI as yourself: reports and what is on each page, the filters applied to a ' +
      'report, its pages and visuals, dashboards and their tiles, and the apps you have ' +
      'installed. Where your organization allows it, describe a semantic model and query its ' +
      'data with DAX. Nothing in Power BI is changed.',
    toolPrefix: 'powerbi_*',
    category: 'microsoft',
    keywords: [
      'power bi',
      'powerbi',
      'report',
      'dashboard',
      'filter',
      'slicer',
      'semantic model',
      'dataset',
      'dax',
      'measure',
      'analytics',
      'app',
    ],
    grantProviders: ['powerbi'],
    userConnectable: true,
    togglable: true,
  },
  {
    // The org's own Salesforce org, on an External Client App it creates
    // there; each person connects with their own Salesforce login, and
    // Salesforce's own permissions decide every call.
    capabilityKey: 'salesforce',
    configKey: 'salesforce',
    label: 'Salesforce',
    summary:
      'Find, read, create and update records — standard and custom objects, their related ' +
      'records and history — log activity, and run reports and dashboards, with your own ' +
      'Salesforce access.',
    toolPrefix: 'salesforce_*',
    category: 'crm',
    keywords: [
      'crm',
      'salesforce',
      'sfdc',
      'records',
      'accounts',
      'contacts',
      'opportunities',
      'leads',
      'cases',
      'donors',
      'nonprofit',
      'npsp',
      'custom objects',
      'reports',
      'dashboards',
      'soql',
    ],
    grantProviders: ['salesforce'],
    userConnectable: true,
    togglable: true,
  },
  {
    // Building in the org: its own External Client Apps and grants, one
    // connector per org like the CRM's. Every change is a change request,
    // validated by Salesforce and applied by the person in Renkei.
    capabilityKey: 'salesforce-admin',
    configKey: 'salesforce-admin',
    label: 'Salesforce Admin',
    summary:
      'Build in Salesforce — read how objects, fields and validation rules are set up, and ' +
      'propose new fields and rules as change requests that Salesforce validates and you apply.',
    toolPrefix: 'salesforce_admin_*',
    category: 'crm',
    keywords: [
      'salesforce',
      'admin',
      'setup',
      'metadata',
      'custom fields',
      'custom objects',
      'validation rules',
      'sandbox',
      'deploy',
      'change request',
    ],
    grantProviders: ['salesforce-admin'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'webex',
    configKey: 'webex-user',
    label: 'WebEx',
    summary: 'Spaces, messages, meetings, recordings and transcripts.',
    toolPrefix: 'webex_*',
    category: 'communications',
    keywords: [
      'chat',
      'messages',
      'spaces',
      'rooms',
      'meetings',
      'recordings',
      'transcripts',
      'cisco',
    ],
    grantProviders: ['webex'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'webex-bot',
    configKey: 'webex-bot',
    label: 'WebEx bot',
    summary:
      'Optional. A bot that leaves people their WebEx notes (digests, reminders, a bot’s ' +
      'receipts) as a direct message, so they arrive unread; without one, notes go to each ' +
      'person’s own "Note to Self" space, which WebEx shows as already read. Reads nothing and ' +
      'registers no tools of its own.',
    toolPrefix: '(notes to people)',
    category: 'communications',
    keywords: ['bot', 'notifications', 'notes', 'unread', 'badge', 'cisco'],
    grantProviders: [],
    userConnectable: false,
    togglable: false,
  },
  {
    capabilityKey: 'zoom',
    configKey: 'zoom',
    label: 'Zoom',
    summary: 'Meetings, recordings, transcripts and notes.',
    toolPrefix: 'zoom_*',
    category: 'communications',
    keywords: ['meetings', 'video', 'recordings', 'transcripts', 'notes', 'calls'],
    grantProviders: ['zoom'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'onbase',
    configKey: 'onbase',
    label: 'OnBase',
    summary: "Documents, keywords and custom queries on your organization's Hyland OnBase.",
    toolPrefix: 'onbase_*',
    category: 'documents',
    keywords: ['hyland', 'documents', 'records', 'keywords', 'archive', 'ecm', 'scanning'],
    suite: 'hyland',
    grantProviders: ['onbase'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'onbase-admin',
    configKey: 'onbase-admin',
    label: 'OnBase Administration',
    summary:
      'Create and configure document types, keyword types, keyword assignments and their ' +
      "groups on your organization's Hyland OnBase; look up users and user groups and grant " +
      'document types to them. A separate connection from OnBase above (its own Hyland OAuth ' +
      'client) — connecting one does not connect the other.',
    toolPrefix: 'onbase_admin_*',
    category: 'documents',
    keywords: ['hyland', 'document types', 'keyword types', 'user groups', 'configuration'],
    suite: 'hyland',
    grantProviders: ['onbase-admin'],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'fileshares',
    // No connector_configs row: shares are many-per-tenant rows in
    // file_shares, and each person connects with their own credentials —
    // the key exists so the identifier stays consistent.
    configKey: 'fileshares',
    label: 'File shares',
    summary: 'Org SMB and SFTP network shares — everyone connects with their own credentials.',
    toolPrefix: 'fileshare_*',
    category: 'files',
    keywords: ['smb', 'sftp', 'network drive', 'shared drive', 'nas', 'folders', 'files'],
    grantProviders: [],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'mirth',
    // No connector_configs row: instances are many-per-tenant rows in
    // mirth_instances (dev, test, prod…), and each person connects with
    // their own Mirth account — the key exists so the identifier stays
    // consistent.
    configKey: 'mirth',
    label: 'Mirth Connect',
    summary:
      'Channels, deployment, messages, events, alerts, code templates and server configuration ' +
      'on your Mirth Connect (NextGen Connect 4.5) servers — every REST route, per instance, ' +
      'with your own Mirth account.',
    toolPrefix: 'mirth_*',
    category: 'integration',
    keywords: [
      'mirth',
      'nextgen connect',
      'hl7',
      'interface engine',
      'integration engine',
      'channels',
      'interfaces',
      'fhir',
      'x12',
    ],
    grantProviders: [],
    userConnectable: true,
    togglable: true,
  },
  {
    // The FAMILY, not a registered key: each MCP server an admin lists gets
    // its own capability key (`mcp-<prefix>`, mcp_servers.slug) and its own
    // `<prefix>__*` tools, so there is nothing to switch off under 'mcp' —
    // a server is switched off on its own row, and a person adds each one
    // under its own name (lib/connectors/user-catalog.ts builds an entry
    // per server). This entry is what puts the list on the admin catalog,
    // with the servers many-per-tenant in mcp_servers
    // (docs/mcp-connector-design.md).
    capabilityKey: 'mcp',
    configKey: 'mcp',
    label: 'MCP servers',
    summary:
      'Remote MCP servers your organization lists. Each is a connector of its own, under its ' +
      'own name and icon: people add it, and switch it on in a chat like any other.',
    toolPrefix: '<server>__*',
    category: 'integration',
    keywords: ['mcp', 'model context protocol', 'remote tools', 'server', 'plugin', 'sse'],
    grantProviders: [],
    userConnectable: false,
    togglable: false,
  },
  {
    capabilityKey: 'admanager',
    // No connector_configs row: instances are many-per-tenant rows in
    // admanager_instances (per domain, per site…), and each person
    // connects with their own ADManager Plus authtoken — the key exists
    // so the identifier stays consistent.
    configKey: 'admanager',
    label: 'ADManager Plus',
    summary:
      'Account unlock, password reset, create/edit user accounts from a template, and ' +
      'security-group membership on your ManageEngine ADManager Plus servers, with your own ' +
      'technician authtoken.',
    toolPrefix: 'admanager_*',
    category: 'integration',
    keywords: [
      'admanager',
      'ad manager plus',
      'manageengine',
      'active directory',
      'ad',
      'account unlock',
      'password reset',
      'security groups',
      'service desk',
      'helpdesk',
    ],
    grantProviders: [],
    userConnectable: true,
    togglable: true,
  },
  {
    capabilityKey: 'cards',
    // No connector_configs row: cards are Renkei's own feed and need no
    // credentials — the key exists so the identifier stays consistent.
    configKey: 'cards',
    label: 'Renkei cards',
    summary: 'Informational cards users and bots put on the Renkei feed.',
    toolPrefix: 'card_*',
    category: 'renkei',
    keywords: ['feed', 'briefing', 'home'],
    grantProviders: [],
    userConnectable: false,
    togglable: true,
  },
  {
    capabilityKey: 'projects',
    // No connector_configs row: projects are Renkei's own and need no
    // credentials. A bot brought into a project gets these on the work it
    // is handed there whether or not they are ticked for it; ticking them
    // lets it read and change its projects in its other runs too.
    configKey: 'projects',
    label: 'Renkei projects',
    summary:
      'Read a project’s plan, charter and people, and do on it what its person may: move work along, change the plan, draft the charter.',
    toolPrefix: 'project_*',
    category: 'renkei',
    keywords: ['plan', 'milestone', 'deliverable', 'charter', 'status report'],
    grantProviders: [],
    userConnectable: false,
    togglable: true,
  },
  {
    capabilityKey: 'agents',
    // No connector_configs row: agents live entirely in Renkei's own
    // store — the key exists so the identifier stays consistent.
    configKey: 'agents',
    label: 'Renkei bots',
    summary: 'Read, draft and update your own bots — definitions, tasks, knowledge, memory.',
    toolPrefix: 'agent_*',
    category: 'renkei',
    keywords: ['automation', 'runs', 'workflows'],
    grantProviders: [],
    userConnectable: false,
    togglable: true,
  },
  {
    capabilityKey: 'batch-jobs',
    // No connector_configs row: batch_jobs is a plain Renkei table — the key
    // exists so the identifier stays consistent.
    configKey: 'batch-jobs',
    label: 'Renkei batch jobs',
    summary: 'Start and follow long-running document pipelines over many files at once.',
    toolPrefix: 'batch_*',
    category: 'renkei',
    keywords: ['pipeline', 'ocr', 'bulk', 'jobs'],
    grantProviders: [],
    userConnectable: false,
    togglable: true,
  },
  {
    capabilityKey: 'logs',
    // No connector_configs row: this reads Renkei's own log store — the key
    // exists so the identifier stays consistent.
    configKey: 'logs',
    label: 'Renkei logs',
    summary:
      "Your own activity in Renkei's log, self-scoped the same way the web Logs page scopes a non-admin.",
    toolPrefix: 'log_*',
    category: 'renkei',
    keywords: ['activity', 'audit', 'history'],
    grantProviders: [],
    userConnectable: false,
    togglable: true,
  },
  {
    capabilityKey: 'deployments',
    // No connector_configs row: these read Renkei's own record of what
    // pipelines reported and applications checked in with. Offered only to
    // someone with a Bitbucket or GitHub connection (mcp-tools/registry.ts).
    configKey: 'deployments',
    label: 'Deployments',
    summary:
      'Read-only: the environments of a person’s code spaces, the deployments their ' +
      'pipelines reported and the health their deployed applications check in with. ' +
      'For people with a Bitbucket or GitHub connection.',
    toolPrefix: 'deployments_*',
    category: 'renkei',
    keywords: ['deploy', 'environments', 'health', 'monitoring', 'pipelines', 'status', 'uptime'],
    grantProviders: [],
    userConnectable: false,
    togglable: true,
  },
  {
    capabilityKey: 'user-memory',
    // No connector_configs row: this reads chat_user_memories, Renkei's own
    // table — the key exists so the identifier stays consistent.
    configKey: 'user-memory',
    label: 'Renkei memory',
    summary:
      "Read-only view of a person's own memory, carried across every chat they own — an " +
      'bot may see it, never add to or remove from it.',
    toolPrefix: 'user_memory_*',
    category: 'renkei',
    keywords: ['memory', 'preferences', 'remember'],
    grantProviders: [],
    userConnectable: false,
    togglable: true,
  },
  {
    capabilityKey: 'sandbox',
    // No connector_configs row: the scratch space is Renkei's own worker,
    // scoped to the caller — the key exists so the identifier stays
    // consistent. Browser secrets are managed on the connectors page, but
    // that card is not a connection and the sandbox is not something a
    // person adds.
    configKey: 'sandbox',
    label: 'Renkei sandbox',
    summary:
      'A per-person scratch space for staging files between connectors, with an isolated ' +
      'headless browser and code workspaces (a Bitbucket repository to work in) where the ' +
      'deployment enables them.',
    toolPrefix: 'sandbox_*',
    category: 'renkei',
    keywords: [
      'scratch',
      'files',
      'browser',
      'staging',
      'download',
      'upload',
      'code',
      'repository',
      'workspace',
      'git',
    ],
    grantProviders: [],
    userConnectable: false,
    togglable: true,
  },
  {
    capabilityKey: 'knowledge',
    configKey: 'embeddings',
    label: 'Knowledge',
    summary:
      'Semantic search over everything indexed, access-checked per reader — plus personal notes.',
    toolPrefix: 'search_knowledge, knowledge_*',
    category: 'search',
    keywords: ['search', 'embeddings', 'index', 'notes', 'semantic'],
    grantProviders: [],
    userConnectable: false,
    togglable: true,
  },
  {
    capabilityKey: 'web-search',
    configKey: 'web-search',
    label: 'Web search',
    summary:
      "Public-web search with citations through the org's Azure OpenAI deployment and its " +
      'built-in web_search tool (Grounding with Bing). One org-wide endpoint and key.',
    toolPrefix: 'web_search',
    category: 'search',
    keywords: ['internet', 'bing', 'google', 'public web', 'citations'],
    grantProviders: [],
    userConnectable: false,
    togglable: true,
  },
  {
    capabilityKey: 'voice',
    configKey: 'voice',
    label: 'Voice',
    summary:
      "Read replies aloud and hold a spoken conversation in the chat, through the org's speech " +
      'service (Azure AI Speech today). One org-wide region and key; registers no tools of its own.',
    toolPrefix: '(chat voice)',
    category: 'renkei',
    keywords: [
      'speech',
      'text to speech',
      'tts',
      'microphone',
      'voice mode',
      'read aloud',
      'azure',
    ],
    grantProviders: [],
    userConnectable: false,
    togglable: false,
  },
  {
    capabilityKey: 'mistral-ocr',
    configKey: 'mistral-ocr',
    label: 'Mistral OCR',
    summary:
      'Document text extraction (Mistral Document AI on Microsoft Foundry) used by the ' +
      'document pipeline and sandbox_ocr_file. One org-wide endpoint and key; registers no ' +
      'tools of its own.',
    toolPrefix: '(pipeline stage)',
    category: 'documents',
    keywords: ['ocr', 'scan', 'pdf', 'text extraction', 'document ai', 'foundry'],
    grantProviders: [],
    userConnectable: false,
    togglable: false,
  },
];

/**
 * What an admin can switch off: one switch per capability key, since a key
 * is what the registry gates on.
 */
export function togglableConnectors(): ConnectorEntry[] {
  const seen = new Set<string>();
  return CONNECTOR_CATALOG.filter((entry) => {
    if (!entry.togglable) return false;
    if (seen.has(entry.capabilityKey)) return false;
    seen.add(entry.capabilityKey);
    return true;
  });
}

/** The entries a person can add to their own catalog and connect. */
export function userConnectableConnectors(): ConnectorEntry[] {
  return CONNECTOR_CATALOG.filter((entry) => entry.userConnectable);
}

/** The catalog entry for a capability key. */
export function connectorEntryFor(capabilityKey: string): ConnectorEntry | undefined {
  return CONNECTOR_CATALOG.find((entry) => entry.capabilityKey === capabilityKey);
}
