import { viewKind } from './file-view';

describe('viewKind', () => {
  it('shows pictures and PDFs, whatever the case of the name', () => {
    expect(viewKind('photo.PNG')).toBe('image');
    expect(viewKind('scan.jpeg')).toBe('image');
    expect(viewKind('scan.jpg')).toBe('image');
    expect(viewKind('loop.gif')).toBe('image');
    expect(viewKind('report.v2.pdf')).toBe('pdf');
  });

  it('has nothing for any other kind, or a name with no extension', () => {
    expect(viewKind('archive.zip')).toBeNull();
    expect(viewKind('deck.pptx')).toBeNull();
    expect(viewKind('README')).toBeNull();
  });
});
