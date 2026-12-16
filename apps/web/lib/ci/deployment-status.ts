/**
 * security: nothing here is secret: no variable, no token (not even its hint),
 * no pipeline text. A space is the person's when they own it or it is shared
 * with them.
 *
 * invariant: nothing here calls a code host. It is the reading the Environments
 * page shows (health-rules.ts), from Renkei's own rows.
 */

import { getDataStore, type CiDeploymentRecord } from '@renkei/db';
import { listAccessibleSpaceIds } from '@/lib/chat/access';
import { listSpacesById, type SpaceRow } from '@/lib/chat/spaces';
import { spaceEnvironments } from './environments';
import { healthView } from './health';
import { readHealth, spanLabel, type HealthState } from './health-rules';

export interface DeploymentLine {
  status: string;
  commit: string;
  branch: string | null;
  runUrl: string | null;
  detail: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface EnvironmentStatus {
  name: string;
  production: boolean;
  branches: string[];
  /** invariant: the last deployment reported, whatever came of it. */
  latest: DeploymentLine | null;
  /** invariant: the last one that succeeded, which is what runs there. */
  running: DeploymentLine | null;
  /**
   * invariant: null when the application has never been given a way to check
   * in.
   */
  health: {
    state: HealthState;
    missed: number;
    message: string | null;
    version: string | null;
    lastCheckIn: string | null;
    nextDue: string | null;
    every: string;
  } | null;
}

export interface SpaceStatus {
  id: string;
  name: string;
  repository: string;
  environments: EnvironmentStatus[];
}

function line(record: CiDeploymentRecord): DeploymentLine {
  return {
    status: record.status,
    commit: record.commitSha,
    branch: record.branch,
    runUrl: record.runUrl,
    detail: record.detail,
    startedAt: record.startedAt.toISOString(),
    finishedAt: record.finishedAt?.toISOString() ?? null,
  };
}

export async function codeSpacesOf(subject: string, spaceId?: string): Promise<SpaceRow[]> {
  const ids = await listAccessibleSpaceIds(subject);
  const wanted = spaceId ? ids.filter((id) => id === spaceId) : ids;
  return (await listSpacesById(wanted, { orderBy: 'name' })).filter((p) => p.repo !== null);
}

const HISTORY = 50;

export async function spaceStatus(space: SpaceRow, now: Date): Promise<SpaceStatus> {
  const store = getDataStore();
  const [environments, deployments, health] = await Promise.all([
    spaceEnvironments(space.id),
    store.ciDeployments.recent([space.id], HISTORY),
    store.ciHealth.listForSpace(space.id),
  ]);
  return {
    id: space.id,
    name: space.name,
    repository: space.repo?.fullName ?? '',
    environments: environments.map((environment) => {
      const same = (name: string) => name.toLowerCase() === environment.name.toLowerCase();
      const here = deployments.filter((d) => same(d.environment));
      const running = here.find((d) => d.status === 'succeeded');
      const checkins = health.find((h) => same(h.environment));
      const view = checkins ? healthView(checkins) : null;
      const reading = view ? readHealth(view, now.getTime()) : null;
      return {
        name: environment.name,
        production: environment.production,
        branches: environment.branches,
        latest: here[0] ? line(here[0]) : null,
        running: running ? line(running) : null,
        health:
          view && reading
            ? {
                state: reading.state,
                missed: reading.missed,
                message: view.message,
                version: view.version,
                lastCheckIn: view.sentAt,
                nextDue: reading.dueAt,
                every: spanLabel(reading.intervalSeconds),
              }
            : null,
      };
    }),
  };
}

/** invariant: newest first. */
export async function deploymentHistory(
  spaceId: string,
  environment: string | null,
  limit: number
): Promise<(DeploymentLine & { environment: string })[]> {
  const rows = await getDataStore().ciDeployments.recent([spaceId], environment ? 200 : limit);
  return rows
    .filter((d) => !environment || d.environment.toLowerCase() === environment.toLowerCase())
    .slice(0, limit)
    .map((d) => ({ environment: d.environment, ...line(d) }));
}

const HEALTH_WORDS: Record<HealthState, string> = {
  waiting: 'no check-in yet',
  starting: 'starting',
  healthy: 'healthy',
  degraded: 'degraded',
  error: 'error',
  stopping: 'stopping',
  late: 'potentially failing (a check-in is overdue)',
  failed: 'failed (stopped checking in)',
  stopped: 'stopped',
};

function deploymentWords(d: DeploymentLine): string {
  const parts = [
    `${d.status}`,
    `commit ${d.commit.slice(0, 7)}`,
    d.branch ? `from ${d.branch}` : '',
    `at ${d.finishedAt ?? d.startedAt}`,
    d.detail ? `— ${d.detail}` : '',
    d.runUrl ? `(${d.runUrl})` : '',
  ];
  return parts.filter(Boolean).join(' ');
}

export function statusText(spaces: SpaceStatus[]): string {
  if (spaces.length === 0) return 'No code space of yours has anything to show.';
  const lines: string[] = [];
  for (const space of spaces) {
    lines.push(`Space "${space.name}" (${space.repository}) — id ${space.id}`);
    for (const environment of space.environments) {
      const branches = environment.branches.length
        ? `branches: ${environment.branches.join(', ')}`
        : 'no branch assigned';
      lines.push(
        `  ${environment.name}${environment.production ? ' (production)' : ''} — ${branches}`
      );
      lines.push(
        `    last deployment: ${environment.latest ? deploymentWords(environment.latest) : 'none reported'}`
      );
      if (environment.running && environment.running !== environment.latest) {
        lines.push(`    running: ${deploymentWords(environment.running)}`);
      }
      const health = environment.health;
      if (!health) {
        lines.push('    health: the application does not check in');
      } else {
        const said = [
          HEALTH_WORDS[health.state],
          health.missed > 0 ? `${health.missed} check-in(s) missed` : '',
          health.lastCheckIn ? `last check-in ${health.lastCheckIn}` : '',
          health.nextDue ? `next due ${health.nextDue} (every ${health.every})` : '',
          health.version ? `version ${health.version}` : '',
          health.message ? `said: ${health.message}` : '',
        ];
        lines.push(`    health: ${said.filter(Boolean).join('; ')}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}
