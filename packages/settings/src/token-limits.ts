/**
 * invariant: a person's limit covers their chats and their agents alike,
 * because the token ledger (llm_calls) attributes an agent's calls to its
 * owner.
 *
 * invariant: the limit is checked where work starts (a chat turn in the web
 * app's start-turn, a run in @renkei/agents' createAgentRun) and nowhere
 * else. A turn or a run already going finishes, however far past the limit
 * it ends, so a limit is a threshold, not a hard ceiling on the ledger.
 *
 * why: a check that cannot read answers "allowed". A database blip is not a
 * reason to stop everyone's work.
 */

import { getDataStore, type ModelSpend, type TokenLimitBoostRecord } from '@renkei/db';
import { ok, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { getOrgSettings, type ModelTokenLimit, type OrgSettings } from './index';
import { isTimeZone, zoneAbbreviation, zonedParts, zonedTime } from './zone-time';

export const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export interface TokenLimitPolicy {
  weekly: number;
  monthly: number;
  /** invariant: 0 Sunday … 6 Saturday. */
  weekResetDay: number;
  /** invariant: minutes after midnight, on a clock in `timeZone`. */
  weekResetMinute: number;
  /** invariant: the IANA zone the resets are told in: the week's day and time, and the month's 1st at 00:00. */
  timeZone: string;
  models: Record<string, ModelTokenLimit>;
}

export function tokenLimitPolicy(settings: OrgSettings): TokenLimitPolicy {
  return {
    weekly: Math.max(0, Math.trunc(settings.tokenLimitWeekly)),
    monthly: Math.max(0, Math.trunc(settings.tokenLimitMonthly)),
    weekResetDay: ((Math.trunc(settings.tokenLimitWeekResetDay) % 7) + 7) % 7,
    weekResetMinute: Math.min(Math.max(0, Math.trunc(settings.tokenLimitWeekResetMinute)), 1439),
    timeZone: isTimeZone(settings.tokenLimitTimeZone) ? settings.tokenLimitTimeZone : 'UTC',
    models: settings.modelTokenLimits,
  };
}

/** why: with no limit set, nothing needs reading. */
export function policyLimitsAnything(policy: TokenLimitPolicy): boolean {
  return policy.weekly > 0 || policy.monthly > 0 || Object.keys(policy.models).length > 0;
}

/**
 * invariant: the reset is `resetDay` at `resetMinute` past midnight on a
 * clock in `timeZone`, and the next reset is the same wall time seven days
 * on, so a week that holds a daylight-saving change is an hour off 168.
 */
export function weekBounds(
  now: Date,
  resetDay: number,
  resetMinute: number,
  timeZone = 'UTC'
): { startsAt: Date; resetsAt: Date } {
  const wall = zonedParts(now, timeZone);
  const hour = Math.floor(resetMinute / 60);
  const minute = resetMinute % 60;
  const resetOn = (day: number) => zonedTime(timeZone, wall.year, wall.month, day, hour, minute);
  let day = wall.day - ((wall.weekday - resetDay + 7) % 7);
  // why: the reset day is today and its time has not come, so the week began seven days ago.
  if (resetOn(day).getTime() > now.getTime()) day -= 7;
  return { startsAt: resetOn(day), resetsAt: resetOn(day + 7) };
}

export function weekStart(
  now: Date,
  resetDay: number,
  resetMinute: number,
  timeZone = 'UTC'
): Date {
  return weekBounds(now, resetDay, resetMinute, timeZone).startsAt;
}

export function monthStart(now: Date, timeZone = 'UTC'): Date {
  const wall = zonedParts(now, timeZone);
  return zonedTime(timeZone, wall.year, wall.month, 1);
}

export function nextMonthStart(now: Date, timeZone = 'UTC'): Date {
  const wall = zonedParts(now, timeZone);
  return zonedTime(timeZone, wall.year, wall.month + 1, 1);
}

export interface TokenLimitPeriods {
  week: { startsAt: Date; resetsAt: Date };
  month: { startsAt: Date; resetsAt: Date };
}

export function tokenLimitPeriods(policy: TokenLimitPolicy, now: Date): TokenLimitPeriods {
  return {
    week: weekBounds(now, policy.weekResetDay, policy.weekResetMinute, policy.timeZone),
    month: {
      startsAt: monthStart(now, policy.timeZone),
      resetsAt: nextMonthStart(now, policy.timeZone),
    },
  };
}

export interface PeriodProgress {
  /** invariant: null when the organization has no limit for this period. */
  limit: number | null;
  /** invariant: boost tokens granted for this period, on top of the limit. */
  boost: number;
  used: number;
  startsAt: Date;
  resetsAt: Date;
}

export interface ModelProgress {
  llmModelId: string;
  week: { limit: number | null; used: number };
  month: { limit: number | null; used: number };
}

export interface TokenLimitStatus {
  /** invariant: no limit applies to this person; the numbers are still what they used. */
  exempt: boolean;
  timeZone: string;
  week: PeriodProgress;
  month: PeriodProgress;
  /** invariant: one entry per model the organization limits. */
  models: ModelProgress[];
  boosts: TokenLimitBoostRecord[];
}

export interface TokenLimitInputs {
  policy: TokenLimitPolicy;
  now: Date;
  exempt: boolean;
  /** invariant: boosts still running at `now`. */
  boosts: readonly TokenLimitBoostRecord[];
  weekSpend: readonly ModelSpend[];
  monthSpend: readonly ModelSpend[];
}

const total = (spend: readonly ModelSpend[]) => spend.reduce((sum, row) => sum + row.tokens, 0);
const onModel = (spend: readonly ModelSpend[], llmModelId: string) =>
  spend.find((row) => row.llmModelId === llmModelId)?.tokens ?? 0;
const limitOf = (value: number) => (value > 0 ? value : null);

export function buildTokenLimitStatus(inputs: TokenLimitInputs): TokenLimitStatus {
  const { policy, now } = inputs;
  const periods = tokenLimitPeriods(policy, now);
  const running = inputs.boosts.filter((boost) => boost.expiresAt.getTime() > now.getTime());
  const boosted = (period: 'week' | 'month') =>
    running.filter((boost) => boost.period === period).reduce((sum, b) => sum + b.tokens, 0);
  return {
    exempt: inputs.exempt,
    timeZone: policy.timeZone,
    week: {
      limit: limitOf(policy.weekly),
      boost: boosted('week'),
      used: total(inputs.weekSpend),
      ...periods.week,
    },
    month: {
      limit: limitOf(policy.monthly),
      boost: boosted('month'),
      used: total(inputs.monthSpend),
      ...periods.month,
    },
    models: Object.entries(policy.models)
      .map(([llmModelId, limit]) => ({
        llmModelId,
        week: { limit: limitOf(limit.weekly), used: onModel(inputs.weekSpend, llmModelId) },
        month: { limit: limitOf(limit.monthly), used: onModel(inputs.monthSpend, llmModelId) },
      }))
      .sort((a, b) => (a.llmModelId < b.llmModelId ? -1 : a.llmModelId > b.llmModelId ? 1 : 0)),
    boosts: running,
  };
}

export interface TokenLimitBlock {
  period: 'week' | 'month';
  /** invariant: null when the limit reached is the person's overall one, not a model's. */
  llmModelId: string | null;
  /** invariant: the limit in force, boosts included. */
  limit: number;
  used: number;
  resetsAt: Date;
  /** invariant: UTC when left out. */
  timeZone?: string;
}

/**
 * invariant: a null `llmModelId` names no model, so only the overall limits
 * apply.
 *
 * why: the week is named before the month, and the person's overall limit
 * before a model's. The nearest reset and the widest stop are what the
 * person needs to hear.
 */
export function tokenLimitBlock(
  status: TokenLimitStatus,
  llmModelId: string | null
): TokenLimitBlock | null {
  if (status.exempt) return null;
  for (const period of ['week', 'month'] as const) {
    const progress = status[period];
    if (progress.limit !== null && progress.used >= progress.limit + progress.boost) {
      return {
        period,
        llmModelId: null,
        limit: progress.limit + progress.boost,
        used: progress.used,
        resetsAt: progress.resetsAt,
        timeZone: status.timeZone,
      };
    }
  }
  const model =
    llmModelId === null ? undefined : status.models.find((m) => m.llmModelId === llmModelId);
  if (!model) return null;
  for (const period of ['week', 'month'] as const) {
    const progress = model[period];
    if (progress.limit !== null && progress.used >= progress.limit) {
      return {
        period,
        llmModelId: model.llmModelId,
        limit: progress.limit,
        used: progress.used,
        resetsAt: status[period].resetsAt,
        timeZone: status.timeZone,
      };
    }
  }
  return null;
}

/** example: 1,234,567 → "1.2M"; exact below a thousand. */
export function formatTokenCount(tokens: number): string {
  const short = (value: number, unit: string) =>
    `${value >= 100 ? Math.round(value) : Math.round(value * 10) / 10}${unit}`;
  if (tokens >= 1_000_000_000) return short(tokens / 1_000_000_000, 'B');
  if (tokens >= 1_000_000) return short(tokens / 1_000_000, 'M');
  if (tokens >= 1_000) return short(tokens / 1_000, 'K');
  return String(tokens);
}

/** example: "Monday 16 November at 00:00 UTC"; in another zone it names that zone ("… at 09:00 EST"). */
export function formatResetAt(at: Date, timeZone = 'UTC'): string {
  const months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  const two = (value: number) => String(value).padStart(2, '0');
  const wall = zonedParts(at, timeZone);
  return `${WEEKDAY_NAMES[wall.weekday]} ${wall.day} ${months[wall.month - 1]} at ${two(
    wall.hour
  )}:${two(wall.minute)} ${zoneAbbreviation(at, timeZone)}`;
}

/**
 * invariant: `whose` is "You have" for the person themselves, or a name
 * ("Ada Lovelace has") when someone else's agent was asked to run.
 */
export function tokenLimitMessage(
  block: TokenLimitBlock,
  options: {
    modelLabel?: string | null;
    whose?: string;
    /** why: false leaves the figures out, for a reader who is not the person whose limit it is. */
    showUsage?: boolean;
  } = {}
): string {
  const whose = options.whose ?? 'You have';
  const period = block.period === 'week' ? 'weekly' : 'monthly';
  const used =
    options.showUsage === false
      ? ''
      : ` (${formatTokenCount(block.used)} of ${formatTokenCount(block.limit)})`;
  const reset = `It resets ${formatResetAt(block.resetsAt, block.timeZone)}.`;
  if (block.llmModelId !== null) {
    const model = options.modelLabel ? `the model ${options.modelLabel}` : 'this model';
    return `${whose} reached the ${period} token limit for ${model}${used}. ${reset} Another model can still be used.`;
  }
  return `${whose} reached the ${period} token limit${used}. ${reset} An operator can grant a boost.`;
}

async function readPolicy(): Promise<Result<TokenLimitPolicy, 'DB_ERROR'>> {
  const settings = await getOrgSettings();
  if (!settings.ok) return settings;
  return ok(tokenLimitPolicy(settings.val));
}

export async function getTokenLimitStatus(
  subject: string,
  now: Date = new Date()
): Promise<Result<TokenLimitStatus, 'DB_ERROR'>> {
  const policy = await readPolicy();
  if (!policy.ok) return policy;
  const periods = tokenLimitPeriods(policy.val, now);
  const store = getDataStore().tokenLimits;
  const read = await wrapAsync(
    () =>
      Promise.all([
        store.isExempt(subject),
        store.activeBoosts(now, subject),
        store.spentSince(subject, periods.week.startsAt),
        store.spentSince(subject, periods.month.startsAt),
      ]),
    'DB_ERROR' as const
  );
  if (!read.ok) return read;
  const [exempt, boosts, weekSpend, monthSpend] = read.val;
  return ok(
    buildTokenLimitStatus({ policy: policy.val, now, exempt, boosts, weekSpend, monthSpend })
  );
}

/**
 * invariant: a null `llmModelId` means the organization's default model,
 * which is looked up only when some model carries a limit of its own. A
 * read that fails goes ahead.
 */
export async function checkTokenLimit(
  subject: string,
  llmModelId: string | null,
  now: Date = new Date()
): Promise<TokenLimitBlock | null> {
  const policy = await readPolicy();
  if (!policy.ok || !policyLimitsAnything(policy.val)) return null;
  const status = await getTokenLimitStatus(subject, now);
  if (!status.ok) return null;
  let modelId = llmModelId;
  if (modelId === null && status.val.models.length > 0) {
    const fallback = await wrapAsync(
      () => getDataStore().llmModels.findEnabledChatModel(null),
      'DB_ERROR' as const
    );
    modelId = fallback.ok ? (fallback.val?.id ?? null) : null;
  }
  return tokenLimitBlock(status.val, modelId);
}
