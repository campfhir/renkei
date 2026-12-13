import {
  accountPlaces,
  columnPlaces,
  countText,
  isHere,
  searchPlaces,
  type NavFacts,
  type NavPlace,
} from './nav.model';

const PERSON: NavFacts = {
  isOperator: false,
  pendingChanges: null,
  fabricConnected: false,
  toursEnabled: false,
};
const OPERATOR: NavFacts = { ...PERSON, isOperator: true, pendingChanges: 0 };

const labels = (places: NavPlace[]) => places.map((place) => place.label);
const column = (facts: NavFacts, pathname = '/') => labels(columnPlaces(facts, pathname));
const account = (facts: NavFacts) => accountPlaces(facts).map(labels);
const place = (label: string, facts = PERSON, pathname = '/') => {
  const found = columnPlaces(facts, pathname).find((row) => row.label === label);
  if (!found) throw new Error(`no ${label} row`);
  return found;
};

describe('the column', () => {
  it('is six places for a person, in one list', () => {
    expect(column(PERSON)).toEqual([
      'Home',
      'New chat',
      'Bots',
      'Library',
      'Projects',
      'Spaces',
      'Code',
    ]);
  });

  it('shows an operator the same six while no change waits for approval', () => {
    expect(column(OPERATOR)).toEqual(column(PERSON));
  });

  it('adds Changes, counting what waits, once a change waits for an operator', () => {
    const facts = { ...OPERATOR, pendingChanges: 3 };
    expect(column(facts).at(-1)).toBe('Changes');
    expect(place('Changes', facts).badge).toEqual({ count: 3, label: '3 waiting for approval' });
  });

  it('keeps Changes while the operator is on its page, with nothing left waiting', () => {
    expect(column(OPERATOR, '/changes')).toContain('Changes');
    expect(place('Changes', OPERATOR, '/changes').badge).toBeUndefined();
  });

  it('never shows Changes to someone who cannot approve them', () => {
    expect(column({ ...PERSON, pendingChanges: 3 }, '/changes')).not.toContain('Changes');
  });
});

describe('which row a path is on', () => {
  const on = (label: string, pathname: string) => isHere(place(label), pathname);

  it('is Home only on the home page itself', () => {
    expect(on('Home', '/')).toBe(true);
    expect(on('Home', '/agents')).toBe(false);
  });

  it('is never New chat: a chat the person is in is lit in their list of chats', () => {
    for (const path of ['/chat/abc', '/spaces/1', '/chat/memory', '/chat/artifacts']) {
      expect(on('New chat', path)).toBe(false);
    }
  });

  it('marks New chat as a press that makes something, so it is never fetched ahead', () => {
    expect(place('New chat').creates).toBe(true);
    expect(place('Home').creates).toBeUndefined();
  });

  it('is Library on its own address and on Knowledge, Artifacts and Files', () => {
    for (const path of [
      '/library',
      '/knowledge',
      '/knowledge/sources',
      '/chat/artifacts',
      '/files',
    ]) {
      expect(on('Library', path)).toBe(true);
    }
    expect(on('Library', '/agents')).toBe(false);
  });

  it('is Spaces under a space and Code under a code space', () => {
    expect(on('Spaces', '/spaces/1')).toBe(true);
    expect(on('Code', '/code/1')).toBe(true);
    expect(on('Code', '/codes')).toBe(false);
  });

  it('does not mind a trailing slash', () => {
    expect(on('Bots', '/agents/')).toBe(true);
  });
});

describe('the account menu', () => {
  it('holds what a person sets up, what is kept for them, their records, and About', () => {
    expect(account(PERSON)).toEqual([
      ['Notifications', 'Preferences', 'Connectors'],
      ['Prompt libraries', 'Memory'],
      ['Batch jobs', 'Tools', 'My usage', 'Activity'],
      ['About'],
    ]);
  });

  it('offers Tutorials while the organization has the tours on', () => {
    expect(account({ ...PERSON, toursEnabled: true })[0]).toContain('Tutorials');
  });

  it('offers Fabric to someone who connected it', () => {
    expect(account({ ...PERSON, fabricConnected: true })[1]).toEqual([
      'Prompt libraries',
      'Memory',
      'Fabric',
    ]);
  });

  it('gives an operator the Organization page and Changes, whether or not any wait', () => {
    expect(account(OPERATOR).at(-2)).toEqual(['Organization', 'Changes']);
  });
});

describe('what the search finds', () => {
  it('finds the Library and its three pages by the names people know', () => {
    const found = labels(searchPlaces(PERSON));
    for (const name of ['Library', 'Knowledge', 'Artifacts', 'Files', 'New chat', 'Memory']) {
      expect(found).toContain(name);
    }
  });

  it('lists each address once, Changes included for an operator', () => {
    const hrefs = searchPlaces({ ...OPERATOR, pendingChanges: 2 }).map((row) => row.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs).toContain('/changes');
  });
});

describe('a badge', () => {
  it('shows the count, and 99+ past two digits', () => {
    expect(countText(7)).toBe('7');
    expect(countText(99)).toBe('99');
    expect(countText(100)).toBe('99+');
  });
});
