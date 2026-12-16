/**
 * why: CI runs each area as a job of its own (.github/workflows/ci.yml,
 * `e2e (<area>)`), so a failure says what part of the product broke and each
 * job is short enough that the whole suite finishes in minutes.
 *
 * invariant: a spec not named below is platform's, so a new spec is always
 * in an area. vendors is connectors to other companies' systems (Jira,
 * Microsoft, Salesforce, Fabric and Power BI, ADManager, file shares); code
 * is code spaces (checkouts, pipelines, environments, git hosts); cli is the
 * renkei command against the real server; platform is everything else.
 */

type Named = 'vendors' | 'code' | 'cli';

const NAMED: Record<Named, readonly string[]> = {
  vendors: [
    'admanager',
    'connector-audience-hint',
    'connector-logos',
    'connectors',
    'directory-action-preview',
    'email-card-discard',
    'entra-developer',
    'fabric',
    'file-shares',
    'issue-cards',
    'jira-admin',
    'jsm-create-request-card',
    'knowledge-sources',
    'microsoft-teams-onenote',
    'outlook-indexing',
    'powerbi',
    'salesforce',
    'salesforce-admin',
  ],
  code: [
    'admin-sandboxes',
    'branch-switcher',
    'ci-blocks',
    'ci-targets',
    'code',
    'code-actions',
    'code-chat-width',
    'code-concurrent-chats',
    'code-downloads',
    'code-file-management',
    'code-mobile',
    'code-notebook',
    'code-pane-layout',
    'code-pipelines',
    'code-space-artifacts',
    'code-space-bots',
    'code-spaces-list',
    'code-services',
    'code-services-page',
    'code-subagent',
    'code-themes',
    'code-uploads',
    'deployment-notifications',
    'environments',
    'existing-pipeline',
    'health-checkins',
    'host-tool-cards',
    'local-code-space',
    'pipeline-assistant',
    'pipeline-secrets-card',
    'pipeline-set-variable',
    'pr-watch',
    'space-instructions',
    'space-pulls-commits',
    'space-tabs',
    'space-templates',
    'space-tools-popover',
    'sandbox-size-requests',
    'transfers',
  ],
  cli: ['cli'],
};

export type Area = Named | 'platform';
export const AREAS: readonly Area[] = ['vendors', 'code', 'cli', 'platform'];

export function areaOf(file: string): Area {
  const spec = file.replace(/^.*\//, '').replace(/\.spec\.ts$/, '');
  return AREAS.find((area) => area !== 'platform' && NAMED[area].includes(spec)) ?? 'platform';
}

function filesOf(specs: readonly string[]): RegExp {
  return new RegExp(`(^|/)(${specs.join('|')})\\.spec\\.ts$`);
}

export function areaFilter(area: Area): { testMatch?: RegExp; testIgnore?: RegExp } {
  if (area === 'platform') return { testIgnore: filesOf(Object.values(NAMED).flat()) };
  return { testMatch: filesOf(NAMED[area]) };
}

/** why: a named spec with no file is a rename that left its area behind. */
export function missingSpecs(files: readonly string[]): string[] {
  const present = new Set(files.map((file) => file.replace(/\.spec\.ts$/, '')));
  return Object.values(NAMED)
    .flat()
    .filter((spec) => !present.has(spec));
}

/** invariant: null (E2E_AREA unset) runs every area. */
export function parseArea(value: string | undefined): Area | null {
  if (!value) return null;
  const area = AREAS.find((known) => known === value);
  if (!area) throw new Error(`E2E_AREA must be one of ${AREAS.join(', ')}; got "${value}"`);
  return area;
}
