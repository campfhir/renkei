/**
 * The Atlassian OAuth (3LO) scopes Renkei's tools actually use — GRANULAR
 * (classic and granular scopes cannot mix in one app) for every app but the
 * Jira Admin one, whose catalog is classic for reasons its own header
 * gives. Grouped into capability bundles rendered as checkboxes via
 * ScopePicker. One checkbox is one capability; the scopes underneath were
 * derived per-endpoint from the vendored OpenAPI specs
 * (docs/atlassian-granular-scopes.md holds the derivation and the console
 * setup blocks). Pure data, importable from client components;
 * atlassian-app.ts re-exports the derived default.
 */

import type { ScopeGroup, ScopeOption } from '@/lib/scope-catalog';

export const ATLASSIAN_SCOPE_GROUPS: ScopeGroup[] = [{ id: 'jira', label: 'Jira' }];

export const ATLASSIAN_JSM_SCOPE_GROUPS: ScopeGroup[] = [
  { id: 'jsm', label: 'Service Management' },
  { id: 'ops', label: 'Operations (alerts & on-call)' },
];

export const ATLASSIAN_CONFLUENCE_SCOPE_GROUPS: ScopeGroup[] = [
  { id: 'spaces', label: 'Spaces' },
  { id: 'content', label: 'Pages & blog posts' },
  { id: 'comments', label: 'Comments' },
  { id: 'attachments', label: 'Attachments' },
  { id: 'structure', label: 'Databases & whiteboards' },
  { id: 'analytics', label: 'Analytics' },
];

/**
 * What GET /rest/api/3/user/search demands, complete: Atlassian answers 401
 * "scope does not match" if any one is absent. The Jira read bundle carries
 * them all; each JSM bundle that turns an email into an account id (an
 * assignee, a participant, a customer) carries them too, and the lookup
 * (mcp-tools/jira/resolve-user.ts) checks them before it calls.
 */
export const JIRA_USER_SEARCH_SCOPES = [
  'read:application-role:jira',
  'read:avatar:jira',
  'read:group:jira',
  'read:user.property:jira',
  'read:user:jira',
] as const;

export const ATLASSIAN_SCOPE_OPTIONS: ScopeOption[] = [
  {
    id: 'jira-read',
    label: 'Read work items & directory',
    hint: 'Search, issues, comments, worklogs, filters, projects, users & groups — every read tool',
    group: 'jira',
    defaultChecked: true,
    scopes: [
      'read:application-role:jira',
      'read:attachment:jira',
      'read:avatar:jira',
      'read:comment.property:jira',
      'read:comment:jira',
      'read:field-configuration:jira',
      'read:field.default-value:jira',
      'read:field.option:jira',
      'read:field:jira',
      'read:filter.default-share-scope:jira',
      'read:filter:jira',
      'read:group:jira',
      'read:issue-details:jira',
      'read:issue-link-type:jira',
      'read:issue-meta:jira',
      'read:issue-security-level:jira',
      'read:issue-type-hierarchy:jira',
      'read:issue-type:jira',
      'read:issue-worklog.property:jira',
      'read:issue-worklog:jira',
      'read:issue.changelog:jira',
      'read:issue.transition:jira',
      'read:issue.vote:jira',
      'read:issue:jira',
      'read:jql:jira',
      'read:project-category:jira',
      'read:project-role:jira',
      'read:project-version:jira',
      'read:project.component:jira',
      'read:project.property:jira',
      'read:project:jira',
      'read:status:jira',
      'read:user.property:jira',
      'read:user:jira',
    ],
  },
  {
    id: 'jira-write',
    label: 'Create & update work items',
    hint: 'Create, edit, transition, comment, attach, log work, link, web links, filters, components, versions (org read-only mode disables these regardless)',
    group: 'jira',
    defaultChecked: true,
    scopes: [
      'write:attachment:jira',
      'write:comment.property:jira',
      'write:comment:jira',
      'write:filter:jira',
      'write:issue-link:jira',
      'write:issue-worklog.property:jira',
      'write:issue-worklog:jira',
      'write:issue.property:jira',
      'write:issue.time-tracking:jira',
      'write:issue:jira',
      'write:project-version:jira',
      'write:project.component:jira',
      'write:remote-link:jira',
    ],
  },
  {
    id: 'jira-delete',
    label: 'Delete work items & data',
    hint: 'Delete issues, comments, worklogs, filters, components, issue links — all confirm-gated tools',
    group: 'jira',
    defaultChecked: true,
    scopes: [
      'delete:comment.property:jira',
      'delete:comment:jira',
      'delete:filter:jira',
      'delete:issue-link:jira',
      'delete:issue-worklog.property:jira',
      'delete:issue-worklog:jira',
      'delete:issue:jira',
      'delete:project.component:jira',
    ],
  },
  {
    id: 'boards-read',
    label: 'View boards & sprints',
    hint: 'Boards, board issues, backlog, sprints via the agile API',
    group: 'jira',
    defaultChecked: false,
    scopes: [
      'read:board-scope:jira-software',
      'read:sprint:jira-software',
      'read:issue:jira-software',
    ],
  },
  {
    id: 'boards-write',
    label: 'Manage sprints & board issues',
    hint: 'Create/complete sprints, move issues between sprint and backlog',
    group: 'jira',
    defaultChecked: false,
    scopes: ['write:board-scope:jira-software', 'write:sprint:jira-software'],
  },
];

