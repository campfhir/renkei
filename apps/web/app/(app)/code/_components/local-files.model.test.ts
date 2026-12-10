import {
  canEdit,
  canSave,
  emptyNotice,
  filesReducer,
  foldersToRefresh,
  initialFilesState,
  saveRequest,
  statusLine,
  treeRows,
  type FileRead,
  type FilesAction,
  type FilesState,
} from './local-files.model';

const connected = { label: 'laptop', root: '/home/ada/site', connected: true };
const read = (content: string, sha256: string): FileRead => ({
  content,
  sha256,
  size: content.length,
  binary: false,
  tooLarge: false,
});

function run(actions: FilesAction[], from: FilesState = initialFilesState(connected)): FilesState {
  return actions.reduce(filesReducer, from);
}

/** The project folder listed, src opened and listed, and src/app.ts open as "v1". */
const opened = run([
  {
    type: 'folderListed',
    path: '',
    entries: [
      { name: 'src', kind: 'dir', size: 0 },
      { name: 'README.md', kind: 'file', size: 9 },
    ],
  },
  { type: 'folderToggled', path: 'src' },
  { type: 'folderListed', path: 'src', entries: [{ name: 'app.ts', kind: 'file', size: 2 }] },
  { type: 'fileOpening', path: 'src/app.ts' },
  { type: 'fileRead', path: 'src/app.ts', read: read('v1', 'sha-1') },
]);

describe('the Files tab of a local project', () => {
  it('shows the folder as a tree, an open folder’s files under it', () => {
    expect(treeRows(opened).map((row) => [row.path, row.depth, row.open])).toEqual([
      ['src', 0, true],
      ['src/app.ts', 1, false],
      ['README.md', 0, false],
    ]);
    const reading = run([{ type: 'folderToggled', path: 'docs' }], {
      ...opened,
      listings: {
        ...opened.listings,
        '': { state: 'ready', entries: [{ name: 'docs', kind: 'dir', size: 0 }] },
      },
    });
    expect(treeRows(reading)[0]?.note).toBe('Reading…');
  });

  it('Save is off until the file is edited, and the request names what it replaces', () => {
    expect(canSave(opened)).toBe(false);
    const edited = run([{ type: 'edited', text: 'v2' }], opened);
    expect(canSave(edited)).toBe(true);
    expect(statusLine(edited)).toEqual({ tone: 'quiet', text: 'Unsaved changes' });
    expect(saveRequest(edited)).toEqual({ path: 'src/app.ts', content: 'v2', base: 'sha-1' });
  });

  it('a save shows it is writing to the machine until the machine has it', () => {
    const edited = run([{ type: 'edited', text: 'v2' }], opened);
    const sending = run([{ type: 'saveSent', content: 'v2' }], edited);
    expect(statusLine(sending)).toEqual({
      tone: 'busy',
      text: 'Writing to src/app.ts on laptop…',
    });
    expect(canSave(sending)).toBe(false);
    // Typing goes on while it is on its way: that part stays unsaved.
    const typing = run([{ type: 'edited', text: 'v2!' }], sending);
    const saved = run([{ type: 'saved', sha256: 'sha-2', at: 1 }], typing);
    expect(saved.file).toMatchObject({ saved: 'v2', draft: 'v2!', sha256: 'sha-2', saving: null });
    expect(statusLine(saved)?.text).toBe('Unsaved changes');
    const clean = run([{ type: 'saved', sha256: 'sha-2', at: 1 }], sending);
    expect(statusLine(clean)?.text).toBe('Saved on laptop');
  });

  it('a save refused because the file changed on the machine keeps the edit and saves only anyway', () => {
    const edited = run([{ type: 'edited', text: 'mine' }], opened);
    const refused = run(
      [
        { type: 'saveSent', content: 'mine' },
        { type: 'saveConflict', message: 'src/app.ts changed', diskSha256: 'sha-theirs' },
      ],
      edited
    );
    expect(refused.file).toMatchObject({ draft: 'mine' });
    expect(statusLine(refused)?.tone).toBe('warn');
    expect(canSave(refused)).toBe(false);
    expect(saveRequest(refused, { anyway: true })).toEqual({
      path: 'src/app.ts',
      content: 'mine',
      base: 'sha-theirs',
    });
  });

  it('a change on the machine shows at once when nothing was typed, and waits when something was', () => {
    const quiet = run(
      [{ type: 'fileRefreshed', path: 'src/app.ts', read: read('v3', 'sha-3') }],
      opened
    );
    expect(quiet.file).toMatchObject({ saved: 'v3', draft: 'v3', sha256: 'sha-3' });
    const typed = run(
      [
        { type: 'edited', text: 'mine' },
        { type: 'fileRefreshed', path: 'src/app.ts', read: read('v3', 'sha-3') },
      ],
      opened
    );
    expect(typed.file).toMatchObject({ draft: 'mine', changedOnDisk: { diskSha256: 'sha-3' } });
    // The same text read again changes nothing.
    expect(
      run([{ type: 'fileRefreshed', path: 'src/app.ts', read: read('v1', 'sha-1') }], opened)
    ).toBe(opened);
  });

  it('nothing is edited or saved while the machine is away, and the tab says where to start it', () => {
    const away = run(
      [
        { type: 'edited', text: 'v2' },
        { type: 'machineSeen', machine: { ...connected, connected: false } },
      ],
      opened
    );
    expect(canEdit(away)).toBe(false);
    expect(canSave(away)).toBe(false);
    expect(emptyNotice(away)).toBe(
      'laptop is not connected. Start the Renkei CLI in /home/ada/site to see and edit its files here.'
    );
    expect(emptyNotice(initialFilesState(null))).toMatch(/No machine has been connected/);
    expect(emptyNotice(opened)).toBeNull();
  });

  it('a binary or very large file is not shown or edited', () => {
    const binary = run(
      [
        { type: 'fileOpening', path: 'logo.png' },
        { type: 'fileRead', path: 'logo.png', read: { ...read('', 'sha'), binary: true } },
      ],
      opened
    );
    expect(canEdit(binary)).toBe(false);
    expect(statusLine(binary)?.text).toMatch(/Not a text file/);
  });

  it('reads again only the folders on screen when the folder changes', () => {
    const closed = run([{ type: 'folderToggled', path: 'src' }], opened);
    expect(foldersToRefresh(opened)).toEqual(['', 'src']);
    expect(foldersToRefresh(closed)).toEqual(['']);
  });

  it('a read that comes back for a file no longer open is dropped', () => {
    const moved = run([{ type: 'fileOpening', path: 'README.md' }], opened);
    expect(run([{ type: 'fileRead', path: 'src/app.ts', read: read('late', 'x') }], moved)).toBe(
      moved
    );
  });
});
