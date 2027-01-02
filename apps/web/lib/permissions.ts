/**
 * The permissions there are, and which one an address asks for.
 *
 * What a person may do is theirs, not their sign-in's. A role is a name
 * and a list of these permissions (the `roles` table, edited on
 * Organization › Roles); a person holds any number of roles and may be
 * given permissions of their own, and may do what those add up to. A
 * session carries that list. Every check in the app comes down to `has`
 * below, through lib/access.ts.
 *
 * The catalogue is code, because a permission means something only where
 * code asks for it. Each part of the app is a group: its first
 * permission is taking part in it at all, the rest what more someone may
 * do there. A finer one is a new entry here and a `requirePermissions`
 * where the thing is done, or a line in `PERMISSION_OF_WRITE`: nothing
 * else changes.
 *
 * The last two groups are not the use of a part of the app. They say the
 * most a person may be given inside a project or a space: whoever runs
 * one gives people what they do there, and never past what these allow
 * (lib/projects/ceiling.ts, lib/spaces/ceiling.ts).
 *
 * Every page and route is under a first path segment named here, which
 * lib/route-auth-coverage.test.ts holds: a new top-level address fails
 * that test until it says which permission it asks for, or `any`.
 */

export const PERMISSIONS = [
  { id: 'chat.use', label: 'Chat', group: 'Chat' },
  { id: 'chat.share', label: 'Share chats', group: 'Chat' },
  { id: 'chat.voice', label: 'Voice', group: 'Chat' },
  { id: 'chat.briefing', label: 'Daily briefing', group: 'Chat' },

  { id: 'bots.use', label: 'Use bots', group: 'Bots' },
  { id: 'bots.make', label: 'Make bots', group: 'Bots' },
  { id: 'bots.batch', label: 'Batch jobs', group: 'Bots' },
  { id: 'bots.share', label: 'Share bots', group: 'Bots' },

  { id: 'library.use', label: 'Read', group: 'Library' },
  { id: 'library.upload', label: 'Upload files', group: 'Library' },
  { id: 'library.watches', label: 'Watches', group: 'Library' },
  { id: 'library.fileshares', label: 'File shares', group: 'Library' },

  { id: 'projects.use', label: 'Take part', group: 'Projects' },
  { id: 'projects.start', label: 'Start projects', group: 'Projects' },
  { id: 'projects.public', label: 'Make a project public', group: 'Projects' },

  { id: 'spaces.use', label: 'Take part', group: 'Spaces' },
  { id: 'spaces.start', label: 'Start spaces', group: 'Spaces' },

  { id: 'code.use', label: 'Use code spaces', group: 'Code' },
  { id: 'code.start', label: 'Start code spaces', group: 'Code' },
  { id: 'code.deployments', label: 'Deployments', group: 'Code' },
  { id: 'code.sandbox', label: 'Sandbox', group: 'Code' },

  { id: 'connectors.use', label: 'Connect their accounts', group: 'Connectors' },

  { id: 'directory.use', label: 'See people and teams', group: 'People and teams' },
  { id: 'directory.teams', label: 'Make teams', group: 'People and teams' },

  { id: 'activity.use', label: 'See their activity', group: 'Activity' },

  { id: 'organization.people', label: 'People and roles', group: 'Organization' },
  { id: 'organization.invite', label: 'Invite people', group: 'Organization' },
  { id: 'organization.sign_in', label: 'Sign-in', group: 'Organization' },
  { id: 'organization.connectors', label: 'Connectors and models', group: 'Organization' },
  { id: 'organization.settings', label: 'Settings', group: 'Organization' },
  { id: 'organization.audit', label: 'Audit and logs', group: 'Organization' },
  { id: 'organization.usage', label: 'Usage', group: 'Organization' },

  { id: 'project.read', label: 'See the plan and updates', group: 'In a project' },
  { id: 'project.ask', label: 'Ask and request', group: 'In a project' },
  { id: 'project.vote', label: 'Vote on decisions', group: 'In a project' },
  { id: 'project.deliverables', label: 'Edit deliverables', group: 'In a project' },
  { id: 'project.risks', label: 'Raise risks', group: 'In a project' },
  { id: 'project.files', label: 'Add and remove files', group: 'In a project' },
  { id: 'project.plan', label: 'Change the plan', group: 'In a project' },
  { id: 'project.updates', label: 'Post updates', group: 'In a project' },
  { id: 'project.decide', label: 'Decide asks', group: 'In a project' },
  { id: 'project.sign_off', label: 'Sign off work', group: 'In a project' },
  { id: 'project.bots', label: 'Bring in bots', group: 'In a project' },
  { id: 'project.people', label: 'Manage people', group: 'In a project' },

  { id: 'space.read', label: 'Read chats and files', group: 'In a space' },
  { id: 'space.chat', label: 'Chat', group: 'In a space' },
  { id: 'space.files', label: 'Add and remove files', group: 'In a space' },
  { id: 'space.instructions', label: 'Change instructions and tools', group: 'In a space' },
  { id: 'space.bots', label: 'Bring in bots', group: 'In a space' },
  { id: 'space.people', label: 'Manage people', group: 'In a space' },
] as const;
export type Permission = (typeof PERMISSIONS)[number]['id'];
export type PermissionGroup = (typeof PERMISSIONS)[number]['group'];

