import { parseArtifactSource } from './artifact-source';

const whole = {
  connector: 'sharepoint',
  driveId: 'drive-1',
  itemId: 'item-1',
  webUrl: 'https://contoso.sharepoint.com/sites/ops/plan.docx',
};

describe('where a tool says a file came from', () => {
  it('is kept when it names the connector, the drive, the item and an https address', () => {
    expect(parseArtifactSource(whole)).toEqual({
      ...whole,
      organizationAccountId: null,
      contentTag: null,
    });
    expect(
      parseArtifactSource({
        ...whole,
        connector: 'onedrive',
        organizationAccountId: 'acct-1',
        contentTag: 'c:4',
      })
    ).toEqual({
      ...whole,
      connector: 'onedrive',
      organizationAccountId: 'acct-1',
      contentTag: 'c:4',
    });
  });

  it('is dropped when any part is missing or it names something else', () => {
    expect(parseArtifactSource(undefined)).toBeNull();
    expect(parseArtifactSource({ ...whole, connector: 'dropbox' })).toBeNull();
    expect(parseArtifactSource({ ...whole, itemId: '' })).toBeNull();
    expect(parseArtifactSource({ ...whole, driveId: 7 })).toBeNull();
    expect(parseArtifactSource({ ...whole, webUrl: 'javascript:alert(1)' })).toBeNull();
  });
});
