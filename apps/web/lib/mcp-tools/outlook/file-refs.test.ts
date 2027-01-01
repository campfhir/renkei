/**
 * Where a file for an email lives and how it goes (file-refs.ts): the
 * references a send tool reads, and the choice between a sharing link and
 * a copy.
 */

import {
  MAX_ATTACHED_FILES,
  OFFER_ONEDRIVE_TEXT,
  describeShareAccess,
  parseShareAccess,
  parseFileRef,
  parseFileRefs,
  parseUploadTarget,
  planDelivery,
  withSharedFiles,
} from './file-refs';

const FILE_ID = '1b4e28ba-2fa1-11d2-883f-0016d3cca427';

describe('parseFileRef', () => {
  it('reads a chat file by its id', () => {
    expect(parseFileRef(`chat:${FILE_ID}`)).toEqual({
      ok: true,
      file: { kind: 'chat', ref: `chat:${FILE_ID}`, fileId: FILE_ID },
    });
  });

  it('reads a OneDrive file by its path or its link', () => {
    expect(parseFileRef('onedrive:/Reports/Q3 numbers.pdf')).toMatchObject({
      file: { kind: 'onedrive', path: 'Reports/Q3 numbers.pdf' },
    });
    expect(parseFileRef('OneDrive:https://contoso-my.sharepoint.com/:b:/p/x')).toMatchObject({
      file: { kind: 'onedrive', link: 'https://contoso-my.sharepoint.com/:b:/p/x' },
    });
  });

  it('reads a SharePoint file by its link only', () => {
    expect(parseFileRef('sharepoint:https://contoso.sharepoint.com/sites/hr/a.docx')).toMatchObject(
      { file: { kind: 'sharepoint', link: 'https://contoso.sharepoint.com/sites/hr/a.docx' } }
    );
    expect(parseFileRef('sharepoint:Shared Documents/a.docx')).toMatchObject({ ok: false });
  });

  it('refuses a name with no place, an unknown place and a chat id that is not one', () => {
    expect(parseFileRef('q3.pdf')).toMatchObject({ ok: false });
    expect(parseFileRef('dropbox:q3.pdf')).toMatchObject({ ok: false });
    expect(parseFileRef('chat:q3.pdf')).toMatchObject({ ok: false });
  });
});

describe('parseFileRefs', () => {
  it('reads each reference once', () => {
    const parsed = parseFileRefs(['onedrive:a.pdf', 'onedrive:a.pdf', 'onedrive:b.pdf']);
    expect(parsed.ok && parsed.files.map((file) => file.ref)).toEqual([
      'onedrive:a.pdf',
      'onedrive:b.pdf',
    ]);
  });

  it('is no files when none are given', () => {
    expect(parseFileRefs(undefined)).toEqual({ ok: true, files: [] });
  });

  it('fails them all on the first that cannot be read, and on too many', () => {
    expect(parseFileRefs(['onedrive:a.pdf', 'b.pdf'])).toMatchObject({ ok: false });
    const many = Array.from({ length: MAX_ATTACHED_FILES + 1 }, (_, index) => `onedrive:${index}`);
    expect(parseFileRefs(many)).toMatchObject({ ok: false });
  });
});

describe('parseUploadTarget', () => {
  it('is the person’s OneDrive unless a place is named', () => {
    expect(parseUploadTarget('')).toEqual({
      ok: true,
      target: { kind: 'onedrive', folder: 'Email attachments' },
    });
    expect(parseUploadTarget('onedrive:Clients/Acme')).toMatchObject({
      target: { kind: 'onedrive', folder: 'Clients/Acme' },
    });
  });

  it('is a SharePoint folder when its link is given', () => {
    expect(parseUploadTarget('sharepoint:https://contoso.sharepoint.com/sites/hr/Docs')).toEqual({
      ok: true,
      target: { kind: 'sharepoint', link: 'https://contoso.sharepoint.com/sites/hr/Docs' },
    });
  });

  it('refuses a chat file as a place to upload to', () => {
    expect(parseUploadTarget(`chat:${FILE_ID}`)).toMatchObject({ ok: false });
  });
});