/** The groups, in the catalogue's order, each with its permissions. */
export const PERMISSION_GROUPS: { group: PermissionGroup; permissions: Permission[] }[] = [];
for (const { id, group } of PERMISSIONS) {
  const last = PERMISSION_GROUPS.at(-1);
  if (last?.group === group) last.permissions.push(id);
  else PERMISSION_GROUPS.push({ group, permissions: [id] });
}

/** The catalogue as the checklists draw it: each group with its permissions' names. */
export const PERMISSION_CHECKLIST = PERMISSION_GROUPS.map(({ group, permissions }) => ({
  group,
  permissions: permissions.map((id) => ({
    id,
    label: PERMISSIONS.find((permission) => permission.id === id)!.label,
  })),
}));

/**
 * Asked by the checks that mean "someone who runs some part of the
 * organization" (`checkAccess([ROLE_OPERATOR])`, the Organization link):
 * held by whoever holds any Organization permission. It is in no role;
 * which part of the organization an address is, and so which of those
 * permissions it asks for, is `ORGANIZATION_SECTIONS` below.
 */
export const ORGANIZATION = 'organization.manage';
export type Asked = Permission | typeof ORGANIZATION;

/** Held by the Administrator role alone: every permission there is or will be. */
export const EVERYTHING = '*';

export function isPermission(value: unknown): value is Permission {
  return PERMISSIONS.some((permission) => permission.id === value);
}

/** Whether someone holding these has this one. */
export function has(held: readonly string[], permission: Asked): boolean {
  if (held.includes(EVERYTHING) || held.includes(permission)) return true;
  return permission === ORGANIZATION && held.some((one) => one.startsWith('organization.'));
}

/** Whether someone holding these has every one asked for. */
export function hasAll(held: readonly string[], required: readonly Asked[]): boolean {
  return required.every((permission) => has(held, permission));
}

/**
 * The two role names the app asked about before there were permissions,
 * for the checks that still ask by name (lib/access.ts `checkAccess`):
 * an operator is whoever may change the organization's settings, a user
 * whoever may do anything at all. The name travels where a session does
 * not (a tool's context, a worker), and opens what is everyone's there:
 * every bot, every batch job, the organization's key. Someone who only
 * looks after people, or only reads usage, is not one.
 */
export function legacyRoles(held: readonly string[]): string[] {
  const roles: string[] = [];
  if (has(held, 'organization.settings')) roles.push('renkei-operator');
  if (held.length > 0) roles.push('renkei-user');
  return roles;
}

/** `any`: open to whoever is signed in, or reached with a credential of its own. */
type Place = Asked | 'any';

