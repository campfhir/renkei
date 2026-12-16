import {
  canChoose,
  chooseCall,
  crumbs,
  emptyLine,
  initPicker,
  listOf,
  optionsUrl,
  pickerReducer,
  type PickerAction,
  type PickerState,
} from './folder-picker.model';

const SITE = { id: 'site-1', name: 'Intranet' };
const LIBRARY = { id: 'drive-1', name: 'Documents' };
const PROJECTS = { id: 'f1', name: 'Projects' };
const PORTAL = { id: 'f2', name: 'Portal' };

const after = (...actions: PickerAction[]): PickerState =>
  actions.reduce(pickerReducer, initPicker());
const opened = (...options: { id: string; name: string }[]): PickerState =>
  after(...options.map((option): PickerAction => ({ type: 'opened', option })));

describe('choosing a project’s SharePoint folder', () => {
  it('starts at the sites, found by name', () => {
    expect(listOf(initPicker())).toBe('sites');
    expect(optionsUrl('p1', initPicker())).toBe('/api/projects/p1/folder/options');
    expect(optionsUrl('p1', after({ type: 'typed', query: ' intra ' }))).toBe(
      '/api/projects/p1/folder/options?q=intra'
    );
    expect(canChoose(initPicker())).toBe(false);
    expect(chooseCall('p1', initPicker())).toBeNull();
  });

  it('opens a site to its libraries, and a library to its folders', () => {
    const site = opened(SITE);
    expect(listOf(site)).toBe('libraries');
    expect(optionsUrl('p1', site)).toBe('/api/projects/p1/folder/options?site=site-1');
    expect(canChoose(site)).toBe(false);

    const library = opened(SITE, LIBRARY);
    expect(listOf(library)).toBe('folders');
    expect(optionsUrl('p1', library)).toBe('/api/projects/p1/folder/options?drive=drive-1');

    const deep = opened(SITE, LIBRARY, PROJECTS, PORTAL);
    expect(optionsUrl('p1', deep)).toBe('/api/projects/p1/folder/options?drive=drive-1&folder=f2');
    expect(crumbs(deep).map((step) => step.name)).toEqual([
      'Intranet',
      'Documents',
      'Projects',
      'Portal',
    ]);
  });

  it('keeps files at a library’s top, or in the folder the person stands in', () => {
    expect(chooseCall('p1', opened(SITE, LIBRARY))).toEqual({
      url: '/api/projects/p1/folder',
      method: 'PUT',
      body: { driveId: 'drive-1', folderId: null },
    });
    expect(chooseCall('p1', opened(SITE, LIBRARY, PROJECTS, PORTAL))).toEqual({
      url: '/api/projects/p1/folder',
      method: 'PUT',
      body: { driveId: 'drive-1', folderId: 'f2' },
    });
  });

  it('goes back by a crumb, dropping what was under it', () => {
    const deep = opened(SITE, LIBRARY, PROJECTS, PORTAL);
    expect(crumbs(pickerReducer(deep, { type: 'backTo', depth: 3 }))).toEqual([
      SITE,
      LIBRARY,
      PROJECTS,
    ]);
    expect(crumbs(pickerReducer(deep, { type: 'backTo', depth: 2 }))).toEqual([SITE, LIBRARY]);
    expect(crumbs(pickerReducer(deep, { type: 'backTo', depth: 1 }))).toEqual([SITE]);
    expect(pickerReducer(deep, { type: 'backTo', depth: 0 })).toEqual(initPicker());
    // invariant: the crumb the person is on goes nowhere.
    expect(pickerReducer(deep, { type: 'backTo', depth: 4 })).toBe(deep);
  });

  it('shows the list it asked for, and drops one that arrives after the person moved on', () => {
    const asked = after({ type: 'asked', url: '/sites' });
    const shown = pickerReducer(asked, { type: 'answered', url: '/sites', options: [SITE] });
    expect(shown.options).toEqual([SITE]);
    expect(shown.asking).toBeNull();

    const moved = pickerReducer(pickerReducer(shown, { type: 'opened', option: SITE }), {
      type: 'asked',
      url: '/libraries',
    });
    expect(moved.options).toEqual([]);
    const late = pickerReducer(moved, { type: 'answered', url: '/sites', options: [SITE] });
    expect(late).toBe(moved);
  });

  it('says why a list did not come, and keeps the person where they are', () => {
    const refused = pickerReducer(opened(SITE, LIBRARY), { type: 'asked', url: '/folders' });
    const told = pickerReducer(refused, {
      type: 'refused',
      url: '/folders',
      error: 'SharePoint did not let you in there.',
    });
    expect(told.error).toBe('SharePoint did not let you in there.');
    expect(crumbs(told)).toEqual([SITE, LIBRARY]);
    expect(canChoose(told)).toBe(true);
  });

  it('searches only while looking for a site', () => {
    const site = opened(SITE);
    expect(pickerReducer(site, { type: 'typed', query: 'x' })).toBe(site);
  });

  it('says what an empty list means at each step', () => {
    expect(emptyLine(initPicker())).toBe('No sites to show.');
    expect(emptyLine(after({ type: 'typed', query: 'zzz' }))).toBe('No site by that name.');
    expect(emptyLine(opened(SITE))).toBe('This site has no libraries you can open.');
    expect(emptyLine(opened(SITE, LIBRARY))).toBe('No folders in here.');
  });
});
