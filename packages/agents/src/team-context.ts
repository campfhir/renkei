/**
 * A team's context: what a team of people (`teams`, migration 271) says
 * about itself, markdown its leaders write, read into every chat and bot
 * run of its members beside what each has said about themselves
 * (person-context.ts), and never into a temporary chat.
 *
 * It is the organization's to keep, not one person's: sealed under the
 * organization's content key and bound to the team, so one team's context
 * does not open as another's.
 *
 * What a member's prompts carry is not the contexts themselves but one
 * summary of all their teams together (`person_team_summaries`, migration
 * 273), so someone on a dozen teams carries one short text and not a
 * dozen. A change to a team only marks its members' summaries as due
 * (`teamChanged`, `teamsChangedFor`); the bot worker rewrites the ones
 * marked before each hour (apps/worker-agents/src/team-summary-sweep.ts,
 * `buildTeamSummary`), so several changes in an hour cost each person one
 * rewrite. Until then a person carries the summary they had; with none
 * yet, or after leaving a team, the opening of their teams' contexts.
 */

import { aadFor, contentEncryptionKey, decryptContent, encryptContent } from '@renkei/crypto';
import { getDataStore } from '@renkei/db';
import { CONTEXT_INJECT_MAX_CHARS, cleanContextMarkdown } from './person-context';

/** The longest context a team can keep. */
export const TEAM_CONTEXT_MAX_CHARS = 20_000;
/** The longest a person's own notes on their teams may be. */
export const TEAM_NOTES_MAX_CHARS = 2_000;
/** The longest a person's summary of all their teams may be. */
export const TEAM_SUMMARY_MAX_CHARS = 1_500;

/** What the model is told when the organization has not written its own. */
export const DEFAULT_TEAM_SUMMARY_PROMPT =
  'You are given the teams one person is on, each under its name: its members (the person is marked “you”) and ' +
  'the team’s context document. Write one ' +
  'summary an assistant can carry in every conversation with that person. Keep what changes how the assistant ' +
  'should help them: what each team is for and working toward, how it works, the systems and words it uses, how ' +
  'it wants work written and handed over, and its standing do’s and don’ts. Say which team a point is about ' +
  'where it matters, and say once what several teams share. Name who the person works with: each colleague once, ' +
  'with the teams they share, even when they are on several of them, and who leads each team; leave the person ' +
  'out of their own list. The person’s own notes may follow the teams: where they correct or add to what a ' +
  'team says, write the summary their way; do not repeat the notes themselves, the assistant is given them as ' +
  'written. Drop history, pleasantries and anything said twice. ' +
  'Keep the teams’ own terms. Write plain short lines or bullets, in the language of the documents, under ' +
  `${TEAM_SUMMARY_MAX_CHARS} characters. Reply with the summary only.`;

const purpose = (teamId: string) => aadFor('team-context', teamId);
const summaryPurpose = (subject: string) => aadFor('team-summary', subject);
const notesPurpose = (subject: string) => aadFor('team-notes', subject);

export interface TeamContext {
  /** The context as written; '' when there is none. */
  markdown: string;
  version: number;
  /** It is there but did not open under the organization's key. */
  unavailable: boolean;
}

function sealAs(aad: string, text: string): string | null {
  const key = contentEncryptionKey();
  return key.ok ? encryptContent(text, key.val, aad) : null;
}

function openAs(aad: string, sealed: string): string | null {
  const key = contentEncryptionKey();
  if (!key.ok) return null;
  const opened = decryptContent(sealed, key.val, aad);
  return opened.ok ? opened.val : null;
}

const seal = (teamId: string, text: string) => sealAs(purpose(teamId), text);
const open = (teamId: string, sealed: string) => openAs(purpose(teamId), sealed);

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A team's context as its leaders read and edit it. */
export async function readTeamContext(teamId: string): Promise<TeamContext> {
  const team = await getDataStore().teams.get(teamId);
  if (!team?.context) {
    return {
      markdown: '',
      version: team?.contextVersion ?? 0,
      unavailable: false,
    };
  }
  const markdown = open(teamId, team.context);
  if (markdown === null) {
    return { markdown: '', version: team.contextVersion, unavailable: true };
  }
  return { markdown, version: team.contextVersion, unavailable: false };
}

/**
 * Replace a team's context ('' clears it). Null when there is no such
 * team or it could not be sealed; nothing is kept then.
 */
export async function writeTeamContext(
  teamId: string,
  raw: string,
  by: string
): Promise<{ markdown: string; version: number } | null> {
  const markdown = cleanContextMarkdown(raw, TEAM_CONTEXT_MAX_CHARS);
  const sealed = markdown ? seal(teamId, markdown) : null;
  if (markdown && sealed === null) return null;
  const version = await getDataStore().teams.saveContext(teamId, sealed, by);
  return version === null ? null : { markdown, version };
}

/** A team changed (its context, its name): its members' summaries are due. Never throws. */
export async function teamChanged(teamId: string, going = false): Promise<void> {
  await getDataStore()
    .teams.summariesStaleForTeam(teamId, new Date(), going)
    .catch(() => 0);
}

