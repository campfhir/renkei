import type { ProjectFileView } from '@/lib/projects/asking';
import type { FileMove } from '@/lib/projects/moving';
import {
  addCall,
  choosesFolder,
  filesLead,
  filesReducer,
  initFiles,
  keepsFiles,
  keptLine,
  moveCall,
  movesLine,
  offersMove,
  removeCall,
  stopCall,
  stillHere,
  uploadUrl,
  editsDetails,
  shownTitle,
  watchesFiles,
} from './files-tab.model';

const FOLDER = {
  site: 'Intranet',
  library: 'Documents',
  path: 'Projects/Portal',
  url: 'https://contoso.sharepoint.com/sites/intranet/Shared%20Documents/Projects/Portal',
};

const file = (id: string, move: FileMove | null): ProjectFileView => ({
  id,
  filename: `${id}.pdf`,
  contentType: 'application/pdf',
  sizeBytes: 10,
  addedBy: 'ada',
  addedAt: '2026-12-13T10:00:00.000Z',
  keptIn: move ? 'renkei' : 'sharepoint',
  href: `/files/${id}`,
  move,
  title: null,
  description: null,
  tags: [],
  describing: false,
});

describe('a project’s files', () => {
  it('are kept by everyone who does work, and read by a stakeholder', () => {
    expect(keepsFiles({ myRole: 'contributor' })).toBe(true);
    expect(keepsFiles({ myRole: 'manager' })).toBe(true);
    expect(keepsFiles({ myRole: 'stakeholder' })).toBe(false);
    expect(filesLead({ myRole: 'stakeholder' })).toContain('You can open them');
  });

  it('upload to the person’s library under the file’s own name', () => {
    const project = { id: 'p1', folder: null };
    expect(uploadUrl(project, { name: 'Brief v2.pdf', type: 'application/pdf' })).toBe(
      '/api/chat/attachments?filename=Brief+v2.pdf&contentType=application%2Fpdf'
    );
    expect(uploadUrl(project, { name: 'notes', type: '' })).toBe(
      '/api/chat/attachments?filename=notes'
    );
    expect(keptLine(project)).toBe('Files are kept in Renkei.');
  });

  it('go to the project’s SharePoint folder once its manager has chosen one', () => {
    const project = { id: 'p1', folder: FOLDER };
    expect(uploadUrl(project, { name: 'Brief v2.pdf', type: 'application/pdf' })).toBe(
      '/api/projects/p1/files/upload?filename=Brief+v2.pdf&contentType=application%2Fpdf'
    );
    expect(keptLine(project)).toBe(
      'New files go to SharePoint: Intranet › Documents › Projects/Portal.'
    );
  });

  it('are kept where the project manager says, and nobody else', () => {
    expect(choosesFolder({ myRole: 'manager' })).toBe(true);
    expect(choosesFolder({ myRole: 'product_owner' })).toBe(false);
    expect(choosesFolder({ myRole: 'contributor' })).toBe(false);
    expect(stopCall('p1')).toEqual({ url: '/api/projects/p1/folder', method: 'DELETE' });
  });

  it('are then put on the project, and taken off it by id', () => {
    expect(addCall('p1', 'a1')).toEqual({
      url: '/api/projects/p1/files',
      method: 'POST',
      body: { artifactId: 'a1' },
    });
    expect(
      removeCall('p1', {
        id: 'a1',
        filename: 'Brief.pdf',
        contentType: 'application/pdf',
        sizeBytes: 10,
        addedBy: 'ada',
        addedAt: '2026-12-13T10:00:00.000Z',
        keptIn: 'renkei',
        href: '/api/chat/attachments/a1',
        move: null,
        title: null,
        description: null,
        tags: [],
        describing: false,
      })
    ).toEqual({ url: '/api/projects/p1/files/a1', method: 'DELETE' });
  });

  it('still in Renkei once a folder is chosen are counted, and watched while they move', () => {
    const moving = file('a1', { state: 'moving', reason: null, percent: 40 });
    const paused = file('a2', { state: 'paused', reason: 'Sign in again.', percent: 10 });
    const there = file('s1', null);
    expect(stillHere({ files: [moving, paused, there] })).toBe(2);
    expect(movesLine({ files: [moving, paused, there] })).toContain('2 files are still in Renkei.');
    expect(movesLine({ files: [moving] })).toContain('1 file is still in Renkei.');
    expect(movesLine({ files: [there] })).toBeNull();
    expect(watchesFiles({ files: [moving, paused] })).toBe(true);
    expect(watchesFiles({ files: [paused, there] })).toBe(false);
  });

  it('just added to SharePoint are watched while they are described', () => {
    const there = file('s1', null);
    expect(watchesFiles({ files: [{ ...there, describing: true }] })).toBe(true);
    expect(watchesFiles({ files: [there] })).toBe(false);
  });

  it('in SharePoint are described on the project by whoever keeps its files', () => {
    expect(editsDetails({ myRole: 'contributor' }, { keptIn: 'sharepoint' })).toBe(true);
    expect(editsDetails({ myRole: 'contributor' }, { keptIn: 'renkei' })).toBe(false);
    expect(editsDetails({ myRole: 'stakeholder' }, { keptIn: 'sharepoint' })).toBe(false);
  });

  it('show a title only when it says more than the name', () => {
    expect(shownTitle({ title: 'Portal brief', filename: 'brief.pdf' })).toBe('Portal brief');
    expect(shownTitle({ title: 'brief.pdf', filename: 'brief.pdf' })).toBeNull();
    expect(shownTitle({ title: null, filename: 'brief.pdf' })).toBeNull();
  });

  it('are moved again by the project manager, when some are not on their way', () => {
    const moving = file('a1', { state: 'moving', reason: null, percent: 40 });
    const failed = file('a2', { state: 'failed', reason: 'No room.', percent: 0 });
    expect(offersMove({ myRole: 'manager', files: [moving, failed] })).toBe(true);
    expect(offersMove({ myRole: 'manager', files: [moving] })).toBe(false);
    expect(offersMove({ myRole: 'contributor', files: [failed] })).toBe(false);
    expect(moveCall('p1')).toEqual({ url: '/api/projects/p1/files/move', method: 'POST' });
  });

  it('show the file on its way up, and why one did not arrive', () => {
    const up = filesReducer(initFiles(), { type: 'uploadStarted', filename: 'Brief.pdf' });
    expect(up).toEqual({ uploading: 'Brief.pdf', error: null });
    expect(filesReducer(up, { type: 'uploadFailed', error: 'The file is too large.' })).toEqual({
      uploading: null,
      error: 'The file is too large.',
    });
    expect(filesReducer(up, { type: 'uploadDone' })).toEqual(initFiles());
  });
});
