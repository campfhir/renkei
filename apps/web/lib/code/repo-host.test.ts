import { GITHUB, ATLASSIAN_BITBUCKET } from '@renkei/provider-grants';
import { hostAdapterFor } from './repo-host';
import { githubRunOf } from './repo-host-github';
import { bitbucketRunOf } from './repo-host-bitbucket';

const context = { subject: 'person@example.com', origin: 'https://example.test' };

describe('hostAdapterFor', () => {
  it('dispatches GitHub for the GITHUB provider-grants constant', () => {
    expect(hostAdapterFor(GITHUB, context)).not.toBeNull();
  });

  it('dispatches Bitbucket for the ATLASSIAN_BITBUCKET provider-grants constant', () => {
    // spaces.repo_provider is written as this exact constant
    // (api/tenant/[tenantId]/code/spaces/route.ts) — a bare 'bitbucket'
    // literal here previously made every real Bitbucket project's
    // Pulls/Commits card read "host not supported".
    expect(ATLASSIAN_BITBUCKET).toBe('atlassian-bitbucket');
    expect(hostAdapterFor(ATLASSIAN_BITBUCKET, context)).not.toBeNull();
  });

  it('returns null for a bare "bitbucket" string and any other unknown provider', () => {
    expect(hostAdapterFor('bitbucket', context)).toBeNull();
    expect(hostAdapterFor('gitlab', context)).toBeNull();
    expect(hostAdapterFor('', context)).toBeNull();
  });
});

describe('a pipeline run as each host lists it', () => {
  it('a finished GitHub run carries its workflow, title, who started it and how long it took', () => {
    expect(
      githubRunOf('acme', 'shop', {
        id: 9001,
        name: 'CI',
        display_title: 'Retry failed invoices',
        status: 'completed',
        conclusion: 'success',
        head_branch: 'main',
        run_started_at: '2026-09-21T09:30:00Z',
        updated_at: '2026-09-21T09:34:05Z',
        actor: { login: 'ada' },
        triggering_actor: { login: 'grace' },
      })
    ).toEqual({
      id: '9001',
      state: 'success',
      ref: 'main',
      url: 'https://github.com/acme/shop/actions/runs/9001',
      startedAt: '2026-09-21T09:30:00Z',
      name: 'CI',
      title: 'Retry failed invoices',
      actor: 'grace',
      durationSeconds: 245,
    });
  });

  it('a GitHub run still going has no length, and a bare one only what it says', () => {
    const run = githubRunOf('acme', 'shop', {
      id: 9002,
      status: 'in_progress',
      head_branch: 'develop',
      run_started_at: '2026-09-21T09:30:00Z',
      updated_at: '2026-09-21T09:31:00Z',
    });
    expect(run).toEqual({
      id: '9002',
      state: 'running',
      ref: 'develop',
      url: 'https://github.com/acme/shop/actions/runs/9002',
      startedAt: '2026-09-21T09:30:00Z',
    });
  });

  it('a finished Bitbucket run carries its pipeline, who started it and how long it took', () => {
    expect(
      bitbucketRunOf('acme', 'shop', {
        build_number: 41,
        state: { name: 'COMPLETED', result: { name: 'FAILED' } },
        target: { ref_name: 'main', selector: { type: 'custom', pattern: 'deploy' } },
        creator: { display_name: 'Ada Lovelace' },
        created_on: '2026-09-21T09:30:00Z',
        duration_in_seconds: 75,
      })
    ).toEqual({
      id: '41',
      state: 'failure',
      ref: 'main',
      url: 'https://bitbucket.org/acme/shop/pipelines/results/41',
      startedAt: '2026-09-21T09:30:00Z',
      name: 'deploy',
      actor: 'Ada Lovelace',
      durationSeconds: 75,
    });
  });

  it('a Bitbucket run still going has no length yet, and one with no build number is left out', () => {
    const running = bitbucketRunOf('acme', 'shop', {
      build_number: 42,
      state: { name: 'IN_PROGRESS', stage: { name: 'RUNNING' } },
      target: { ref_name: 'develop', selector: { type: 'default' } },
      created_on: '2026-09-21T09:30:00Z',
      duration_in_seconds: 12,
    });
    expect(running).toMatchObject({ state: 'running', name: 'default' });
    expect(running).not.toHaveProperty('durationSeconds');
    expect(bitbucketRunOf('acme', 'shop', { state: {} })).toBeNull();
  });
});