/** The first segment of an address, `/api` aside, to the permission it asks for. */
export const PERMISSION_OF_SEGMENT: Record<string, Place> = {
  // Home is the chat's feed of what needs the person.
  '': 'chat.use',
  chat: 'chat.use',
  voice: 'chat.voice',
  briefing: 'chat.briefing',
  'actionable-items': 'chat.use',
  'mail-review': 'chat.use',

  agents: 'bots.use',
  'batch-jobs': 'bots.batch',
  'batch-job-schedules': 'bots.batch',

  library: 'library.use',
  knowledge: 'library.use',
  files: 'library.use',
  fileshares: 'library.fileshares',
  uploads: 'library.upload',
  upload: 'library.upload',
  transfers: 'library.use',
  watches: 'library.watches',

  projects: 'projects.use',
  spaces: 'spaces.use',

  code: 'code.use',
  deployments: 'code.deployments',
  sandbox: 'code.sandbox',

  oauth: 'connectors.use',
  cli: 'connectors.use',
  mcp: 'connectors.use',
  'mcp-servers': 'connectors.use',
  'connector-selections': 'connectors.use',
  admanager: 'connectors.use',
  'atlassian-admin': 'connectors.use',
  'atlassian-bitbucket': 'connectors.use',
  'atlassian-confluence': 'connectors.use',
  'atlassian-jsm': 'connectors.use',
  'entra-developer': 'connectors.use',
  fabric: 'connectors.use',
  github: 'connectors.use',
  'jira-admin': 'connectors.use',
  microsoft: 'connectors.use',
  mirth: 'connectors.use',
  onbase: 'connectors.use',
  'onbase-admin': 'connectors.use',
  powerbi: 'connectors.use',
  salesforce: 'connectors.use',
  'salesforce-admin': 'connectors.use',
  webex: 'connectors.use',
  zoom: 'connectors.use',

  people: 'directory.use',
  directory: 'directory.use',
  teams: 'directory.use',

  activity: 'activity.use',

  // Which part of the organization is ORGANIZATION_SECTIONS, below.
  admin: ORGANIZATION,
  audit: 'organization.audit',
  logs: 'organization.audit',
  oidc: 'organization.sign_in',

  // A person's own account, and what is reached without a session.
  about: 'any',
  account: 'any',
  auth: 'any',
  'coach-marks': 'any',
  'csp-report': 'any',
  health: 'any',
  home: 'any',
  // An invite's link, and taking it up: for whoever holds the link.
  invite: 'any',
  invites: 'any',
  keys: 'any',
  notifications: 'any',
  open: 'any',
  preferences: 'any',
  push: 'any',
  reports: 'any',
  setup: 'any',
  'sign-in': 'any',
  'sync-progress': 'any',
  test: 'any',
  tutorials: 'any',
  webhooks: 'any',
};

/**
 * The few addresses that ask for something other than their first
 * segment does.
 */
const PERMISSION_OF_ADDRESS: Record<string, Place> = {
  // Every signed-in browser reports its own errors here; reading the logs is an administrator's.
  '/api/logs/client': 'any',
};

/**
 * Preferences is everyone's, but a section that is about one part of the
 * app asks for that part: someone with no chat has no chat models to
 * pick. A section not named here (appearance, profile, security) is
 * open to whoever is signed in.
 */
export const PERMISSION_OF_PREFERENCES: Record<string, Permission> = {
  briefing: 'chat.briefing',
  voice: 'chat.voice',
  models: 'chat.use',
  chats: 'chat.use',
  prompts: 'chat.use',
  permissions: 'chat.use',
  memory: 'chat.use',
  connectors: 'connectors.use',
  agents: 'bots.use',
  code: 'code.use',
  teams: 'directory.use',
};

/**
 * The parts of Organization, by the segment after `/admin` (a page) or
 * `/api/admin` (its routes). One not named here is a setting.
 */
export const ORGANIZATION_SECTIONS: Record<string, Permission> = {
  access: 'organization.people',
  roles: 'organization.people',
  'token-limits': 'organization.people',
  'idp-groups': 'organization.people',
  'phi-access': 'organization.people',
  requests: 'organization.people',

  invites: 'organization.invite',

  'sign-in': 'organization.sign_in',
  'sign-in-defaults': 'organization.sign_in',
  'sign-in-providers': 'organization.sign_in',
  'sign-in-branding': 'organization.sign_in',
  'oidc-claims': 'organization.sign_in',

  connectors: 'organization.connectors',
  'connector-audience': 'organization.connectors',
  'connector-availability': 'organization.connectors',
  'connector-tools': 'organization.connectors',
  'high-risk-tools': 'organization.connectors',
  'llm-models': 'organization.connectors',
  mcp: 'organization.connectors',
  'mcp-servers': 'organization.connectors',
  'organization-accounts': 'organization.connectors',
  grants: 'organization.connectors',
  admanager: 'organization.connectors',
  mirth: 'organization.connectors',
  'message-service': 'organization.connectors',

  audit: 'organization.audit',
  events: 'organization.audit',
  reports: 'organization.audit',

  usage: 'organization.usage',
};
const ORGANIZATION_SETTING: Permission = 'organization.settings';