/**
 * A person's teams changed: their summary is due. On leaving one, what
 * they carried goes at once (`left`), since it may speak of that team.
 * Never throws.
 */
export async function teamsChangedFor(subject: string, left = false): Promise<void> {
  await getDataStore()
    .teams.summaryStaleFor(subject, new Date(), left)
    .catch(() => undefined);
}

/**
 * The teams a person is on, each under its name: who is in it (the person
 * marked as "you") and what it says of itself. '' when they are on none.
 */
async function contextsOf(subject: string): Promise<string> {
  const parts: string[] = [];
  for (const row of await getDataStore().teams.contextsFor(subject)) {
    const members = row.members
      .map((member) => {
        const notes = [
          ...(member.subject === subject ? ['you'] : []),
          ...(member.role === 'leader' ? ['leader'] : []),
        ];
        return notes.length > 0 ? `${member.name} (${notes.join(', ')})` : member.name;
      })
      .join(', ');
    const text = row.context ? (open(row.teamId, row.context) ?? '').trim() : '';
    parts.push([`Team “${row.name}”:`, `Members: ${members}`, ...(text ? [text] : [])].join('\n'));
  }
  return parts.join('\n\n');
}

/**
 * Write a person's summary from their teams as they stand: nothing when no
 * team of theirs says anything, the contexts themselves when together they
 * are short enough, else what `summarize` makes of them. `deferred` when
 * there is no model to ask or it could not be sealed: the summary stays
 * due. Throws what `summarize` throws.
 */
export async function buildTeamSummary(
  subject: string,
  staleSince: Date,
  now: Date,
  summarize: (contexts: string) => Promise<string | null>
): Promise<'written' | 'copied' | 'empty' | 'deferred'> {
  const store = getDataStore().teams;
  const contexts = await contextsOf(subject);
  if (!contexts) {
    await store.saveSummary(subject, null, staleSince, now);
    return 'empty';
  }
  const short = contexts.length <= TEAM_SUMMARY_MAX_CHARS;
  const notes = short ? '' : openNotes(subject, (await store.summaryOf(subject))?.notes ?? null);
  const summary = short
    ? contexts
    : await summarize(notes ? `${contexts}\n\nThe person’s own notes:\n${notes}` : contexts);
  if (!summary) return 'deferred';
  const sealed = sealAs(summaryPurpose(subject), clip(summary, TEAM_SUMMARY_MAX_CHARS));
  if (sealed === null) return 'deferred';
  await store.saveSummary(subject, sealed, staleSince, now);
  return short ? 'copied' : 'written';
}

function openNotes(subject: string, sealed: string | null): string {
  return sealed ? (openAs(notesPurpose(subject), sealed) ?? '').trim() : '';
}

export interface TeamsCarried {
  /** What their prompts carry of their teams: the summary, or before one is written the teams' own words. */
  summary: string | null;
  /** Their own notes on it; '' when they have none. */
  notes: string;
}

/** What a person's prompts carry of their teams, and their own notes on it, apart. */
export async function teamsCarried(subject: string): Promise<TeamsCarried> {
  const row = await getDataStore().teams.summaryOf(subject);
  const notes = openNotes(subject, row?.notes ?? null);
  if (row?.summary) {
    const summary = openAs(summaryPurpose(subject), row.summary);
    if (summary?.trim()) return { summary: summary.trim(), notes };
  }
  // Written, current, and empty: their teams say nothing.
  if (row?.builtAt && !row.staleSince) return { summary: null, notes };
  const contexts = await contextsOf(subject);
  return { summary: contexts ? clip(contexts, CONTEXT_INJECT_MAX_CHARS) : null, notes };
}

/**
 * Replace a person's notes on their teams ('' clears them); their summary
 * is then due a rewrite. Null when they could not be sealed; nothing is
 * kept then.
 */
export async function writeTeamNotes(subject: string, raw: string): Promise<string | null> {
  const notes = cleanContextMarkdown(raw, TEAM_NOTES_MAX_CHARS);
  const sealed = notes ? sealAs(notesPurpose(subject), notes) : null;
  if (notes && sealed === null) return null;
  await getDataStore().teams.saveSummaryNotes(subject, sealed, new Date());
  return notes;
}

/**
 * What a chat or a bot run is told about the teams the person it works for
 * is on: their summary (before one is written, the opening of their teams'
 * contexts), then their own notes on it as they wrote them. Null when
 * there is neither. Never throws: what will not open is left out, and the
 * turn goes on without it.
 */
export async function teamsForPrompt(subject: string): Promise<string | null> {
  try {
    const { summary, notes } = await teamsCarried(subject);
    const parts = [
      ...(summary ? [summary] : []),
      ...(notes ? [`Their own notes on their teams, in their words:\n${notes}`] : []),
    ];
    return parts.length > 0 ? parts.join('\n\n') : null;
  } catch {
    return null;
  }
}
