/**
 * The browser suite's areas, which CI runs as jobs of their own
 * (.github/workflows/ci.yml, `e2e (<area>)`): a failure says what part of
 * the product broke, and each job is short enough that the whole suite
 * finishes in minutes. `E2E_AREA=<area>` (playwright.config.ts) runs one
 * area; with it unset the whole suite runs, as it does locally.
 *
 *   vendors   connectors to other companies' systems: Jira, Microsoft,
 *             Salesforce, Fabric and Power BI, ADManager, file shares
 *   code      code projects: checkouts, pipelines, environments, git hosts
 *   cli       the renkei command against the real server
 *   platform  everything else: chat, agents, admin, navigation, the crawl
 *
 * A spec not named below is platform's, so a new spec is always in an
 * area. Every area runs on every change.
 */

type Named = 'vendors' | 'code' | 'cli';

const NAMED: Record<Named, readonly string[]> = {
  vendors: [
    'admanager',
    'admin-change-queue',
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
    'jira-admin-automation',
    'jira-admin-changes',
    'jira-admin-fields',
    'jira-admin-spaces',
    'jira-admin-work-types',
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
    'code-project-artifacts',
    'code-projects-list',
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
    'local-code-project',
    'pipeline-assistant',
    'pipeline-secrets-card',
    'pipeline-set-variable',
    'pr-watch',
    'project-instructions',
    'project-pulls-commits',
    'project-tabs',
    'project-templates',
    'project-tools-popover',
    'sandbox-size-requests',
    'transfers',
  ],
  cli: ['cli'],
};

export type Area = Named | 'platform';
export const AREAS: readonly Area[] = ['vendors', 'code', 'cli', 'platform'];

/** The area of a spec, by its file name (`code.spec.ts`). */
export function areaOf(file: string): Area {
  const spec = file.replace(/^.*\//, '').replace(/\.spec\.ts$/, '');
  return AREAS.find((area) => area !== 'platform' && NAMED[area].includes(spec)) ?? 'platform';
}

function filesOf(specs: readonly string[]): RegExp {
  return new RegExp(`(^|/)(${specs.join('|')})\\.spec\\.ts$`);
}

/**
 * What playwright.config.ts gives a project to run one area: the area's
 * specs, or for platform every spec but the named ones.
 */
export function areaFilter(area: Area): { testMatch?: RegExp; testIgnore?: RegExp } {
  if (area === 'platform') return { testIgnore: filesOf(Object.values(NAMED).flat()) };
  return { testMatch: filesOf(NAMED[area]) };
}

/** Named specs with no file: a rename that left its area behind. */
export function missingSpecs(files: readonly string[]): string[] {
  const present = new Set(files.map((file) => file.replace(/\.spec\.ts$/, '')));
  return Object.values(NAMED)
    .flat()
    .filter((spec) => !present.has(spec));
}

/** E2E_AREA, checked: unset runs every area. */
export function parseArea(value: string | undefined): Area | null {
  if (!value) return null;
  const area = AREAS.find((known) => known === value);
  if (!area) throw new Error(`E2E_AREA must be one of ${AREAS.join(', ')}; got "${value}"`);
  return area;
}
