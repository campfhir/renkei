import { AREA_OF_SEGMENT, landingFor, mayUse, placeOfPath, sessionAreas } from './areas';

describe('which part of the app an address is', () => {
  it('reads a page and its API route as the same part', () => {
    expect(placeOfPath('/projects/abc')).toBe('projects');
    expect(placeOfPath('/api/projects/abc/items?x=1')).toBe('projects');
  });

  it('puts the home page with chat, and a person’s own account with nobody', () => {
    expect(placeOfPath('/')).toBe('chat');
    expect(placeOfPath('/preferences/connectors')).toBe('any');
  });

  it('has no name for an address nothing lists', () => {
    expect(placeOfPath('/something-new')).toBeNull();
    expect(placeOfPath('/api')).toBeNull();
  });

  it('is not fooled by a segment that is a property of every object', () => {
    expect(placeOfPath('/constructor')).toBeNull();
    expect(placeOfPath('/api/toString')).toBeNull();
  });
});

describe('whether a person may come to an address', () => {
  it('lets someone with every area go anywhere, a new address included', () => {
    expect(mayUse(null, '/something-new')).toBe(true);
    expect(mayUse(null, null)).toBe(true);
  });

  it('lets someone given Projects into Projects and their own account, and nowhere else', () => {
    const areas = ['projects'];
    expect(mayUse(areas, '/projects')).toBe(true);
    expect(mayUse(areas, '/api/projects/1')).toBe(true);
    expect(mayUse(areas, '/preferences')).toBe(true);
    expect(mayUse(areas, '/')).toBe(false);
    expect(mayUse(areas, '/api/chat/chats')).toBe(false);
    expect(mayUse(areas, '/admin')).toBe(false);
  });

  it('refuses someone with listed areas an address nothing names, or none at all', () => {
    expect(mayUse(['projects'], '/something-new')).toBe(false);
    expect(mayUse(['projects'], null)).toBe(false);
  });

  it('lets someone given nothing reach only their own account', () => {
    expect(mayUse([], '/preferences')).toBe(true);
    expect(mayUse([], '/projects')).toBe(false);
  });
});

describe('where someone is sent when a page is not theirs', () => {
  it('is home for someone with every area or with chat', () => {
    expect(landingFor(null)).toBe('/');
    expect(landingFor(['projects', 'chat'])).toBe('/');
  });

  it('is the first area they have, and their preferences when they have none', () => {
    expect(landingFor(['library', 'projects'])).toBe('/projects');
    expect(landingFor(['admin'])).toBe('/admin');
    expect(landingFor([])).toBe('/preferences');
  });

  it('is always a page they may use', () => {
    for (const areas of [null, [], ['projects'], ['directory'], ['connections'], ['admin']]) {
      expect(mayUse(areas, landingFor(areas))).toBe(true);
    }
  });
});

describe('the areas a session carries', () => {
  it('keeps every area for someone who has them all, administrator or not', () => {
    expect(sessionAreas(null, false)).toBeNull();
    expect(sessionAreas(null, true)).toBeNull();
  });

  it('adds Organization for an administrator whose areas are listed', () => {
    expect(sessionAreas(['projects'], true)).toEqual(['projects', 'admin']);
    expect(sessionAreas(['projects'], false)).toEqual(['projects']);
  });

  it('drops a name that is no area', () => {
    expect(sessionAreas(['projects', 'everything'], false)).toEqual(['projects']);
  });
});

it('names each segment once in lower case', () => {
  for (const segment of Object.keys(AREA_OF_SEGMENT)) expect(segment).toBe(segment.toLowerCase());
});