/**
 * The second app's catalog ("Renkei JSM"): JSM + Ops. Everything defaults on
 * — a dedicated app exists to be used; the org ceiling and per-user
 * narrowing still apply.
 */
export const ATLASSIAN_JSM_SCOPE_OPTIONS: ScopeOption[] = [
  {
    id: 'jsm-read',
    label: 'Read requests',
    hint:
      'Requests, comments, participants, approvals, SLAs, request types, service desks, ' +
      'and the project components a request can be filed under',
    group: 'jsm',
    defaultChecked: true,
    scopes: [
      'read:request.approval:jira-service-management',
      'read:request.comment:jira-service-management',
      'read:request.participant:jira-service-management',
      'read:request.sla:jira-service-management',
      'read:request.status:jira-service-management',
      'read:request:jira-service-management',
      'read:requesttype:jira-service-management',
      'read:servicedesk:jira-service-management',
      // Cross-family on purpose: JSM request payloads embed user objects, and
      // Atlassian's all-of enforcement demands read:user:jira on most
      // servicedeskapi endpoints — so the JSM app carries it too, with the
      // rest of what looking a person up by email needs.
      ...JIRA_USER_SEARCH_SCOPES,
      // The second cross-family one, and for the same kind of reason: the
      // servicedeskapi has no components endpoint at all, so jsm_list_components
      // has to ask the platform for the desk's project. A grant made before
      // this was added simply lacks it — the tool still registers, and only
      // its whole-project listing answers "reconnect with that scope",
      // naming it. Passing requestTypeId takes the JSM-only path instead.
      'read:project.component:jira',
    ],
  },
  {
    id: 'jsm-write',
    label: 'Create & update requests',
    hint: 'Create requests, comment, attach, transition, manage participants (approvals stay read-only by design)',
    group: 'jsm',
    defaultChecked: true,
    scopes: [
      'read:request.attachment:jira-service-management',
      'write:request.attachment:jira-service-management',
      'write:request.comment:jira-service-management',
      'write:request.participant:jira-service-management',
      'write:request.status:jira-service-management',
      'write:request:jira-service-management',
      'delete:request.participant:jira-service-management',
      ...JIRA_USER_SEARCH_SCOPES,
      // Two more cross-family scopes, same reasoning as the reads above:
      // the servicedeskapi cannot set an assignee at all, nor a priority,
      // story points, an estimate, or a custom field the request form does
      // not carry — so jsm_create_request finishes them with one platform
      // edit right after the create, and resolving field names to ids for
      // that edit reads the platform field schema. A grant made before
      // these were added simply lacks them — the request is still created,
      // and the reply names the scope as the fix for the field that did
      // not stick.
      'write:issue:jira',
      'read:issue:jira',
    ],
  },
  {
    id: 'jsm-customers',
    label: 'Manage customers',
    hint: 'List, create, invite, and remove service desk customers',
    group: 'jsm',
    defaultChecked: true,
    scopes: [
      'read:customer:jira-service-management',
      'write:customer:jira-service-management',
      'read:servicedesk.customer:jira-service-management',
      'write:servicedesk.customer:jira-service-management',
      'delete:servicedesk.customer:jira-service-management',
      ...JIRA_USER_SEARCH_SCOPES,
    ],
  },
  {
    id: 'jsm-request-types',
    label: 'Set up request types',
    hint:
      'Create request types on a service project’s portal — proposed through Jira ' +
      'Administration and applied from its review page, on this connection',
    group: 'jsm',
    // Off by default, unlike the rest of this app: Atlassian documents the
    // create call under a granular scope only, so it rides this app rather
    // than the classic Jira Administration one — but it is an admin power
    // (jira_admin_propose_request_type, docs/atlassian-admin-scopes.md),
    // and the app registration in the developer console needs the scope
    // added before anyone can consent to it.
    defaultChecked: false,
    scopes: [
      'read:servicedesk:jira-service-management',
      'read:requesttype:jira-service-management',
      'write:requesttype:jira-service-management',
    ],
  },
  {
    id: 'ops-alerts-read',
    label: 'Read alerts',
    hint: 'Alert list and detail',
    group: 'ops',
    defaultChecked: true,
    scopes: ['read:ops-alert:jira-service-management'],
  },
  {
    id: 'ops-alerts-write',
    label: 'Act on alerts',
    hint: 'Acknowledge and close',
    group: 'ops',
    defaultChecked: true,
    scopes: ['write:ops-alert:jira-service-management'],
  },
  {
    id: 'ops-config-read',
    label: 'Read schedules & on-call',
    hint: 'Schedules, rotations, who-is-on-call, teams, escalations',
    group: 'ops',
    defaultChecked: true,
    scopes: ['read:ops-config:jira-service-management'],
  },
  {
    id: 'ops-config-write',
    label: 'Update schedules',
    hint: 'Overrides and rotation changes — confirm-gated wizards',
    group: 'ops',
    defaultChecked: true,
    scopes: ['write:ops-config:jira-service-management'],
  },
  {
    id: 'ops-config-delete',
    label: 'Delete overrides',
    hint: 'Remove schedule overrides — confirm-gated',
    group: 'ops',
    defaultChecked: true,
    scopes: ['delete:ops-config:jira-service-management'],
  },
];

