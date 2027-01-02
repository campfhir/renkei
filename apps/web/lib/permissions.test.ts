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

const USER = PERMISSIONS.filter((permission) => permission.group === 'Use').map(({ id }) => id);

describe('holding a permission', () => {
  it('is having it by name, or having everything', () => {
    expect(has(['projects.use'], 'projects.use')).toBe(true);
    expect(has(['projects.use'], 'chat.use')).toBe(false);
    expect(has(['*'], 'organization.manage')).toBe(true);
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
    expect(permissionOfPath('/admin/access')).toBe('organization.manage');
    // A browser reports its own errors, whoever is signed in; the logs themselves are not theirs.
    expect(permissionOfPath('/api/logs/client')).toBe('any');
    expect(permissionOfPath('/api/logs/search')).toBe('organization.manage');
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
    const known = new Set<string>([...PERMISSIONS.map(({ id }) => id), 'any']);
    expect(Object.values(PERMISSION_OF_SEGMENT).filter((place) => !known.has(place))).toEqual([]);
  });
});

describe('whether a person may come to an address', () => {
  it('lets an administrator go anywhere, a new address included', () => {
    expect(mayUse(['*'], '/something-new')).toBe(true);
    expect(mayUse(['*'], null)).toBe(true);
  });

  it('lets someone with the User role into every part of the app but the organization’s', () => {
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
    expect(landingFor(['organization.manage'])).toBe('/admin');
    expect(landingFor([])).toBe('/preferences');
  });

  it('is always a page they may use', () => {
    for (const held of [['*'], [], ['projects.use'], ['directory.use'], ['connectors.use']]) {
      expect(mayUse(held, landingFor(held))).toBe(true);
    }
  });
});

describe('the role names older checks ask by', () => {
  it('calls whoever may manage the organization an operator, and anyone with a permission a user', () => {
    expect(legacyRoles(['*'])).toEqual(['renkei-operator', 'renkei-user']);
    expect(legacyRoles(['organization.manage'])).toEqual(['renkei-operator', 'renkei-user']);
    expect(legacyRoles(['projects.use'])).toEqual(['renkei-user']);
    expect(legacyRoles([])).toEqual([]);
  });
});
