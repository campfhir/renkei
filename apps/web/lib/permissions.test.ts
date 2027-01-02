import {
  has,
  hasAll,
  landingFor,
  legacyRoles,
  mayUse,
  permissionOfPath,
  PERMISSIONS,
  PERMISSION_OF_PREFERENCES,
  PERMISSION_OF_SEGMENT,
} from './permissions';

/** Everything but the organization's: what a member of staff might hold. */
const USER = PERMISSIONS.filter((permission) => permission.group !== 'Organization').map(
  ({ id }) => id
);

describe('holding a permission', () => {
  it('is having it by name, or having everything', () => {
    expect(has(['projects.use'], 'projects.use')).toBe(true);
    expect(has(['projects.use'], 'chat.use')).toBe(false);
    expect(has(['*'], 'organization.manage')).toBe(true);
    // Running any part of the organization is managing it, as far as its front page goes.
    expect(has(['organization.usage'], 'organization.manage')).toBe(true);
    expect(has(['chat.use'], 'organization.manage')).toBe(false);
    expect(has([], 'chat.use')).toBe(false);
  });

  it('is having every one of several asked for at once', () => {
    expect(hasAll(['projects.use', 'chat.use'], ['projects.use', 'chat.use'])).toBe(true);
    expect(hasAll(['projects.use'], ['projects.use', 'chat.use'])).toBe(false);
    expect(hasAll([], [])).toBe(true);
  });
});

describe('which permission an address asks for', () => {
  it('reads a page and its API route the same', () => {
    expect(permissionOfPath('/projects/abc')).toBe('projects.use');
    expect(permissionOfPath('/api/projects/abc/items?x=1')).toBe('projects.use');
    // A browser reports its own errors, whoever is signed in; the logs themselves are not theirs.
    expect(permissionOfPath('/api/logs/client')).toBe('any');
    expect(permissionOfPath('/api/logs/search')).toBe('organization.audit');
  });

  it('asks each part of Organization for its own permission, and its front page for any', () => {
    expect(permissionOfPath('/admin')).toBe('organization.manage');
    expect(permissionOfPath('/admin/access')).toBe('organization.people');
    expect(permissionOfPath('/api/admin/access/bob')).toBe('organization.people');
    expect(permissionOfPath('/admin/invites')).toBe('organization.invite');
    expect(permissionOfPath('/admin/sign-in')).toBe('organization.sign_in');
    expect(permissionOfPath('/api/admin/connectors/jira')).toBe('organization.connectors');
    expect(permissionOfPath('/admin/audit')).toBe('organization.audit');
    expect(permissionOfPath('/admin/usage')).toBe('organization.usage');
    // A part nothing lists is a setting.
    expect(permissionOfPath('/admin/storage')).toBe('organization.settings');
    expect(mayUse(['organization.people'], '/admin')).toBe(true);
    expect(mayUse(['organization.people'], '/admin/roles')).toBe(true);
    expect(mayUse(['organization.people'], '/admin/storage')).toBe(false);
    expect(mayUse(['organization.usage'], '/api/admin/access/bob', 'PUT')).toBe(false);
  });

  it('asks more of an address for making or sharing than for looking', () => {
    expect(permissionOfPath('/api/agents')).toBe('bots.use');
    expect(permissionOfPath('/api/agents', 'POST')).toBe('bots.make');
    expect(permissionOfPath('/agents/new')).toBe('bots.make');
    expect(permissionOfPath('/api/agents/a1/access', 'PUT')).toBe('bots.share');
    expect(permissionOfPath('/api/agents/a1/access')).toBe('bots.use');
    expect(permissionOfPath('/api/projects', 'POST')).toBe('projects.start');
    expect(permissionOfPath('/api/projects/p1/items', 'POST')).toBe('projects.use');
    expect(permissionOfPath('/api/spaces', 'POST')).toBe('spaces.start');
    expect(permissionOfPath('/api/code/spaces', 'POST')).toBe('code.start');
    expect(permissionOfPath('/api/teams', 'POST')).toBe('directory.teams');
    expect(mayUse(['projects.use'], '/api/projects', 'POST')).toBe(false);
    expect(mayUse(['projects.use', 'projects.start'], '/api/projects', 'POST')).toBe(true);
  });

  it('puts the home page with chat, and asks nothing for a person’s own account', () => {
    expect(permissionOfPath('/')).toBe('chat.use');
    expect(permissionOfPath('/preferences')).toBe('any');
    expect(permissionOfPath('/preferences/security')).toBe('any');
    expect(permissionOfPath('/api/preferences')).toBe('any');
  });

  it('a Preferences section about one part of the app asks for that part', () => {
    expect(permissionOfPath('/preferences/connectors')).toBe('connectors.use');
    expect(permissionOfPath('/preferences/agents')).toBe('bots.use');
    expect(permissionOfPath('/preferences/prompts/abc')).toBe('chat.use');
    expect(mayUse(['projects.use'], '/preferences/memory')).toBe(false);
    expect(mayUse(['projects.use'], '/preferences/profile')).toBe(true);
    const known = new Set<string>(PERMISSIONS.map(({ id }) => id));
    expect(Object.values(PERMISSION_OF_PREFERENCES).filter((place) => !known.has(place))).toEqual(
      []
    );
  });

  it('has no answer for an address nothing lists', () => {
    expect(permissionOfPath('/something-new')).toBeNull();
    expect(permissionOfPath('/api')).toBeNull();
    expect(permissionOfPath('/constructor')).toBeNull();
    expect(permissionOfPath('/api/toString')).toBeNull();
  });

  it('asks only for permissions there are', () => {
    const known = new Set<string>([
      ...PERMISSIONS.map(({ id }) => id),
      'any',
      'organization.manage',
    ]);
    expect(Object.values(PERMISSION_OF_SEGMENT).filter((place) => !known.has(place))).toEqual([]);
  });
});