/**
 * The third app's catalog ("Renkei Confluence"): Confluence's own product
 * API, its own dedicated app — unlike JSM this isn't the same site's API,
 * so nothing here shares a scope family with the other two catalogs.
 * Derivation: docs/atlassian-confluence-granular-scopes.md (a few scope
 * names are flagged there as unverified against the actual console — this
 * is a brand-new app, so that's the authoritative source at setup time).
 */
export const ATLASSIAN_CONFLUENCE_SCOPE_OPTIONS: ScopeOption[] = [
  {
    id: 'confluence-spaces',
    label: 'View spaces',
    hint: 'confluence_list_spaces, confluence_get_space — including space permissions',
    userHint: 'See the Confluence spaces you have access to, and who else can view them.',
    group: 'spaces',
    defaultChecked: true,
    scopes: ['read:space:confluence', 'read:space.permission:confluence'],
  },
  {
    id: 'confluence-content-read',
    label: 'Read pages & blog posts',
    hint: 'List/get pages and blog posts, version history, drafts',
    group: 'content',
    defaultChecked: true,
    scopes: ['read:page:confluence', 'read:blogpost:confluence'],
  },
  {
    id: 'confluence-content-write',
    label: 'Create, edit & move pages/blog posts',
    hint: 'Create, edit (Markdown in, rendered content out), move, and set status — never "archived", which Confluence’s API silently no-ops on',
    group: 'content',
    defaultChecked: true,
    scopes: ['write:page:confluence', 'write:blogpost:confluence'],
  },
  {
    id: 'confluence-content-delete',
    label: 'Delete pages & blog posts',
    hint: 'Trash (and purge) pages and blog posts',
    group: 'content',
    defaultChecked: true,
    scopes: ['delete:page:confluence', 'delete:blogpost:confluence'],
  },
  {
    id: 'confluence-search',
    label: 'Search & look up users',
    hint: 'confluence_search (full-text/CQL) and confluence_search_users (for tagging/mentions)',
    userHint: 'Search Confluence content, and look up colleagues so they can be mentioned.',
    group: 'content',
    defaultChecked: true,
    scopes: ['read:content-details:confluence'],
  },
  {
    id: 'confluence-labels',
    label: 'Manage labels',
    hint: 'List, add, and remove labels on pages/blog posts/attachments',
    group: 'content',
    defaultChecked: true,
    scopes: ['read:label:confluence', 'write:label:confluence'],
  },
  {
    id: 'confluence-tasks',
    label: 'Read & update tasks',
    hint: 'List inline tasks and change their status — tasks are authored via "- [ ]" Markdown in a page, not created through this API',
    group: 'content',
    defaultChecked: true,
    scopes: ['read:task:confluence', 'write:task:confluence'],
  },
  {
    id: 'confluence-properties',
    label: 'Read & set page metadata',
    hint: 'Arbitrary content-property metadata on a page, separate from its body',
    group: 'content',
    defaultChecked: true,
    scopes: ['read:content.property:confluence', 'write:content.property:confluence'],
  },
  {
    id: 'confluence-comments-read',
    label: 'Read comments',
    hint: 'Footer and inline comments on pages/blog posts',
    group: 'comments',
    defaultChecked: true,
    scopes: ['read:comment:confluence'],
  },
  {
    id: 'confluence-comments-write',
    label: 'Add & edit comments',
    hint: 'Footer and inline comments, including threaded replies',
    group: 'comments',
    defaultChecked: true,
    scopes: ['write:comment:confluence'],
  },
  {
    id: 'confluence-comments-delete',
    label: 'Delete comments',
    hint: 'Remove a comment',
    group: 'comments',
    defaultChecked: true,
    scopes: ['delete:comment:confluence'],
  },
  {
    id: 'confluence-attachments-read',
    label: 'Read attachments',
    hint: 'List attachments on a page/blog post',
    group: 'attachments',
    defaultChecked: true,
    scopes: ['read:attachment:confluence'],
  },
  {
    id: 'confluence-attachments-write',
    label: 'Upload attachments',
    hint: 'Upload a file to a page/blog post',
    group: 'attachments',
    defaultChecked: true,
    scopes: ['write:attachment:confluence'],
  },
  {
    id: 'confluence-attachments-delete',
    label: 'Delete attachments',
    hint: 'Remove an attachment',
    group: 'attachments',
    defaultChecked: true,
    scopes: ['delete:attachment:confluence'],
  },
  {
    id: 'confluence-databases',
    label: 'Manage databases (metadata only)',
    hint: 'Create/read/delete a database’s title and location — there is no API for its rows or columns',
    group: 'structure',
    defaultChecked: false,
    scopes: ['read:database:confluence', 'write:database:confluence', 'delete:database:confluence'],
  },
  {
    id: 'confluence-whiteboards',
    label: 'Manage whiteboards (metadata only)',
    hint: 'Create/read/delete a whiteboard’s title and location — there is no API for its canvas content',
    group: 'structure',
    defaultChecked: false,
    scopes: [
      'read:whiteboard:confluence',
      'write:whiteboard:confluence',
      'delete:whiteboard:confluence',
    ],
  },
  {
    id: 'confluence-analytics',
    label: 'Page view analytics',
    hint: 'Per-page view/viewer counts — there is no space-level analytics API to read instead',
    group: 'analytics',
    defaultChecked: false,
    scopes: ['read:analytics.content:confluence'],
  },
];

