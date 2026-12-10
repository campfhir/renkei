import { parseCliRelease } from './downloads';

const hash = 'a'.repeat(64);

describe('the CLI release a running command is told about', () => {
  it('reads the version and the checksums build.sh writes', () => {
    const release = parseCliRelease(
      '1.4.0\n',
      `${hash}  renkei-darwin-arm64\n${'b'.repeat(64)} *renkei-windows-amd64.exe\n`
    );
    expect(release).toEqual({
      version: '1.4.0',
      sha256: { 'renkei-darwin-arm64': hash, 'renkei-windows-amd64.exe': 'b'.repeat(64) },
    });
  });

  it('leaves out lines that name no download, and says so when there are no builds', () => {
    expect(parseCliRelease(null, `${hash}  ../../etc/passwd\nnonsense\n`)).toEqual({
      version: null,
      sha256: {},
    });
  });
});