describe('whether a person may come to an address', () => {
  it('lets an administrator go anywhere, a new address included', () => {
    expect(mayUse(['*'], '/something-new')).toBe(true);
    expect(mayUse(['*'], null)).toBe(true);
  });

  it('lets someone with every permission but the organization’s into every part of the app but the organization’s', () => {
    for (const path of ['/', '/chat/new', '/projects', '/api/library', '/code', '/preferences']) {
      expect(mayUse(USER, path)).toBe(true);
    }
    expect(mayUse(USER, '/admin')).toBe(false);
    expect(mayUse(USER, '/api/admin/access/bob')).toBe(false);
  });

  it('lets someone who may only use Projects into Projects and their own account', () => {
    const held = ['projects.use'];
    expect(mayUse(held, '/projects')).toBe(true);
    expect(mayUse(held, '/api/projects/1')).toBe(true);
    expect(mayUse(held, '/preferences')).toBe(true);
    expect(mayUse(held, '/')).toBe(false);
    expect(mayUse(held, '/api/chat/chats')).toBe(false);
  });

  it('refuses everyone else an address nothing names, or none at all', () => {
    expect(mayUse(USER, '/something-new')).toBe(false);
    expect(mayUse(USER, null)).toBe(false);
  });

  it('lets someone with no permission reach only their own account', () => {
    expect(mayUse([], '/preferences')).toBe(true);
    expect(mayUse([], '/projects')).toBe(false);
  });
});

describe('where someone is sent when a page is not theirs', () => {
  it('is home for an administrator and for anyone with chat', () => {
    expect(landingFor(['*'])).toBe('/');
    expect(landingFor(['projects.use', 'chat.use'])).toBe('/');
  });

  it('is the first part they have, and their preferences when they have none', () => {
    expect(landingFor(['library.use', 'projects.use'])).toBe('/projects');
    expect(landingFor(['organization.usage'])).toBe('/admin');
    expect(landingFor([])).toBe('/preferences');
  });

  it('is always a page they may use', () => {
    for (const held of [['*'], [], ['projects.use'], ['directory.use'], ['connectors.use']]) {
      expect(mayUse(held, landingFor(held))).toBe(true);
    }
  });
});

describe('the role names older checks ask by', () => {
  it('calls whoever may change the organization’s settings an operator, and anyone with a permission a user', () => {
    expect(legacyRoles(['*'])).toEqual(['renkei-operator', 'renkei-user']);
    expect(legacyRoles(['organization.settings'])).toEqual(['renkei-operator', 'renkei-user']);
    expect(legacyRoles(['organization.people'])).toEqual(['renkei-user']);
    expect(legacyRoles(['projects.use'])).toEqual(['renkei-user']);
    expect(legacyRoles([])).toEqual([]);
  });
});