/**
 * The fourth catalog ("Renkei Bitbucket"): Bitbucket Cloud, an Atlassian
 * product on its own OAuth system — consumers live on bitbucket.org, not
 * the 3LO platform, and scopes are FIXED ON THE CONSUMER: the authorize
 * step cannot narrow them, so these checkboxes shape requested_scopes and
 * the tools register on requested ∩ granted (the Zoom arrangement).
 * Scope-per-endpoint derivation:
 * docs/bitbucket-cloud-rest-api-open-api-spec.json.
 */
export const ATLASSIAN_BITBUCKET_SCOPE_GROUPS: ScopeGroup[] = [
  { id: 'code', label: 'Repositories & code' },
  { id: 'prs', label: 'Pull requests' },
  { id: 'pipelines', label: 'Pipelines' },
];

export const ATLASSIAN_BITBUCKET_SCOPE_OPTIONS: ScopeOption[] = [
  {
    id: 'bb-code-read',
    label: 'Read repositories & code',
    hint: 'Workspaces, projects, repositories, branches, tags, commits, diffs, file contents, code search',
    group: 'code',
    defaultChecked: true,
    // `project` rides along: the workspace project listing is the only
    // thing that needs it, and offering it as its own checkbox would be a
    // switch whose whole effect is hiding one list tool.
    scopes: ['repository', 'project'],
  },
  {
    id: 'bb-code-write',
    label: 'Create branches & commit files',
    hint: 'Create and delete branches, commit file changes (org read-only mode disables these regardless)',
    group: 'code',
    defaultChecked: true,
    scopes: ['repository:write'],
  },
  {
    id: 'bb-pr-read',
    label: 'Read pull requests',
    hint: 'Pull requests, their diffs, comments, tasks and build statuses',
    group: 'prs',
    defaultChecked: true,
    scopes: ['pullrequest'],
  },
  {
    id: 'bb-pr-write',
    label: 'Create & act on pull requests',
    hint: 'Create, update, comment, approve, request changes, merge, decline',
    group: 'prs',
    defaultChecked: true,
    scopes: ['pullrequest:write'],
  },
  {
    id: 'bb-admin',
    label: 'Administer projects & repository access',
    hint: 'Create, rename and delete projects; grant and revoke per-repository access for workspace members and groups (project-level permission changes are refused for OAuth by Bitbucket itself)',
    group: 'code',
    // Admin powers: present in the catalog so an org can offer them, but
    // never granted by silence.
    defaultChecked: false,
    scopes: ['project:admin', 'repository:admin'],
  },
  {
    id: 'bb-pipelines-read',
    label: 'Read pipelines',
    hint: 'Pipeline runs, their steps, and step logs',
    group: 'pipelines',
    defaultChecked: true,
    scopes: ['pipeline'],
  },
  {
    id: 'bb-pipelines-write',
    label: 'Run & stop pipelines',
    hint: 'Trigger a pipeline on a branch or commit, stop a running one',
    group: 'pipelines',
    defaultChecked: true,
    scopes: ['pipeline:write'],
  },
  {
    id: 'bb-pipelines-variables',
    label: 'Set pipeline variables',
    // No chat tool stands on this scope, by design: a pipeline variable
    // is where a deploy key lives, and it is set on a code project's page
    // with the person's own session (lib/code/bitbucket-pipelines.ts).
    hint: 'Add, change and remove a repository’s pipeline and deployment variables from a code project’s page — never through a chat tool; no bitbucket_* tool carries this scope',
    userHint:
      'Set the variables your repository’s pipelines run with, from a code project’s page. Chats never see or change them.',
    group: 'pipelines',
    defaultChecked: true,
    scopes: ['pipeline:variable'],
  },
];

