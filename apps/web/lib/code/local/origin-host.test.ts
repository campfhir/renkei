import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { hostOfOrigin } from './origin-host';

describe('which code host a folder’s origin is on', () => {
  it('reads GitHub in each way git writes a remote', () => {
    for (const remote of [
      'git@github.com:acme/site.git',
      'https://github.com/acme/site',
      'https://ada@github.com/acme/site.git',
      'ssh://git@github.com/acme/site.git',
      'ssh://git@GitHub.com:22/acme/site.git/',
    ]) {
      expect(hostOfOrigin(remote)).toEqual({
        provider: GITHUB,
        hostName: 'GitHub',
        fullName: 'acme/site',
        url: 'https://github.com/acme/site',
      });
    }
  });

  it('reads Bitbucket as its workspace and repository', () => {
    expect(hostOfOrigin('git@bitbucket.org:team/api.git')).toEqual({
      provider: ATLASSIAN_BITBUCKET,
      hostName: 'Bitbucket',
      fullName: 'team/api',
      url: 'https://bitbucket.org/team/api',
    });
  });

  it('leaves any other remote to the machine', () => {
    expect(hostOfOrigin(null)).toBeNull();
    expect(hostOfOrigin('/srv/git/site.git')).toBeNull();
    expect(hostOfOrigin('git@gitlab.com:acme/site.git')).toBeNull();
    expect(hostOfOrigin('https://github.com/acme')).toBeNull();
    expect(hostOfOrigin('https://github.com/acme/site/tree/main')).toBeNull();
    expect(hostOfOrigin('C:/work/site')).toBeNull();
  });
});
