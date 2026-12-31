/**
 * A team's context: what a team of people (`teams`, migration 271) says
 * about itself, markdown its leaders write, read into every chat and bot
 * run of its members beside what each has said about themselves
 * (person-context.ts), and never into a temporary chat.
 *
 * It is the organization's to keep, not one person's: sealed under the
 * organization's content key and bound to the team, so one team's context
 * does not open as another's. A shorter version is written from it each
 * time it changes (apps/web/lib/teams/context.ts), once for all the
 * members, and their prompts carry that; until it is written the prompts
 * carry the context's opening.
 */

import { aadFor, contentEncryptionKey, decryptContent, encryptContent } from '@renkei/crypto';
import { getDataStore } from '@renkei/db';
import { CONTEXT_INJECT_MAX_CHARS, cleanContextMarkdown } from './person-context';

/** The longest context a team can keep. */
export const TEAM_CONTEXT_MAX_CHARS = 20_000;
/** The most the prompt carries of all a person's teams together. */
export const TEAMS_INJECT_MAX_CHARS = 8_000;

const purpose = (teamId: string) => aadFor('team-context', teamId);

export interface TeamContext {
  /** The context as written; '' when there is none. */
  markdown: string;
  version: number;
  /** The shorter version, when one stands for this version. */
  condensed: string | null;
  /** It is there but did not open under the organization's key. */
  unavailable: boolean;
}

function seal(teamId: string, text: string): string | null {
  const key = contentEncryptionKey();
  return key.ok ? encryptContent(text, key.val, purpose(teamId)) : null;
}

function open(teamId: string, sealed: string): string | null {
  const key = contentEncryptionKey();
  if (!key.ok) return null;
  const opened = decryptContent(sealed, key.val, purpose(teamId));
  return opened.ok ? opened.val : null;
}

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
      condensed: null,
      unavailable: false,
    };
  }
  const markdown = open(teamId, team.context);
  if (markdown === null) {
    return { markdown: '', version: team.contextVersion, condensed: null, unavailable: true };
  }
  const current = team.condensed !== null && team.condensedVersion === team.contextVersion;
  return {
    markdown,
    version: team.contextVersion,
    condensed: current && team.condensed !== null ? open(teamId, team.condensed) : null,
    unavailable: false,
  };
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

/** Keep the shorter version written from `version`; false when the context has changed since. */
export async function writeCondensedTeamContext(
  teamId: string,
  version: number,
  condensed: string
): Promise<boolean> {
  const sealed = seal(teamId, condensed);
  if (sealed === null) return false;
  return getDataStore().teams.saveCondensed(teamId, version, sealed);
}

/**
 * What a chat or a bot run is told about the teams the person it works for
 * is on: each team's name over its context, shorter version first. Null
 * when no team of theirs has written one. Never throws: a context that
 * will not open is left out, and the turn goes on without it.
 */
export async function teamsForPrompt(subject: string): Promise<string | null> {
  try {
    const rows = await getDataStore().teams.contextsFor(subject);
    const parts: string[] = [];
    for (const row of rows) {
      const current = row.condensed !== null && row.condensedVersion === row.contextVersion;
      const short = current && row.condensed !== null ? open(row.teamId, row.condensed) : null;
      const text = short ?? clip(open(row.teamId, row.context) ?? '', CONTEXT_INJECT_MAX_CHARS);
      if (text.trim()) parts.push(`Team “${row.name}”:\n${text.trim()}`);
    }
    return parts.length > 0 ? clip(parts.join('\n\n'), TEAMS_INJECT_MAX_CHARS) : null;
  } catch {
    return null;
  }
}
