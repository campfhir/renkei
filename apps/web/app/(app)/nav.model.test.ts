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
  toursEnabled: false,
  hasCodeHost: true,
  seesBatchJobs: false,
};
const OPERATOR: NavFacts = { ...PERSON, isOperator: true };

const labels = (places: NavPlace[]) => places.map((place) => place.label);
const column = (facts: NavFacts = PERSON) => labels(columnPlaces(facts));
const account = (facts: NavFacts) => accountPlaces(facts).map(labels);
const place = (label: string) => {
  const found = columnPlaces(PERSON).find((row) => row.label === label);
  if (!found) throw new Error(`no ${label} row`);
  return found;
};

describe('the menu of someone who may use only some of the app', () => {
  const facts = {
    isOperator: false,
    toursEnabled: true,
    hasCodeHost: true,
    seesBatchJobs: true,
    permissions: ['projects.use'],
  };

  it('has a row for what they were given and none for the rest', () => {
    expect(columnPlaces(facts).map((place) => place.label)).toEqual(['Projects']);
  });

  it('keeps their own account behind the avatar, and drops a group left empty', () => {
    expect(accountPlaces(facts).map((group) => group.map((place) => place.label))).toEqual([
      ['Notifications', 'Preferences', 'Tutorials'],
      ['About'],
    ]);
  });

  it('finds nothing in the search that they could not open', () => {
    const found = searchPlaces(facts).map((place) => place.href);
    expect(found).toContain('/projects');
    expect(found).not.toContain('/library');
    expect(found).not.toContain('/files');
    expect(found).not.toContain('/activity');
  });

  it('is the whole menu for an administrator', () => {
    const everything = { ...facts, permissions: ['*'] };
    expect(columnPlaces(everything)).toEqual(columnPlaces({ hasCodeHost: true }));
    expect(columnPlaces(everything).length).toBeGreaterThan(5);
  });
});

describe('the column', () => {
  it('is six places for a person, in one list', () => {
    expect(column()).toEqual(['Home', 'New chat', 'Bots', 'Library', 'Projects', 'Spaces', 'Code']);
  });

  it('has no Code for someone with neither Bitbucket nor GitHub connected, and the search finds none', () => {
    const without = { ...PERSON, hasCodeHost: false };
    expect(column(without)).not.toContain('Code');
    expect(searchPlaces(without).map((row) => row.href)).not.toContain('/code');
  });
});

describe('which row a path is on', () => {
  const on = (label: string, pathname: string) => isHere(place(label), pathname);

  it('is Home only on the home page itself', () => {
    expect(on('Home', '/')).toBe(true);
    expect(on('Home', '/agents')).toBe(false);
  });

  it('is never New chat: a chat the person is in is lit in their list of chats', () => {
    for (const path of ['/chat/abc', '/spaces/1', '/preferences/memory', '/chat/artifacts']) {
      expect(on('New chat', path)).toBe(false);
    }
  });

  it('marks New chat as a press that makes something, so it is never fetched ahead', () => {
    expect(place('New chat').creates).toBe(true);
    expect(place('Home').creates).toBeUndefined();
  });

  it('is Library on its own address, on Knowledge’s old ones and on Artifacts and Files', () => {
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
  it('holds what a person sets up, their records, and About', () => {
    expect(account(PERSON)).toEqual([['Notifications', 'Preferences'], ['Activity'], ['About']]);
  });

  it('leaves Connectors, Prompt libraries and Memory to Preferences, and usage to Activity', () => {
    const rows = account({ ...OPERATOR, toursEnabled: true, seesBatchJobs: true }).flat();
    for (const name of ['Connectors', 'Prompt libraries', 'Memory', 'My usage']) {
      expect(rows).not.toContain(name);
    }
  });

  it('offers Batch jobs only to a person it is shown to', () => {
    expect(account({ ...PERSON, seesBatchJobs: true })[1]).toEqual(['Batch jobs', 'Activity']);
    expect(searchPlaces(PERSON).map((row) => row.label)).not.toContain('Batch jobs');
  });

  it('offers Tutorials while the organization has the tours on', () => {
    expect(account({ ...PERSON, toursEnabled: true })[0]).toContain('Tutorials');
  });

  it('gives an operator the Organization page', () => {
    expect(account(OPERATOR).at(-2)).toEqual(['Organization']);
  });
});

describe('what the search finds', () => {
  it('finds the Library and the pages it links to by the names people know', () => {
    const found = labels(searchPlaces(PERSON));
    for (const name of ['Library', 'Artifacts', 'Files', 'New chat']) {
      expect(found).toContain(name);
    }
  });

  it('finds the Preferences sections people ask for by name, each at its own page', () => {
    const found = new Map(searchPlaces(PERSON).map((row) => [row.label, row.href]));
    expect(found.get('Connectors')).toBe('/preferences/connectors');
    expect(found.get('Prompt libraries')).toBe('/preferences/prompts');
    expect(found.get('Memory')).toBe('/preferences/memory');
  });

  it('lists each address once', () => {
    const hrefs = searchPlaces(OPERATOR).map((row) => row.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe('a badge', () => {
  it('shows the count, and 99+ past two digits', () => {
    expect(countText(7)).toBe('7');
    expect(countText(99)).toBe('99');
    expect(countText(100)).toBe('99+');
  });
});
