'use server';

/**
 * A bot's Usage tab: what My usage shows a person (utilization/actions.ts),
 * read for one bot whoever it worked for, and who used it.
 *
 * The caller is the session's person and must be able to see the bot's
 * page: its owner, or a colleague it was shared with. Whose asks they are
 * shown is bot-usage.model.ts's rule (an owner sees everyone, a colleague
 * only themselves), applied here so nobody else's name or count leaves
 * the server for a viewer who may not see it.
 */

import { getDataStore } from '@renkei/db';
import type { ModelTokenRow, OrgToolRow, UtilizationTotals } from '@renkei/db';
import { getSessionFromCookies } from '@/lib/session';
import { resolveAgentAccess } from '@/lib/agents/access-grants';
import { listAgents } from '@/lib/agents/store';
import { getIdentityDisplay } from '@/lib/identity';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { safeTimeZone } from '../../usage/window';
import { activityCells, seriesGranularity, type ActivityCell } from '../../admin/usage/window';
import { resolvePeriod } from '../../utilization/window';
import { calendarDays, othersLine, usedByRows, type UsedByRow } from './bot-usage.model';

/** How many models and tools the tab lists. */
const LIST_LIMIT = 10;

export interface BotUsageReport {
  periodKey: string;
  days: number;
  /** The IANA zone every day in the report is bucketed in. */
  timeZone: string;
  totals: UtilizationTotals;
  /** One square per day (or hour) of the window. */
  cells: ActivityCell[];
  byModel: ModelTokenRow[];
  topTools: OrgToolRow[];
  usedBy: UsedByRow[];
  /** How many other people asked it; null for a viewer who is not told. */
  othersLine: string | null;
  error?: string;
  signedOut?: boolean;
}

const ZERO: UtilizationTotals = {
  inputTokens: 0,
  outputTokens: 0,
  chatInputTokens: 0,
  chatOutputTokens: 0,
  runs: 0,
  failures: 0,
  toolCalls: 0,
  toolErrors: 0,
};

export async function getBotUsageReport(
  agentId: string,
  requestedPeriod?: string,
  requestedTimeZone?: string
): Promise<BotUsageReport> {
  const period = resolvePeriod(requestedPeriod);
  const timeZone = safeTimeZone(requestedTimeZone);
  const empty: BotUsageReport = {
    periodKey: period.key,
    days: period.days,
    timeZone,
    totals: ZERO,
    cells: [],
    byModel: [],
    topTools: [],
    usedBy: [],
    othersLine: null,
  };

  const session = await getSessionFromCookies();
  if (!session) return { ...empty, error: 'Sign in to see its usage', signedOut: true };
  const access = await resolveAgentAccess(session.subject, agentId);
  if (!access) return { ...empty, error: 'This bot is not yours to see' };

  const span = { days: period.days, endOffsetDays: period.endOffsetDays };
  // One moment for the whole report, so the windows and the squares agree on today.
  const now = new Date();
  const window = { span, timeZone, now };
  const viewer = { subject: session.subject, isOwner: access.viewerIsOwner };
  const usage = getDataStore().usage;

  try {
    const [totals, series, byModel, topTools, askers, ownerBots] = await Promise.all([
      usage.botTotals(agentId, window),
      usage.botSeries(agentId, window, seriesGranularity(period.days)),
      usage.botTokensByModel(agentId, window, LIST_LIMIT),
      usage.botTopTools(agentId, window, LIST_LIMIT),
      usage.botAskers(agentId, window),
      listAgents(access.ownerSubject),
    ]);
    // A colleague is shown only their own row, which says "You": no
    // one else's name is looked up for them.
    const subjects = viewer.isOwner
      ? askers.flatMap((row) => (row.askedBySubject === null ? [] : [row.askedBySubject]))
      : [];
    const people: Record<string, string> = {};
    await Promise.all(
      subjects.map(async (subject) => {
        const identity = await getIdentityDisplay(subject);
        const name = identity?.displayName || identity?.email;
        if (name) people[subject] = name;
      })
    );
    const bots = Object.fromEntries(ownerBots.map((bot) => [bot.id, bot.name]));
    const usedBy = usedByRows(askers, { people, bots }, viewer);
    return {
      periodKey: period.key,
      days: period.days,
      timeZone,
      totals,
      cells: activityCells(calendarDays(series), span, now, timeZone),
      byModel,
      topTools,
      usedBy,
      othersLine: othersLine(usedBy, viewer),
    };
  } catch (error) {
    logger.error(
      '{actor} opened the usage of bot "{agent}", but it could not be read; they saw an error: {error}',
      {
        component: 'actions/bot-usage',
        ...who(session),
        agentId,
        agent: access.agent.name,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return { ...empty, error: error instanceof Error ? error.message : 'Could not read usage' };
  }
}
