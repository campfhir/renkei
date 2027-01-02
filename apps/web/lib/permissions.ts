/**
 * The permissions there are, and which one an address asks for.
 *
 * What a person may do is theirs, not their sign-in's. A role is a name
 * and a list of these permissions (the `roles` table, edited on
 * Organization › Roles); a person holds any number of roles, and may do
 * what those add up to. A session carries that list. Every check in the
 * app comes down to `has` below, through lib/access.ts.
 *
 * The catalogue is code, because a permission means something only where
 * code asks for it. Today each is the use of one part of the app, and
 * the administration of the organization. A finer one (making a project,
 * giving roles) is a new entry here and a `requirePermissions` where the
 * thing is done: nothing else changes.
 *
 * Every page and route is under a first path segment named here, which
 * lib/route-auth-coverage.test.ts holds: a new top-level address fails
 * that test until it says which permission it asks for, or `any`.
 */

export const PERMISSIONS = [
  { id: 'chat.use', label: 'Chat', group: 'Use' },
  { id: 'bots.use', label: 'Bots', group: 'Use' },
  { id: 'library.use', label: 'Library', group: 'Use' },
  { id: 'projects.use', label: 'Projects', group: 'Use' },
  { id: 'spaces.use', label: 'Spaces', group: 'Use' },
  { id: 'code.use', label: 'Code', group: 'Use' },
  { id: 'connectors.use', label: 'Connectors', group: 'Use' },
  { id: 'directory.use', label: 'People and teams', group: 'Use' },
  { id: 'activity.use', label: 'Activity', group: 'Use' },
  { id: 'organization.manage', label: 'Manage the organization', group: 'Organization' },
] as const;
export type Permission = (typeof PERMISSIONS)[number]['id'];

/** Held by the Administrator role alone: every permission there is or will be. */
export const EVERYTHING = '*';

export function isPermission(value: unknown): value is Permission {
  return PERMISSIONS.some((permission) => permission.id === value);
}

/** Whether someone holding these has this one. */
export function has(held: readonly string[], permission: Permission): boolean {
  return held.includes(EVERYTHING) || held.includes(permission);
}

/** Whether someone holding these has every one asked for. */
export function hasAll(held: readonly string[], required: readonly Permission[]): boolean {
  return required.every((permission) => has(held, permission));
}

/**
 * The two role names the app asked about before there were permissions,
 * for the checks that still ask by name (lib/access.ts `checkAccess`):
 * an operator is whoever may manage the organization, a user whoever may
 * do anything at all.
 */
export function legacyRoles(held: readonly string[]): string[] {
  const roles: string[] = [];
  if (has(held, 'organization.manage')) roles.push('renkei-operator');
  if (held.length > 0) roles.push('renkei-user');
  return roles;
}

/** `any`: open to whoever is signed in, or reached with a credential of its own. */
type Place = Permission | 'any';

/** The first segment of an address, `/api` aside, to the permission it asks for. */
export const PERMISSION_OF_SEGMENT: Record<string, Place> = {
  // Home is the chat's feed of what needs the person.
  '': 'chat.use',
  chat: 'chat.use',
  voice: 'chat.use',
  briefing: 'chat.use',
  'actionable-items': 'chat.use',
  'mail-review': 'chat.use',

  agents: 'bots.use',
  'batch-jobs': 'bots.use',
  'batch-job-schedules': 'bots.use',

  library: 'library.use',
  knowledge: 'library.use',
  files: 'library.use',
  fileshares: 'library.use',
  uploads: 'library.use',
  upload: 'library.use',
  transfers: 'library.use',
  watches: 'library.use',

  projects: 'projects.use',
  spaces: 'spaces.use',

  code: 'code.use',
  deployments: 'code.use',
  sandbox: 'code.use',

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

  admin: 'organization.manage',
  audit: 'organization.manage',
  logs: 'organization.manage',
  oidc: 'organization.manage',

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
  briefing: 'chat.use',
  voice: 'chat.use',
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

/** What an address asks for, or null for one nothing here names. */
export function permissionOfPath(pathname: string): Place | null {
  const address = pathname.split('?')[0]!;
  if (Object.hasOwn(PERMISSION_OF_ADDRESS, address)) return PERMISSION_OF_ADDRESS[address]!;
  const segments = address.split('/').filter(Boolean);
  const api = segments[0] === 'api';
  if (segments[0] === 'preferences' && Object.hasOwn(PERMISSION_OF_PREFERENCES, segments[1] ?? ''))
    return PERMISSION_OF_PREFERENCES[segments[1]!]!;
  // `/api` alone is no address of anything; `/` alone is home.
  if (api && segments.length === 1) return null;
  const segment = (api ? segments[1] : segments[0]) ?? '';
  return Object.hasOwn(PERMISSION_OF_SEGMENT, segment) ? PERMISSION_OF_SEGMENT[segment]! : null;
}

/**
 * Whether someone holding these may come to this address. An address
 * nothing names is refused to everyone but an administrator: what nobody
 * placed is nobody's.
 */
export function mayUse(held: readonly string[], pathname: string | null): boolean {
  if (held.includes(EVERYTHING)) return true;
  if (pathname === null) return false;
  const place = permissionOfPath(pathname);
  if (place === null) return false;
  return place === 'any' || held.includes(place);
}

/** Where each part of the app starts, in the order a person is sent to the first they have. */
const HOMES: readonly [Permission, string][] = [
  ['chat.use', '/'],
  ['projects.use', '/projects'],
  ['spaces.use', '/spaces'],
  ['library.use', '/library'],
  ['bots.use', '/agents'],
  ['code.use', '/code'],
  ['organization.manage', '/admin'],
  ['activity.use', '/activity'],
];

/** The page someone is sent to when the one they asked for is not theirs. */
export function landingFor(held: readonly string[]): string {
  return HOMES.find(([permission]) => has(held, permission))?.[1] ?? '/preferences';
}
