import {
  parseCommitted,
  parseDeleted,
  parseDiff,
  parseMade,
  parseMoved,
  parsePaneRefusal,
  parsePushed,
  parseState,
  parseTree,
} from './pane-parse';

describe('what the machine answers a local chat’s code pane', () => {
  it('a folder’s entries, each inside the folder asked for and never out of the space', () => {
    const answer = JSON.stringify({
      path: 'src',
      entries: [
        { path: 'src/lib', kind: 'dir', sizeBytes: null, ignored: false },
        { path: 'src/index.ts', kind: 'file', sizeBytes: 12, ignored: false },
        { path: 'src/out', kind: 'dir', ignored: true },
        { path: 'src/lib/deeper.ts', kind: 'file' },
        { path: 'other/file.ts', kind: 'file' },
        { path: 'src/../../etc', kind: 'file' },
        { path: '/etc/passwd', kind: 'file' },
        { kind: 'file' },
      ],
    });
    expect(parseTree(answer, 'src')).toEqual([
      { path: 'src/lib', kind: 'dir', sizeBytes: null, ignored: false },
      { path: 'src/index.ts', kind: 'file', sizeBytes: 12, ignored: false },
      { path: 'src/out', kind: 'dir', sizeBytes: null, ignored: true },
    ]);
    expect(parseTree(JSON.stringify({ entries: [{ path: 'a', kind: 'socket' }] }), '')).toEqual([
      { path: 'a', kind: 'other', sizeBytes: null, ignored: false },
    ]);
    expect(parseTree('not json', '')).toBeNull();
  });

  it('where the repository stands, and a folder with no repository', () => {
    expect(
      parseState(
        JSON.stringify({
          repo: true,
          branch: 'main',
          upstream: 'origin/main',
          ahead: 2,
          behind: -1,
          origin: 'git@github.com:acme/site.git',
          head: 'abc123',
          files: [
            { path: 'a.ts', added: 3, deleted: 1, status: 'modified' },
            { path: 'b.ts', added: 4, status: 'untracked' },
            { path: '../x', added: 1 },
          ],
        })
      )
    ).toEqual({
      repo: true,
      branch: 'main',
      upstream: 'origin/main',
      ahead: 2,
      behind: 0,
      origin: 'git@github.com:acme/site.git',
      head: 'abc123',
      files: [
        { path: 'a.ts', added: 3, deleted: 1, status: 'modified' },
        { path: 'b.ts', added: 4, deleted: 0, status: 'untracked' },
      ],
    });
    expect(parseState(JSON.stringify({ repo: false, files: [{ path: 'a' }] }))).toEqual({
      repo: false,
      branch: '',
      upstream: null,
      ahead: 0,
      behind: 0,
      origin: null,
      head: null,
      files: [],
    });
    expect(parseState(JSON.stringify({ branch: 'main' }))).toBeNull();
  });

  it('a remote’s token stays on the machine', () => {
    const origin = (remote: string) =>
      parseState(JSON.stringify({ repo: true, origin: remote }))?.origin;
    expect(origin('https://ada:ghp_secret@github.com/acme/site.git')).toBe(
      'https://github.com/acme/site.git'
    );
    expect(origin('https://x-token-auth:t@bitbucket.org/team/api.git')).toBe(
      'https://bitbucket.org/team/api.git'
    );
    expect(origin('https://ada@github.com/acme/site.git')).toBe(
      'https://ada@github.com/acme/site.git'
    );
    expect(origin('git@github.com:acme/site.git')).toBe('git@github.com:acme/site.git');
  });

  it('a diff, a commit, a push, and the files made, moved and removed', () => {
    expect(
      parseDiff(
        JSON.stringify({
          repo: true,
          branch: 'main',
          diff: '+x',
          files: [{ path: 'gone.ts', deleted: 4, status: 'deleted' }],
          truncated: true,
        })
      )
    ).toEqual({
      repo: true,
      branch: 'main',
      diff: '+x',
      files: [{ path: 'gone.ts', added: 0, deleted: 4, status: 'deleted' }],
      truncated: true,
    });
    expect(parseCommitted(JSON.stringify({ branch: 'main', sha: 'abc', subject: 'Fix' }))).toEqual({
      branch: 'main',
      sha: 'abc',
      subject: 'Fix',
    });
    expect(parseCommitted(JSON.stringify({ branch: 'main' }))).toBeNull();
    expect(
      parsePushed(JSON.stringify({ branch: 'main', remoteBranch: 'main', output: 'ok' }))
    ).toEqual({ branch: 'main', remoteBranch: 'main', forced: false, output: 'ok' });
    expect(parseMade(JSON.stringify({ path: 'src/new', created: true, kind: 'dir' }))).toEqual({
      path: 'src/new',
      kind: 'dir',
    });
    expect(parseMoved(JSON.stringify({ from: 'a.ts', to: 'lib/a.ts' }))).toEqual({
      from: 'a.ts',
      to: 'lib/a.ts',
    });
    expect(parseMoved(JSON.stringify({ from: 'a.ts', to: '../a.ts' }))).toBeNull();
    expect(parseDeleted(JSON.stringify({ path: 'a.ts', deleted: true }))).toEqual({ path: 'a.ts' });
  });

  it('a refusal says what is wrong, and an old CLI says to update', () => {
    expect(
      parsePaneRefusal(JSON.stringify({ error: 'a.ts already exists.', exists: true }))
    ).toEqual({ status: 409, code: 'exists', message: 'a.ts already exists.' });
    expect(parsePaneRefusal(JSON.stringify({ error: 'No such file: a', missing: true }))).toEqual({
      status: 404,
      code: 'not-found',
      message: 'No such file: a',
    });
    expect(parsePaneRefusal(JSON.stringify({ error: 'changed', conflict: true })).code).toBe(
      'conflict'
    );
    expect(
      parsePaneRefusal(
        'This machine’s Renkei CLI does not know the tool git_state; it may need updating.'
      )
    ).toMatchObject({ status: 501, code: 'outdated' });
    expect(parsePaneRefusal('rejected: non-fast-forward')).toEqual({
      status: 422,
      code: 'refused',
      message: 'rejected: non-fast-forward',
    });
  });
});
