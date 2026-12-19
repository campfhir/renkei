'use server';

/**
 * Organization Usage's report — the operator's tenant-wide counterpart to
 * "My usage", and, with a subject, the same report for one person along
 * with who that person is (the old People page, folded in here). Gated on
 * ROLE_OPERATOR on every call, the same way every other admin action in
 * this app is: a page-level check is not enough on its own, because a
 * server action is reachable on its own.
 */

import { getSessionFromCookies } from '@/lib/session';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { safeTimeZone } from '../../usage/window';
import {
  getMostEfficientAgents,
  getOrgActivityTotals,
  getOrgDailySeries,
  getSurfaceTokenTotals,
  getTokenBreakdown,
  ZERO_TOKEN_BREAKDOWN,
  type TokenBreakdownTotals,
  getTokensByModel,
  getTopAgentsByTokens,
  getTopToolsOrg,
  getTopUsers,
  listPeople,
  type EfficientAgentRow,
  type ModelTokenRow,
  type OrgActivityTotals,
  type OrgTokenTotals,
  type OrgToolRow,
  type PersonOption,
  type TopAgentRow,
} from '@/lib/usage/org-usage';
import { getPersonProfile, type PersonProfile } from '@/lib/usage/person-profile';
import { listAgentsForOwner } from '@/lib/agents/runs-view';
import {
  getVoiceTotals,
  getVoiceUsers,
  ZERO_VOICE_TOTALS,
  type VoiceTotals,
} from '@/lib/usage/voice-usage';
import { rankVoiceUsers, type RankedVoiceUserRow } from '@/lib/usage/voice-window';
import {
  getImageTotals,
  getImageUsers,
  ZERO_IMAGE_TOTALS,
  type ImageTotals,
} from '@/lib/usage/image-usage';
import { rankImageUsers, type RankedImageUserRow } from '@/lib/usage/image-window';
import {
  getDocumentTotals,
  ZERO_DOCUMENT_TOTALS,
  type DocumentTotals,
} from '@/lib/usage/document-usage';
import {
  activityCells,
  bucketOrgSeries,
  rankUsers,
  resolvePeriod,
  seriesGranularity,
  type ActivityCell,
  type OrgBucket,
  type RankedUserRow,
} from './window';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

/** How many people the leaderboard names before the selected person's own rank. */
const TOP_USERS = 5;

export interface OrgUsageReport {
  periodKey: string;
  days: number;
  /** The IANA zone every day in the report is bucketed in. */
  timeZone: string;
  /** The person every figure below is scoped to, or null for the whole org. */
  subject: string | null;
  /** Who that person is — null org-wide, or when nothing at all is known about the subject. */
  person: PersonProfile | null;
  /** Everyone who has signed in, for the picker. */
  people: PersonOption[];
  tokens: OrgTokenTotals;
  activity: OrgActivityTotals;
  series: OrgBucket[];
  /** One square per day (or hour) of the window, for the activity calendar. */
  cells: ActivityCell[];
  byModel: ModelTokenRow[];
  topUsers: RankedUserRow[];
  /** The selected person's own row and rank, when they spent anything in the window. */
  selectedUser: RankedUserRow | null;
  includeAgentsInTopUsers: boolean;
  topAgents: TopAgentRow[];
  efficientAgents: EfficientAgentRow[];
  topTools: OrgToolRow[];
  /** Voice over the window, scoped like the tokens. */
  voice: VoiceTotals;
  /** Who is read to the most (text to speech, by the character), and the selected person's rank. */
  topListeners: RankedVoiceUserRow[];
  selectedListener: RankedVoiceUserRow | null;
  /** Who talks to the chat the most (speech to text, by the second), and the selected person's rank. */
  topSpeakers: RankedVoiceUserRow[];
  selectedSpeaker: RankedVoiceUserRow | null;
  /** Images over the window, scoped like the tokens. */
  image: ImageTotals;
  /** Summaries and picture descriptions the model wrote, and the OCR reads over the window, scoped like the tokens. */
  document: DocumentTotals;
  /** The window's tokens by what they were: platform context, files, messages, thinking and the rest. */
  breakdown: TokenBreakdownTotals;
  /** Who has the most images drawn (by the bytes kept), and the selected person's rank. */
  topImageUsers: RankedImageUserRow[];
  selectedImageUser: RankedImageUserRow | null;
  error?: string;
  signedOut?: boolean;
  forbidden?: boolean;
}