/**
 * The fifth catalog ("Renkei Jira Admin"): Jira administration, and the one
 * catalog here that is CLASSIC rather than granular. One app cannot mix the
 * two, and this app cannot be granular: the Plans API documents only
 * read:jira-work/write:jira-work, the Forms API creates templates under
 * manage:jira-project, and the configuration endpoints (field contexts and
 * options, schemes, workflows, spaces) list classic manage:* as their
 * current scopes with the granular ones still Beta. Classic scopes are
 * coarse, so even READING configuration takes a manage:* scope. Derivation:
 * docs/atlassian-admin-scopes.md. Only scopes a tool calls today are here —
 * write:jira-work (Plans writes) arrives with the tools that need it.
 * Everything defaults on: the app exists to be used, and only Jira admins
 * connect it.
 */
export const ATLASSIAN_ADMIN_SCOPE_GROUPS: ScopeGroup[] = [
  { id: 'jira-admin', label: 'Jira administration' },
];

export const ATLASSIAN_ADMIN_SCOPE_OPTIONS: ScopeOption[] = [
  {
    id: 'jira-admin-read',
    label: 'Read access & space details',
    hint: 'jira_admin_check_access, jira_admin_list_fields, a space’s roles and permission/notification schemes, and Plans reads',
    userHint:
      'See what you can administer in Jira, its custom fields, the roles in each space, and its plans.',
    group: 'jira-admin',
    defaultChecked: true,
    scopes: ['read:jira-user', 'read:jira-work'],
  },
  {
    id: 'jira-admin-site',
    label: 'Site configuration',
    hint: 'Custom field contexts and options, and a space’s work type / workflow / screen / field configuration schemes (jira_admin_get_field, jira_admin_get_space_configuration) — classic scopes have no read-only form of this',
    userHint:
      'See Jira’s site-wide configuration: custom fields and their options, and the schemes each space runs on. Jira’s permission for this also covers changing it, but nothing changes unless you apply it in Renkei.',
    group: 'jira-admin',
    defaultChecked: true,
    scopes: ['manage:jira-configuration'],
  },
  {
    id: 'jira-admin-spaces',
    label: 'Space components, versions and screens',
    hint: 'A new space’s components and versions (jira_admin_propose_space), and a space’s screens and their tabs (jira_admin_propose_space_field) — classic manage:jira-project, which even reading a screen’s tabs takes',
    userHint:
      'Give new spaces their components and versions, and put fields on a space’s screens. Nothing changes unless you apply it in Renkei.',
    group: 'jira-admin',
    defaultChecked: true,
    scopes: ['manage:jira-project'],
  },
];

