/**
 * The parts of the app a person may be given, and which part an address
 * belongs to.
 *
 * What a person may use is theirs, not their sign-in's: a list of these
 * areas on their `person_access` row, copied to each session, where null
 * is all of them (everyone the organization's own provider vouches for,
 * until an administrator says otherwise). A role is a separate question
 * the route still asks for itself; an area only says whether the person
 * comes this way at all.
 *
 * Every page and route is under a first path segment named here, which
 * lib/route-auth-coverage.test.ts holds: a new top-level address fails
 * that test until it is given an area, or `any`.
 */

export const AREAS = [
  'chat',
  'bots',
  'library',
  'projects',
  'spaces',
  'code',
  'connections',
  'directory',
  'activity',
  'admin',
] as const;
export type Area = (typeof AREAS)[number];

export function isArea(value: unknown): value is Area {
  return AREAS.some((area) => area === value);
}

export const AREA_LABELS: Record<Area, string> = {
  chat: 'Chat',
  bots: 'Bots',
  library: 'Library',
  projects: 'Projects',
  spaces: 'Spaces',
  code: 'Code',
  connections: 'Connectors',
  directory: 'People and teams',
  activity: 'Activity',
  admin: 'Organization',
};

/** The areas an administrator gives by hand: Organization comes with the administrator role. */
export const GIVEN_AREAS: readonly Area[] = AREAS.filter((area) => area !== 'admin');

/** `any`: open to whoever is signed in, or reached with a credential of its own. */
type Place = Area | 'any';

/** The first segment of an address, `/api` aside, to what it is part of. */
export const AREA_OF_SEGMENT: Record<string, Place> = {
  // Home is the chat's feed of what needs the person.
  '': 'chat',
  chat: 'chat',
  voice: 'chat',
  briefing: 'chat',
  'actionable-items': 'chat',
  'mail-review': 'chat',

  agents: 'bots',
  'batch-jobs': 'bots',
  'batch-job-schedules': 'bots',

  library: 'library',
  knowledge: 'library',
  files: 'library',
  fileshares: 'library',
  uploads: 'library',
  upload: 'library',
  transfers: 'library',
  watches: 'library',

  projects: 'projects',
  spaces: 'spaces',

  code: 'code',
  deployments: 'code',
  sandbox: 'code',

  oauth: 'connections',
  cli: 'connections',
  mcp: 'connections',
  'mcp-servers': 'connections',
  'connector-selections': 'connections',
  admanager: 'connections',
  'atlassian-admin': 'connections',
  'atlassian-bitbucket': 'connections',
  'atlassian-confluence': 'connections',
  'atlassian-jsm': 'connections',
  'entra-developer': 'connections',
  fabric: 'connections',
  github: 'connections',
  'jira-admin': 'connections',
  microsoft: 'connections',
  mirth: 'connections',
  onbase: 'connections',
  'onbase-admin': 'connections',
  powerbi: 'connections',
  salesforce: 'connections',
  'salesforce-admin': 'connections',
  webex: 'connections',
  zoom: 'connections',

  people: 'directory',
  directory: 'directory',
  teams: 'directory',

  activity: 'activity',

  admin: 'admin',
  audit: 'admin',
  logs: 'admin',
  oidc: 'admin',

  // A person's own account, and what is reached without a session.
  about: 'any',
  account: 'any',
  auth: 'any',
  'coach-marks': 'any',
  'csp-report': 'any',
  health: 'any',
  home: 'any',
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

/** What an address is part of, or null for one nothing here names. */
export function placeOfPath(pathname: string): Place | null {
  const segments = pathname.split('?')[0]!.split('/').filter(Boolean);
  const api = segments[0] === 'api';
  // `/api` alone is no address of anything; `/` alone is home.
  if (api && segments.length === 1) return null;
  const segment = (api ? segments[1] : segments[0]) ?? '';
  return Object.hasOwn(AREA_OF_SEGMENT, segment) ? AREA_OF_SEGMENT[segment]! : null;
}

/**
 * Whether someone with these areas may come to this address. Null areas
 * are all of them. An address nothing names is refused to anyone whose
 * areas are listed: what nobody placed is nobody's.
 */
export function mayUse(areas: readonly string[] | null, pathname: string | null): boolean {
  if (areas === null) return true;
  if (pathname === null) return false;
  const place = placeOfPath(pathname);
  if (place === null) return false;
  return place === 'any' || areas.includes(place);
}

/** Where each area starts, in the order a person is sent to the first they have. */
const AREA_HOMES: readonly [Area, string][] = [
  ['chat', '/'],
  ['projects', '/projects'],
  ['spaces', '/spaces'],
  ['library', '/library'],
  ['bots', '/agents'],
  ['code', '/code'],
  ['admin', '/admin'],
  ['activity', '/activity'],
];

/** The page someone is sent to when the one they asked for is not theirs. */
export function landingFor(areas: readonly string[] | null): string {
  if (areas === null) return '/';
  return AREA_HOMES.find(([area]) => areas.includes(area))?.[1] ?? '/preferences';
}

/** The areas of a session: what the person was given, and Organization with the administrator role. */
export function sessionAreas(
  given: readonly string[] | null,
  isAdministrator: boolean
): string[] | null {
  if (given === null) return null;
  const areas = given.filter(isArea);
  return isAdministrator && !areas.includes('admin') ? [...areas, 'admin'] : areas;
}
