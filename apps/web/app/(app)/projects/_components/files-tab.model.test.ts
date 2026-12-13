import {
  addCall,
  filesLead,
  filesReducer,
  initFiles,
  keepsFiles,
  removeCall,
  uploadUrl,
} from './files-tab.model';

describe('a project’s files', () => {
  it('are kept by everyone who does work, and read by a stakeholder', () => {
    expect(keepsFiles({ myRole: 'contributor' })).toBe(true);
    expect(keepsFiles({ myRole: 'manager' })).toBe(true);
    expect(keepsFiles({ myRole: 'stakeholder' })).toBe(false);
    expect(filesLead({ myRole: 'stakeholder' })).toContain('You can open them');
  });

  it('upload to the person’s library under the file’s own name', () => {
    expect(uploadUrl({ name: 'Brief v2.pdf', type: 'application/pdf' })).toBe(
      '/api/chat/attachments?filename=Brief+v2.pdf&contentType=application%2Fpdf'
    );
    expect(uploadUrl({ name: 'notes', type: '' })).toBe('/api/chat/attachments?filename=notes');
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
