import {
  addCall,
  choosesFolder,
  filesLead,
  filesReducer,
  initFiles,
  keepsFiles,
  keptLine,
  removeCall,
  stopCall,
  uploadUrl,
} from './files-tab.model';

const FOLDER = {
  site: 'Intranet',
  library: 'Documents',
  path: 'Projects/Portal',
  url: 'https://contoso.sharepoint.com/sites/intranet/Shared%20Documents/Projects/Portal',
};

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
      })
    ).toEqual({ url: '/api/projects/p1/files/a1', method: 'DELETE' });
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