/**
 * Where doing something asks for more than being in that part of the
 * app does: the methods, the address, the permission. The first that
 * fits is the answer; an address none fits asks what its segment does.
 */
export const PERMISSION_OF_WRITE: readonly [readonly string[], RegExp, Permission][] = [
  [['GET'], /^\/agents\/(new|builder)(\/|$)/, 'bots.make'],
  [['POST'], /^\/api\/agents(\/(import|draft))?$/, 'bots.make'],
  [['POST', 'PUT', 'PATCH'], /^\/api\/agents\/[^/]+\/(access|audience)$/, 'bots.share'],
  [['POST', 'PUT', 'PATCH'], /^\/api\/chat\/chats\/[^/]+\/grants$/, 'chat.share'],
  [['POST'], /^\/api\/projects$/, 'projects.start'],
  [['POST'], /^\/api\/spaces$/, 'spaces.start'],
  [['POST'], /^\/api\/code\/spaces$/, 'code.start'],
  [['POST'], /^\/api\/teams$/, 'directory.teams'],
];

/**
 * What an address asks for, or null for one nothing here names. `method`
 * is the request's; a page is a GET.
 */
export function permissionOfPath(pathname: string, method = 'GET'): Place | null {
  const address = pathname.split('?')[0]!;
  if (Object.hasOwn(PERMISSION_OF_ADDRESS, address)) return PERMISSION_OF_ADDRESS[address]!;
  for (const [methods, pattern, permission] of PERMISSION_OF_WRITE) {
    if (methods.includes(method) && pattern.test(address)) return permission;
  }
  const segments = address.split('/').filter(Boolean);
  const api = segments[0] === 'api';
  if (segments[0] === 'preferences' && Object.hasOwn(PERMISSION_OF_PREFERENCES, segments[1] ?? ''))
    return PERMISSION_OF_PREFERENCES[segments[1]!]!;
  // `/api` alone is no address of anything; `/` alone is home.
  if (api && segments.length === 1) return null;
  const [segment = '', section] = api ? segments.slice(1) : segments;
  if (!Object.hasOwn(PERMISSION_OF_SEGMENT, segment)) return null;
  // Organization's own front page is for whoever runs any part of it.
  if (segment === 'admin' && section !== undefined) {
    return Object.hasOwn(ORGANIZATION_SECTIONS, section)
      ? ORGANIZATION_SECTIONS[section]!
      : ORGANIZATION_SETTING;
  }
  return PERMISSION_OF_SEGMENT[segment]!;
}

/**
 * Whether someone holding these may come to this address. An address
 * nothing names is refused to everyone but an administrator: what nobody
 * placed is nobody's.
 */
export function mayUse(held: readonly string[], pathname: string | null, method = 'GET'): boolean {
  if (held.includes(EVERYTHING)) return true;
  if (pathname === null) return false;
  const place = permissionOfPath(pathname, method);
  if (place === null) return false;
  return place === 'any' || has(held, place);
}

/** Where each part of the app starts, in the order a person is sent to the first they have. */
const HOMES: readonly [Asked, string][] = [
  ['chat.use', '/'],
  ['projects.use', '/projects'],
  ['spaces.use', '/spaces'],
  ['library.use', '/library'],
  ['bots.use', '/agents'],
  ['code.use', '/code'],
  [ORGANIZATION, '/admin'],
  ['activity.use', '/activity'],
];

/** The page someone is sent to when the one they asked for is not theirs. */
export function landingFor(held: readonly string[]): string {
  return HOMES.find(([permission]) => has(held, permission))?.[1] ?? '/preferences';
}
