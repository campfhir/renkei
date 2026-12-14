import {
  canSetFolder,
  folderItemPath,
  folderLabel,
  folderPathOf,
  optionsOf,
  questionPath,
  readFolderChoice,
  readFolderQuestion,
  sharePointName,
  uploadItemPath,
} from './sharepoint';

test('only the project manager says where the project’s documents live', () => {
  expect(canSetFolder('manager')).toBe(true);
  expect(canSetFolder('product_owner')).toBe(false);
  expect(canSetFolder('contributor')).toBe(false);
  expect(canSetFolder('stakeholder')).toBe(false);
});

test('a folder is named by its site, library and path, and a library’s top by the first two', () => {
  const folder = { site: 'Intranet', library: 'Documents', path: 'Projects/Portal', url: 'u' };
  expect(folderLabel(folder)).toBe('Intranet › Documents › Projects/Portal');
  expect(folderLabel({ ...folder, path: '' })).toBe('Intranet › Documents');
});

describe('choosing a folder', () => {
  test('sends a library and a folder in it, or the library’s top', () => {
    expect(readFolderChoice({ driveId: 'b!1', folderId: '01AB' })).toEqual({
      ok: true,
      value: { driveId: 'b!1', folderId: '01AB' },
    });
    expect(readFolderChoice({ driveId: 'b!1' })).toEqual({
      ok: true,
      value: { driveId: 'b!1', folderId: null },
    });
  });

  test('is refused without a library, or with something that is not a folder', () => {
    expect(readFolderChoice({ folderId: '01AB' })).toEqual({
      ok: false,
      error: 'Choose a library first.',
    });
    expect(readFolderChoice({ driveId: 'b!1', folderId: 7 }).ok).toBe(false);
    expect(readFolderChoice(null).ok).toBe(false);
  });
});

describe('what the picker asks SharePoint', () => {
  const ask = (query: string) => readFolderQuestion(new URLSearchParams(query));

  test('sites by name, and every site it can see with nothing typed', () => {
    expect(ask('q=intra')).toEqual({ kind: 'sites', query: 'intra' });
    expect(questionPath(ask('q=intra'))).toBe('/sites?search=intra&$top=25&$select=id,displayName');
    expect(questionPath(ask(''))).toContain('search=*');
  });

  test('a site’s libraries', () => {
    expect(questionPath(ask('site=contoso.sharepoint.com,s1,w1'))).toBe(
      '/sites/contoso.sharepoint.com%2Cs1%2Cw1/drives?$select=id,name'
    );
  });

  test('the folders at a library’s top, and inside a folder', () => {
    expect(questionPath(ask('drive=b!1'))).toBe(
      '/drives/b!1/root/children?$select=id,name,folder&$top=200'
    );
    expect(questionPath(ask('drive=b!1&folder=01AB'))).toBe(
      '/drives/b!1/items/01AB/children?$select=id,name,folder&$top=200'
    );
  });

  test('shows a folder’s folders and leaves its files out', () => {
    const rows = [
      { id: 'f1', name: 'Projects', folder: { childCount: 2 } },
      { id: 'd1', name: 'Budget.xlsx', file: {} },
      { name: 'No id', folder: {} },
    ];
    expect(optionsOf(ask('drive=b!1'), rows)).toEqual([{ id: 'f1', name: 'Projects' }]);
    expect(optionsOf(ask(''), [{ id: 's1', displayName: 'Intranet' }])).toEqual([
      { id: 's1', name: 'Intranet' },
    ]);
  });
});

describe('a folder in Graph', () => {
  test('is addressed by its item, or as the library’s top', () => {
    expect(folderItemPath('b!1', '01AB')).toBe('/drives/b!1/items/01AB');
    expect(folderItemPath('b!1', null)).toBe('/drives/b!1/root');
  });

  test('has the path its parent’s path and its own name make; the top has none', () => {
    expect(
      folderPathOf({ name: 'Portal', parentReference: { path: '/drives/b!1/root:/Client%20work' } })
    ).toBe('Client work/Portal');
    expect(folderPathOf({ name: 'Projects', parentReference: { path: '/drives/b!1/root:' } })).toBe(
      'Projects'
    );
    expect(folderPathOf({ name: 'root', root: {} })).toBe('');
  });

  test('takes a file under its own name', () => {
    expect(uploadItemPath('b!1', '01AB', 'Brief v2.pdf')).toBe(
      '/drives/b!1/items/01AB:/Brief%20v2.pdf:'
    );
  });
});

test('a file’s name is made one SharePoint takes', () => {
  expect(sharePointName('Brief v2.pdf')).toBe('Brief v2.pdf');
  expect(sharePointName('Q3: plan/draft?.docx')).toBe('Q3- plan-draft-.docx');
  expect(sharePointName('notes. ')).toBe('notes');
  expect(sharePointName('??')).toBe('--');
  expect(sharePointName(' . ')).toBe('file');
});
