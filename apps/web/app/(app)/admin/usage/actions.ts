'use server';

/**
 * security: every call checks ROLE_OPERATOR itself. A page-level check is
 * not enough on its own, because a server action is reachable on its own.
 */

import { getSessionFromCookies } from '@/lib/session';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { safeTimeZone } from '../../usage/window';
import {
  getMostEfficientAgents,
  getOrgActivityTotals,
  getOrgDailySeries,
  getSurfaceTokenTotals,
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

const TOP_USERS = 5;

export interface OrgUsageReport {
  periodKey: string;
  days: number;
  /** invariant: an IANA zone; every day in the report is bucketed in it. */
  timeZone: string;
  /** invariant: null is the whole org. */
  subject: string | null;
  /** invariant: null org-wide, or when nothing at all is known about the subject. */
  person: PersonProfile | null;
  /** invariant: only people who have signed in. */
  people: PersonOption[];
  tokens: OrgTokenTotals;
  activity: OrgActivityTotals;
  series: OrgBucket[];

  cells: ActivityCell[];
  byModel: ModelTokenRow[];
  topUsers: RankedUserRow[];
  /** invariant: null when they spent nothing in the window. */
  selectedUser: RankedUserRow | null;
  includeAgentsInTopUsers: boolean;
  topAgents: TopAgentRow[];
  efficientAgents: EfficientAgentRow[];
  topTools: OrgToolRow[];

  voice: VoiceTotals;
  /** invariant: text to speech, ranked by the character. */
  topListeners: RankedVoiceUserRow[];
  selectedListener: RankedVoiceUserRow | null;
  /** invariant: speech to text, ranked by the second. */
  topSpeakers: RankedVoiceUserRow[];
  selectedSpeaker: RankedVoiceUserRow | null;

  image: ImageTotals;

  document: DocumentTotals;
  /** invariant: ranked by the bytes kept. */
  topImageUsers: RankedImageUserRow[];
  selectedImageUser: RankedImageUserRow | null;
  error?: string;
  signedOut?: boolean;
  forbidden?: boolean;
}

const ZERO_TOKENS: OrgTokenTotals = {
  chat: { input: 0, output: 0 },
  spaces: { input: 0, output: 0 },
  images: { input: 0, output: 0 },
  documents: { input: 0, output: 0 },
  codeSpaces: { input: 0, output: 0 },
  agents: { input: 0, output: 0 },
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
    topImageUsers: [],
    selectedImageUser: null,
  };

  const session = await getSessionFromCookies();
  if (!session) return { ...empty, error: 'Sign in to see organization usage', signedOut: true };
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    return { ...empty, error: 'Operator access required', forbidden: true };
  }

  // why: one moment for the whole report, so the windows the store reads and
  // the buckets drawn from them agree on what today is.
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
    ] = await Promise.all([
      getSurfaceTokenTotals(window, subject),
      getOrgActivityTotals(window, subject),
      getOrgDailySeries(window, subject, seriesGranularity(period.days)),
      // why: every spender is ranked, not only the top few shown, because the
      // selected person's own rank is read off the same list.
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
