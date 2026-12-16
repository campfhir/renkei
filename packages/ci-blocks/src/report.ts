/**
 * why: every deploy step of a pipeline built from blocks tells Renkei that
 * it started, then that it succeeded or failed, so the Deployments page
 * shows what runs where without anyone typing it in.
 *
 * security: a report carries no secret. It is signed by the host: a
 * Bitbucket step with `oidc: true` holds a short-lived OpenID Connect token
 * for itself (`$BITBUCKET_STEP_OIDC_TOKEN`), and a GitHub job allowed
 * `id-token: write` asks the runner for one with Renkei as its audience.
 * Renkei checks the token against the host's published keys and learns
 * from it which repository is reporting; the body says which environment,
 * commit and target, and how it went.
 *
 * invariant: a report that cannot be sent never fails the deploy: curl's
 * answer is printed and the step goes on.
 */

import type { Host } from './render';

export interface ReportTo {
  /** example: https://renkei.example.com/api/deployments/report */
  url: string;
  /** invariant: the audience a GitHub job asks its token for, Renkei's own address. */
  audience: string;
}

export const REPORT_PATH = '/api/deployments/report';

export type ReportStatus = 'started' | 'succeeded' | 'failed';

const HOST_ENV: Record<Host, { commit: string; branch: string; run: string; token: string }> = {
  bitbucket: {
    commit: '$BITBUCKET_COMMIT',
    branch: '$BITBUCKET_BRANCH',
    run: '$BITBUCKET_BUILD_NUMBER',
    token: '$BITBUCKET_STEP_OIDC_TOKEN',
  },
  github: {
    commit: '$GITHUB_SHA',
    branch: '$GITHUB_REF_NAME',
    run: '$GITHUB_RUN_ID',
    token: '$renkei_token',
  },
};

/**
 * why: backslashes first, then the quotes, so neither ends the string
 * early. `$` is left as it is: the body's variables are meant to expand.
 */
const shellDoubleQuoted = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/** invariant: the names that reach here are letters, digits, . _ - and /. */
const quoted = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

/**
 * why: `status` and `detail` are shell words (a literal or a variable), so
 * the finishing report can pass what the step's exit code says.
 */
export function reportCommand(
  host: Host,
  to: ReportTo,
  environment: string,
  target: string | null,
  status: string,
  detail: string
): string {
  const env = HOST_ENV[host];
  const body =
    `{"environment":"${environment}","status":"${status}","commit":"${env.commit}",` +
    `"branch":"${env.branch}","run":"${env.run}","target":"${target ?? ''}","detail":"${detail}"}`;
  const lines = [
    'if command -v curl >/dev/null 2>&1; then',
    ...(host === 'github'
      ? [
          `  renkei_token=$(curl -sS "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=${encodeURIComponent(to.audience)}" -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" | sed -n 's/.*"value":"\\([^"]*\\)".*/\\1/p')`,
        ]
      : []),
    `  curl -sS --max-time 15 -o /dev/null -w 'Renkei took the report (%{http_code})\\n' -X POST ${quoted(to.url)} -H "Authorization: Bearer ${env.token}" -H 'Content-Type: application/json' -d "${shellDoubleQuoted(body)}" || echo 'Renkei could not be reached; the deploy goes on' >&2`,
    'else',
    "  echo 'curl is not installed, so Renkei was not told of this deploy' >&2",
    'fi',
  ];
  return lines.join('\n');
}

/** vendor: Bitbucket's `after-script` sees the step's exit code as $BITBUCKET_EXIT_CODE. */
export const BITBUCKET_OUTCOME =
  'if [ "$BITBUCKET_EXIT_CODE" = 0 ]; then renkei_status=succeeded; renkei_detail=; else renkei_status=failed; renkei_detail="exit code $BITBUCKET_EXIT_CODE"; fi';

/** invariant: the job's status (`job.status`) is passed in as $RENKEI_JOB_STATUS. */
export const GITHUB_OUTCOME =
  'if [ "$RENKEI_JOB_STATUS" = success ]; then renkei_status=succeeded; renkei_detail=; else renkei_status=failed; renkei_detail="$RENKEI_JOB_STATUS"; fi';

const PLACEHOLDER = 'echo "your deploy commands go here"';

export function reportSnippet(host: Host, to: ReportTo, environment: string): string {
  const started = reportCommand(host, to, environment, null, 'started', '');
  const ended = reportCommand(host, to, environment, null, '$renkei_status', '$renkei_detail');
  const block = (text: string, indent: string) =>
    text
      .split('\n')
      .map((line) => `${indent}${line}`)
      .join('\n');
  if (host === 'bitbucket') {
    return [
      '- step:',
      `    name: Deploy ${environment}`,
      `    deployment: ${environment}`,
      '    # Lets the step prove to Renkei which repository it runs for.',
      '    oidc: true',
      '    script:',
      '      - |',
      block(started, '        '),
      `      - ${PLACEHOLDER}`,
      '    after-script:',
      '      - |',
      block(`${BITBUCKET_OUTCOME}\n${ended}`, '        '),
      '',
    ].join('\n');
  }
  return [
    'deploy:',
    '  runs-on: ubuntu-latest',
    `  environment: ${environment}`,
    '  # Lets the job prove to Renkei which repository it runs for.',
    '  permissions:',
    '    contents: read',
    '    id-token: write',
    '  steps:',
    '    - name: Tell Renkei the deploy started',
    '      run: |',
    block(started, '        '),
    '    - name: Deploy',
    `      run: ${PLACEHOLDER}`,
    '    - name: Tell Renkei how the deploy went',
    '      if: always()',
    '      env:',
    '        RENKEI_JOB_STATUS: ${{ job.status }}',
    '      run: |',
    block(`${GITHUB_OUTCOME}\n${ended}`, '        '),
    '',
  ].join('\n');
}