describe('planDelivery', () => {
  const plan = (
    asked: 'link' | 'copy' | null,
    oneDrive: 'on' | 'off' | 'none',
    needsOneDrive = true
  ) => planDelivery({ asked, oneDrive, needsOneDrive });

  it('shares a link when the person has OneDrive on', () => {
    expect(plan(null, 'on')).toEqual({ ok: true, as: 'link', note: '' });
  });

  it('attaches a copy when the person said so, whatever OneDrive’s state', () => {
    for (const state of ['on', 'off', 'none'] as const) {
      expect(plan('copy', state)).toEqual({ ok: true, as: 'copy', note: '' });
    }
  });

  it('offers a OneDrive that is switched off in the chat before anything else', () => {
    expect(plan(null, 'off')).toEqual({ ok: false, error: OFFER_ONEDRIVE_TEXT });
    expect(plan('link', 'off')).toEqual({ ok: false, error: OFFER_ONEDRIVE_TEXT });
  });

  it('falls back to a copy, and says so, when the person has no OneDrive', () => {
    expect(plan(null, 'none')).toMatchObject({ ok: true, as: 'copy' });
    expect(plan(null, 'none')).not.toMatchObject({ note: '' });
  });

  it('refuses a link that was insisted on when there is no OneDrive to share from', () => {
    expect(plan('link', 'none')).toMatchObject({ ok: false });
  });

  it('shares from SharePoint without asking anything of OneDrive', () => {
    expect(plan(null, 'none', false)).toEqual({ ok: true, as: 'link', note: '' });
    expect(plan(null, 'off', false)).toEqual({ ok: true, as: 'link', note: '' });
  });
});

describe('parseShareAccess', () => {
  const recipients = ['lee@example.com', 'dana@example.com'];

  it('lets everyone in the organization view unless the call says otherwise', () => {
    expect(parseShareAccess(undefined, recipients)).toEqual({
      ok: true,
      access: { who: 'organization', can: 'view' },
    });
    expect(parseShareAccess({ can: 'edit' }, recipients)).toMatchObject({
      access: { who: 'organization', can: 'edit' },
    });
  });

  it('shares with the people named, or with the email’s recipients when none are', () => {
    expect(parseShareAccess({ people: ['sam@example.com'] }, recipients)).toEqual({
      ok: true,
      access: { who: 'people', people: ['sam@example.com'], can: 'view' },
    });
    expect(parseShareAccess({ with: 'people', can: 'edit' }, recipients)).toMatchObject({
      access: { who: 'people', people: recipients, can: 'edit' },
    });
  });

  it('refuses "people" with nobody to share with, and a word it does not know', () => {
    expect(parseShareAccess({ with: 'people' }, [])).toMatchObject({ ok: false });
    expect(parseShareAccess({ with: 'team' }, recipients)).toMatchObject({ ok: false });
  });

  it('makes a link for anyone only when asked', () => {
    expect(parseShareAccess({ with: 'anyone' }, recipients)).toMatchObject({
      access: { who: 'anyone', can: 'view' },
    });
  });

  it('says who can do what', () => {
    expect(describeShareAccess({ who: 'organization', can: 'view' })).toBe(
      'everyone in the organization can view'
    );
    expect(describeShareAccess({ who: 'people', people: ['sam@example.com'], can: 'edit' })).toBe(
      'sam@example.com can edit'
    );
  });
});

describe('withSharedFiles', () => {
  const links = [{ name: 'Q3 [final].pdf', url: 'https://contoso.sharepoint.com/:b:/g/x' }];

  it('puts the links under the text', () => {
    expect(withSharedFiles('See the numbers.\n', links)).toBe(
      'See the numbers.\n\n**Shared files**\n\n' +
        '- [Q3 \\[final\\].pdf](<https://contoso.sharepoint.com/:b:/g/x>)'
    );
  });

  it('is the links alone for a forward with no note, and the text alone with no links', () => {
    expect(withSharedFiles('', links)).toMatch(/^\*\*Shared files\*\*/);
    expect(withSharedFiles('See the numbers.', [])).toBe('See the numbers.');
  });
});
