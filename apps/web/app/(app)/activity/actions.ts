'use server';

/**
 * The usage page's report — one person's overall utilization.
 *
 * The subject is the SESSION's, never a parameter: this page answers "what
 * have I used", and there is no argument a caller can send that turns it
 * into someone else's answer. Operators who want another person's numbers
 * pick them on Organization usage, which checks their role on every call.
 */

import { getSessionForArea } from '@/lib/session';
import { ROLE_OPERATOR, ROLE_USER } from '@/lib/access';
import { safeTimeZone } from '../usage/window';
import {
  getAgentUtilization,
  getFailureSignatures,
  getUtilizationTotals,
  type AgentUtilizationRow,
  type FailureSignature,
  type UtilizationTotals,
} from '@/lib/usage/user-utilization';
import {
  getMostEfficientAgents,
  getOrgDailySeries,
  getSurfaceTokenTotals,
  getTokenBreakdown,
  ZERO_TOKEN_BREAKDOWN,
  type TokenBreakdownTotals,
  getTokensByModel,
  getTopAgentsByTokens,
  getTopToolsOrg,
  type EfficientAgentRow,
  type ModelTokenRow,
  type OrgTokenTotals,
  type OrgToolRow,
  type TopAgentRow,
} from '@/lib/usage/org-usage';
import { getVoiceTotals, ZERO_VOICE_TOTALS, type VoiceTotals } from '@/lib/usage/voice-usage';
import { getImageTotals, ZERO_IMAGE_TOTALS, type ImageTotals } from '@/lib/usage/image-usage';
import {
  getDocumentTotals,
  ZERO_DOCUMENT_TOTALS,
  type DocumentTotals,
} from '@/lib/usage/document-usage';
import { listImageModels } from '@/lib/chat/models';
import { resolveVoiceProvider } from '@/lib/voice/config';
import {
  activityCells,
  bucketOrgSeries,
  seriesGranularity,
  type ActivityCell,
  type OrgBucket,
} from '../admin/usage/window';
import { resolvePeriod } from './window';
import { hasTokenLimits, readOwnTokenLimits, type OwnTokenLimits } from '@/lib/token-limits/own';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export interface UtilizationReport {
  periodKey: string;
  days: number;
  /** The IANA zone every day in the report is bucketed in. */
  timeZone: string;
  totals: UtilizationTotals;
  /**
   * The same buckets Organization usage charts — tokens split by surface,
   * runs, tool calls — read for this person alone.
   */
  series: OrgBucket[];
  /** One square per day (or hour) of the window, for the activity calendar. */
  cells: ActivityCell[];
  /** This person's tokens by model. */
  byModel: ModelTokenRow[];
  /** This person's agents by tokens spent. */
  topAgents: TopAgentRow[];
  /** The tools this person called most, from a chat client or through their agents. */
  topTools: OrgToolRow[];
  agents: AgentUtilizationRow[];
  attention: FailureSignature[];
  /** This person's own tokens, split the same way Organization Usage splits the org's. */
  surfaceTokens: OrgTokenTotals;
  /** This person's own agents, ranked by tool calls per token — no active-user rate here, there's only one person. */
  efficientAgents: EfficientAgentRow[];
  /** Replies read to them and their own speech recognised. */
  voice: VoiceTotals;
  /** The org has a speech service; with none, and nothing ever used, the voice card is left out. */
  voiceAvailable: boolean;
  /** Pictures drawn for them. */
  image: ImageTotals;
  /** The org has an image generation model; with none, and nothing ever drawn, the image card is left out. */
  imageAvailable: boolean;
  /** Summaries and descriptions the model wrote for files they uploaded, and their OCR reads. */
  document: DocumentTotals;
  /** The window's tokens by what they were: platform context, files, messages, thinking and the rest. */
  breakdown: TokenBreakdownTotals;
  /**
   * Where this person stands against the organization's token limits, since
   * the week and the month began (not the charted period). Null when the
   * organization sets none and they are not exempt: there is nothing to show.
   */
  limits: OwnTokenLimits | null;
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

const ZERO_SURFACE_TOKENS: OrgTokenTotals = {
  chat: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  spaces: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  images: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  documents: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  codeSpaces: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  agents: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

export async function getUtilizationReport(
  requestedPeriod?: string,
  requestedTimeZone?: string
): Promise<UtilizationReport> {
  const period = resolvePeriod(requestedPeriod);
  // The viewer's zone, validated (an unknown name would fail the query):
  // every ledger is bucketed in it, so "today" means their today.
  const timeZone = safeTimeZone(requestedTimeZone);
  const empty: UtilizationReport = {
    periodKey: period.key,
    days: period.days,
    timeZone,
    totals: ZERO,
    series: [],
    cells: [],
    byModel: [],
    topAgents: [],
    topTools: [],
    agents: [],
    attention: [],
    surfaceTokens: ZERO_SURFACE_TOKENS,
    efficientAgents: [],
    voice: ZERO_VOICE_TOTALS,
    voiceAvailable: false,
    image: ZERO_IMAGE_TOTALS,
    imageAvailable: false,
    document: ZERO_DOCUMENT_TOTALS,
    breakdown: ZERO_TOKEN_BREAKDOWN,
    limits: null,
  };

  const session = await getSessionForArea('activity');
  if (!session) return { ...empty, error: 'Sign in to see your usage', signedOut: true };
  if (!session.roles.includes(ROLE_OPERATOR) && !session.roles.includes(ROLE_USER)) {
    return { ...empty, error: 'Your account has no role in this tenant' };
  }

  const subject = session.subject;
  const span = { days: period.days, endOffsetDays: period.endOffsetDays };
  // One moment for the whole report: the windows the store reads and the
  // buckets drawn from them agree on what today is.
  const now = new Date();
  const window = { span, timeZone, now };

  try {
    const [
      totals,
      daily,
      agents,
      attention,
      surfaceTokens,
      efficientAgents,
      voice,
      voiceProvider,
      image,
      imageModels,
      document,
      breakdown,
      byModel,
      topAgents,
      topTools,
      limits,
    ] = await Promise.all([
      getUtilizationTotals(subject, window),
      getOrgDailySeries(window, subject, seriesGranularity(period.days)),
      getAgentUtilization(subject, window),
      getFailureSignatures(subject, window),
      getSurfaceTokenTotals(window, subject),
      getMostEfficientAgents(window, 10, 3, subject),
      getVoiceTotals(window, subject),
      resolveVoiceProvider(),
      getImageTotals(window, subject),
      listImageModels(),
      getDocumentTotals(window, subject),
      getTokenBreakdown(window, subject),
      getTokensByModel(window, subject),
      getTopAgentsByTokens(window, subject),
      getTopToolsOrg(window, subject),
      readOwnTokenLimits(subject),
    ]);
    return {
      periodKey: period.key,
      days: period.days,
      timeZone,
      totals,
      series: bucketOrgSeries(daily, span, now, timeZone),
      cells: activityCells(daily, span, now, timeZone),
      byModel,
      topAgents,
      topTools,
      agents,
      attention,
      surfaceTokens,
      efficientAgents,
      voice,
      voiceAvailable: voiceProvider !== null,
      image,
      imageAvailable: imageModels.length > 0,
      document,
      breakdown,
      limits: hasTokenLimits(limits) ? limits : null,
    };
  } catch (error) {
    logger.error(
      '{actor} opened the utilization report, but it could not be read; they saw an error: {error}',
      {
        component: 'actions/utilization',
        ...who(session),
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return { ...empty, error: error instanceof Error ? error.message : 'Could not read usage' };
  }
}