const ZERO_TOKENS: OrgTokenTotals = {
  chat: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  spaces: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  images: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  documents: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  codeSpaces: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  agents: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

const ZERO_ACTIVITY: OrgActivityTotals = {
  runs: 0,
  failures: 0,
  toolCalls: 0,
  toolErrors: 0,
  activeUsers: 0,
  totalUsers: 0,
};

export async function getOrgUsageReport(
  requestedPeriod?: string,
  requestedTimeZone?: string,
  includeAgentsInTopUsers = false,
  requestedSubject: string | null = null
): Promise<OrgUsageReport> {
  const period = resolvePeriod(requestedPeriod);
  const timeZone = safeTimeZone(requestedTimeZone);
  const subject = requestedSubject?.trim() ? requestedSubject.trim() : null;
  const empty: OrgUsageReport = {
    periodKey: period.key,
    days: period.days,
    timeZone,
    subject,
    person: null,
    people: [],
    tokens: ZERO_TOKENS,
    activity: ZERO_ACTIVITY,
    series: [],
    cells: [],
    byModel: [],
    topUsers: [],
    selectedUser: null,
    includeAgentsInTopUsers,
    topAgents: [],
    efficientAgents: [],
    topTools: [],
    voice: ZERO_VOICE_TOTALS,
    topListeners: [],
    selectedListener: null,
    topSpeakers: [],
    selectedSpeaker: null,
    image: ZERO_IMAGE_TOTALS,
    document: ZERO_DOCUMENT_TOTALS,
    breakdown: ZERO_TOKEN_BREAKDOWN,
    topImageUsers: [],
    selectedImageUser: null,
  };

  const session = await getSessionFromCookies();
  if (!session) return { ...empty, error: 'Sign in to see organization usage', signedOut: true };
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    return { ...empty, error: 'Operator access required', forbidden: true };
  }

  // One moment for the whole report: the windows the store reads and the
  // buckets drawn from them agree on what today is.
  const now = new Date();
  const window = { span: period, timeZone, now };
  try {
    const [
      tokens,
      activity,
      daily,
      allUsers,
      topAgents,
      efficientAgents,
      topTools,
      byModel,
      people,
      person,
      voice,
      voiceUsers,
      image,
      imageUsers,
      document,
      breakdown,
    ] = await Promise.all([
      getSurfaceTokenTotals(window, subject),
      getOrgActivityTotals(window, subject),
      getOrgDailySeries(window, subject, seriesGranularity(period.days)),
      // Every spender, ranked: the top few are shown, and the selected
      // person's own rank is read off the same list.
      getTopUsers(window, includeAgentsInTopUsers),
      getTopAgentsByTokens(window, subject),
      getMostEfficientAgents(window, 10, 3, subject),
      getTopToolsOrg(window, subject),
      getTokensByModel(window, subject),
      listPeople(),
      subject === null ? Promise.resolve(null) : getPersonProfile(subject, listAgentsForOwner),
      getVoiceTotals(window, subject),
      getVoiceUsers(window),
      getImageTotals(window, subject),
      getImageUsers(window),
      getDocumentTotals(window, subject),
      getTokenBreakdown(window, subject),
    ]);
    const ranked = rankUsers(allUsers, subject, TOP_USERS);
    const listeners = rankVoiceUsers(voiceUsers, 'speech', subject, TOP_USERS);
    const speakers = rankVoiceUsers(voiceUsers, 'transcription', subject, TOP_USERS);
    const imagers = rankImageUsers(imageUsers, subject, TOP_USERS);
    return {
      periodKey: period.key,
      days: period.days,
      timeZone,
      subject,
      person,
      people,
      tokens,
      activity,
      series: bucketOrgSeries(daily, period, now, timeZone),
      cells: activityCells(daily, period, now, timeZone),
      byModel,
      topUsers: ranked.top,
      selectedUser: ranked.selected,
      includeAgentsInTopUsers,
      topAgents,
      efficientAgents,
      topTools,
      voice,
      topListeners: listeners.top,
      selectedListener: listeners.selected,
      topSpeakers: speakers.top,
      selectedSpeaker: speakers.selected,
      image,
      document,
      breakdown,
      topImageUsers: imagers.top,
      selectedImageUser: imagers.selected,
    };
  } catch (error) {
    logger.error(
      '{actor} opened the organization usage report, but it could not be read; they saw an error: {error}',
      {
        component: 'actions/admin/usage',
        ...who(session),
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return { ...empty, error: error instanceof Error ? error.message : 'Could not read usage' };
  }
}
