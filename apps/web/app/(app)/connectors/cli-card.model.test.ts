import {
  downloadPath,
  installLines,
  otherBuilds,
  suggestedBuild,
  type CliBuild,
} from './cli-card.model';

const build = (file: string, os: CliBuild['os'], arch: CliBuild['arch']): CliBuild => ({
  file,
  os,
  arch,
  label: `${os} ${arch}`,
});

const BUILDS = [
  build('renkei-darwin-arm64', 'macos', 'arm64'),
  build('renkei-darwin-amd64', 'macos', 'amd64'),
  build('renkei-linux-amd64', 'linux', 'amd64'),
  build('renkei-linux-arm64', 'linux', 'arm64'),
  build('renkei-windows-amd64.exe', 'windows', 'amd64'),
  build('renkei-windows-arm64.exe', 'windows', 'arm64'),
];

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';

const suggested = (userAgent: string, architecture?: string) =>
  suggestedBuild(BUILDS, { userAgent, ...(architecture ? { architecture } : {}) })?.file ?? null;

describe('the Renkei CLI card', () => {
  it("offers the build for the person's system first", () => {
    expect(suggested(WINDOWS)).toBe('renkei-windows-amd64.exe');
    expect(suggested(LINUX)).toBe('renkei-linux-amd64');
  });

  it('takes a Mac for Apple silicon unless the browser says Intel', () => {
    expect(suggested(MAC)).toBe('renkei-darwin-arm64');
    expect(suggested(MAC, 'x86')).toBe('renkei-darwin-amd64');
  });

  it('believes the browser about an ARM machine', () => {
    expect(suggested(WINDOWS, 'arm')).toBe('renkei-windows-arm64.exe');
    expect(suggested(LINUX, 'arm')).toBe('renkei-linux-arm64');
  });

  it('suggests nothing on a phone, and lists every build', () => {
    expect(suggested(IPHONE)).toBeNull();
    expect(otherBuilds(BUILDS, null)).toHaveLength(6);
  });

  it("falls back to the system's other build when the fitting one is not on this server", () => {
    const only = [build('renkei-darwin-amd64', 'macos', 'amd64')];
    expect(suggestedBuild(only, { userAgent: MAC })?.file).toBe('renkei-darwin-amd64');
    expect(suggestedBuild([], { userAgent: MAC })).toBeNull();
  });

  it('lists the other builds without the suggested one', () => {
    const first = suggestedBuild(BUILDS, { userAgent: LINUX });
    expect(otherBuilds(BUILDS, first).map((b) => b.file)).not.toContain('renkei-linux-amd64');
    expect(otherBuilds(BUILDS, first)).toHaveLength(5);
  });

  it('gives the lines to paste: download, put on the path, sign in to this server', () => {
    expect(downloadPath(BUILDS[2])).toBe('/api/cli/downloads/renkei-linux-amd64');
    expect(installLines(BUILDS[2], 'https://renkei.example.com')).toBe(
      [
        'curl -fL -o renkei https://renkei.example.com/api/cli/downloads/renkei-linux-amd64',
        'chmod +x renkei && sudo mv renkei /usr/local/bin/',
        'renkei login --server https://renkei.example.com',
      ].join('\n')
    );
    expect(installLines(BUILDS[4], 'https://renkei.example.com')).toBe(
      [
        'curl.exe -fL -o renkei.exe https://renkei.example.com/api/cli/downloads/renkei-windows-amd64.exe',
        '.\\renkei.exe login --server https://renkei.example.com',
      ].join('\n')
    );
  });
});