/**
 * Always requested, never a choice: without offline_access Atlassian issues
 * no refresh token, and every grant would die within an hour of connecting.
 */
export const ATLASSIAN_OFFLINE_SCOPE = 'offline_access';
export const ATLASSIAN_REQUIRED_SCOPES = [ATLASSIAN_OFFLINE_SCOPE];

/**
 * Bitbucket's equivalent of the always-on scope, with a different reason:
 * `account` is what GET /2.0/user needs, and that call is how a connect
 * learns whose grant it just stored. No offline_access exists on Bitbucket —
 * refresh tokens are always issued.
 */
export const BITBUCKET_ACCOUNT_SCOPE = 'account';
export const BITBUCKET_REQUIRED_SCOPES = [BITBUCKET_ACCOUNT_SCOPE];

/** Every scope each catalog knows, across its bundles. */
export const ALL_ATLASSIAN_SCOPES = [
  ...new Set(ATLASSIAN_SCOPE_OPTIONS.flatMap((option) => option.scopes)),
];
export const ALL_ATLASSIAN_JSM_SCOPES = [
  ...new Set(ATLASSIAN_JSM_SCOPE_OPTIONS.flatMap((option) => option.scopes)),
];
export const ALL_ATLASSIAN_CONFLUENCE_SCOPES = [
  ...new Set(ATLASSIAN_CONFLUENCE_SCOPE_OPTIONS.flatMap((option) => option.scopes)),
];
export const ALL_ATLASSIAN_ADMIN_SCOPES = [
  ...new Set(ATLASSIAN_ADMIN_SCOPE_OPTIONS.flatMap((option) => option.scopes)),
];
export const ALL_ATLASSIAN_BITBUCKET_SCOPES = [
  ...new Set([
    ...ATLASSIAN_BITBUCKET_SCOPE_OPTIONS.flatMap((option) => option.scopes),
    BITBUCKET_ACCOUNT_SCOPE,
  ]),
];

export const DEFAULT_ATLASSIAN_SCOPES = [
  ...new Set(
    ATLASSIAN_SCOPE_OPTIONS.filter((option) => option.defaultChecked).flatMap(
      (option) => option.scopes
    )
  ),
  ATLASSIAN_OFFLINE_SCOPE,
].join(' ');

