import { officeContentType, officeScheme, officeUri, openLinkPath } from './office-app';
import { OPEN_LINK_TTL_MS, openLinkKey, openOpenLink, sealOpenLink } from './open-link';

const key = openLinkKey(Buffer.alloc(32, 7));
const claim = {
  subject: 'ada@example.com',
  artifactId: '00000000-0000-4000-8000-000000000001',
  expiresAt: 1_000_000 + OPEN_LINK_TTL_MS,
};

describe('a link that opens a file in a desktop app', () => {
  it('says who asked and for which file, until it runs out', () => {
    const token = sealOpenLink(key, claim);
    expect(openOpenLink(key, token, 1_000_000)).toEqual({
      subject: 'ada@example.com',
      artifactId: claim.artifactId,
    });
    expect(openOpenLink(key, token, claim.expiresAt)).toBeNull();
  });

  it('is refused when any part of it was changed, or another key signed it', () => {
    const token = sealOpenLink(key, claim);
    const [subject, artifactId, expiry, signature] = token.split('.');
    const other = '00000000-0000-4000-8000-000000000002';
    expect(openOpenLink(key, [subject, other, expiry, signature].join('.'), 0)).toBeNull();
    expect(
      openOpenLink(key, [subject, artifactId, String(Number(expiry) + 1), signature].join('.'), 0)
    ).toBeNull();
    expect(openOpenLink(openLinkKey(Buffer.alloc(32, 8)), token, 0)).toBeNull();
    expect(openOpenLink(key, 'nonsense', 0)).toBeNull();
    expect(openOpenLink(key, `${subject}.${artifactId}.${expiry}.`, 0)).toBeNull();
  });

  it('names the app by the file’s kind, and no app for a kind none opens', () => {
    expect(officeScheme('Plan.DOCX')).toBe('ms-word');
    expect(officeScheme('calls.xlsx')).toBe('ms-excel');
    expect(officeScheme('calls.csv')).toBe('ms-excel');
    expect(officeScheme('deck.pptx')).toBe('ms-powerpoint');
    expect(officeScheme('notes.md')).toBeNull();
    expect(officeScheme('report.pdf')).toBeNull();
    expect(officeContentType('deck.pptx')).toMatch(/presentationml/);
    expect(officeContentType('notes.md')).toBeNull();
  });

  it('is an address the app is handed whole, with the file’s name where the app looks for it', () => {
    const path = openLinkPath('a.b.c.d', 'Q4 plan.docx');
    expect(path).toBe('/api/open/Q4%20plan.docx?token=a.b.c.d');
    expect(officeUri('ms-word', `https://renkei.example${path}`)).toBe(
      'ms-word:ofe|u|https://renkei.example/api/open/Q4%20plan.docx?token=a.b.c.d'
    );
    expect(officeUri('ms-excel', 'https://x/a|b.xlsx')).toBe('ms-excel:ofe|u|https://x/a%7Cb.xlsx');
  });
});
