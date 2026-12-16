'use server';

/**
 * security: the subject is the session's, never a parameter. This page
 * answers "what have I used", and there is no argument a caller can send
 * that turns it into someone else's answer. Operators who want another
 * person's numbers pick them on Organization usage, which checks their
 * role on every call.
 */

import { getSessionFromCookies } from '@/lib/session';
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
  /** invariant: the IANA zone every day in the report is bucketed in. */
  timeZone: string;
  totals: UtilizationTotals;
  series: OrgBucket[];
  cells: ActivityCell[];
  byModel: ModelTokenRow[];
  topAgents: TopAgentRow[];
  topTools: OrgToolRow[];
  agents: AgentUtilizationRow[];
  attention: FailureSignature[];
  surfaceTokens: OrgTokenTotals;
  /** why: ranked by tool calls per token, with no active-user rate, since there is only one person here. */
  efficientAgents: EfficientAgentRow[];
  voice: VoiceTotals;
  /** invariant: the org has a speech service. With none, and nothing ever used, the voice card is left out. */
  voiceAvailable: boolean;
  image: ImageTotals;
  /** invariant: the org has an image generation model. With none, and nothing ever drawn, the image card is left out. */
  imageAvailable: boolean;
  document: DocumentTotals;
  /**
   * invariant: counted since the week and the month began, not over the
   * charted period. Null when the organization sets no limits and they are
   * not exempt: there is nothing to show.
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
  chat: { input: 0, output: 0 },
  spaces: { input: 0, output: 0 },
  images: { input: 0, output: 0 },
  documents: { input: 0, output: 0 },
  codeSpaces: { input: 0, output: 0 },
  agents: { input: 0, output: 0 },
};

export async function getUtilizationReport(
  requestedPeriod?: string,
  requestedTimeZone?: string
): Promise<UtilizationReport> {
  const period = resolvePeriod(requestedPeriod);
  // why: validated because an unknown name would fail the query. Every
  // ledger is bucketed in the viewer's zone, so "today" means their today.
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
    limits: null,
  };

  const session = await getSessionFromCookies();
  if (!session) return { ...empty, error: 'Sign in to see your usage', signedOut: true };
  if (!session.roles.includes(ROLE_OPERATOR) && !session.roles.includes(ROLE_USER)) {
    return { ...empty, error: 'Your account has no role in this tenant' };
  }

  const subject = session.subject;
  const span = { days: period.days, endOffsetDays: period.endOffsetDays };
  // why: one moment for the whole report, so the windows the store reads
  // and the buckets drawn from them agree on what today is.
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