export const DEFAULT_ATLASSIAN_JSM_SCOPES = [
  ...new Set(
    ATLASSIAN_JSM_SCOPE_OPTIONS.filter((option) => option.defaultChecked).flatMap(
      (option) => option.scopes
    )
  ),
  ATLASSIAN_OFFLINE_SCOPE,
].join(' ');

export const DEFAULT_ATLASSIAN_CONFLUENCE_SCOPES = [
  ...new Set(
    ATLASSIAN_CONFLUENCE_SCOPE_OPTIONS.filter((option) => option.defaultChecked).flatMap(
      (option) => option.scopes
    )
  ),
  ATLASSIAN_OFFLINE_SCOPE,
].join(' ');

export const DEFAULT_ATLASSIAN_ADMIN_SCOPES = [
  ...new Set(
    ATLASSIAN_ADMIN_SCOPE_OPTIONS.filter((option) => option.defaultChecked).flatMap(
      (option) => option.scopes
    )
  ),
  ATLASSIAN_OFFLINE_SCOPE,
].join(' ');

export const DEFAULT_ATLASSIAN_BITBUCKET_SCOPES = [
  ...new Set(
    ATLASSIAN_BITBUCKET_SCOPE_OPTIONS.filter((option) => option.defaultChecked).flatMap(
      (option) => option.scopes
    )
  ),
  BITBUCKET_ACCOUNT_SCOPE,
].join(' ');

/**
 * The org's usable ceiling from a stored scopes string. Settings saved before
 * the granular migration hold classic scopes the catalog no longer knows —
 * filtering to known scopes and falling back to the default set keeps those
 * orgs connectable (at defaults) until an admin re-saves Connector setup.
 */
export function usableAtlassianCeiling(stored: string | null | undefined): string[] {
  return usableCeiling(stored, ALL_ATLASSIAN_SCOPES, DEFAULT_ATLASSIAN_SCOPES);
}

export function usableAtlassianJsmCeiling(stored: string | null | undefined): string[] {
  return usableCeiling(stored, ALL_ATLASSIAN_JSM_SCOPES, DEFAULT_ATLASSIAN_JSM_SCOPES);
}

export function usableAtlassianConfluenceCeiling(stored: string | null | undefined): string[] {
  return usableCeiling(
    stored,
    ALL_ATLASSIAN_CONFLUENCE_SCOPES,
    DEFAULT_ATLASSIAN_CONFLUENCE_SCOPES
  );
}

export function usableAtlassianAdminCeiling(stored: string | null | undefined): string[] {
  return usableCeiling(stored, ALL_ATLASSIAN_ADMIN_SCOPES, DEFAULT_ATLASSIAN_ADMIN_SCOPES);
}

export function usableAtlassianBitbucketCeiling(stored: string | null | undefined): string[] {
  return usableCeiling(stored, ALL_ATLASSIAN_BITBUCKET_SCOPES, DEFAULT_ATLASSIAN_BITBUCKET_SCOPES);
}

function usableCeiling(
  stored: string | null | undefined,
  catalog: readonly string[],
  fallback: string
): string[] {
  const known = new Set(catalog);
  const kept = (stored ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .filter((scope) => known.has(scope));
  return kept.length > 0 ? kept : fallback.split(' ');
}

/** How long a vendor's consent address may be: what it carries besides the scopes, and the most in all. */
export interface ConsentBudget {
  baseChars: number;
  limit: number;
}

/**
 * Atlassian enforces every documented granular scope per endpoint, and its
 * CDN answers 414 when the consent redirect chain re-encodes a long
 * authorize URL (the cliff was seen at about 3.1k characters).
 */
export const ATLASSIAN_CONSENT_BUDGET: ConsentBudget = { baseChars: 250, limit: 2900 };

/** Whether a consent address asking for these scopes stays within the budget. */
export function consentAddressFits(budget: ConsentBudget, scopes: string): boolean {
  return budget.baseChars + encodeURIComponent(scopes).length <= budget.limit;
}
