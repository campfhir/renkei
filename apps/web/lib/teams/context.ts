/**
 * A team's context as the web app changes it: the team page's Save and the
 * chat's `renkei_set_team_context` both come through `saveTeamContext`.
 * Each change has a shorter version written from it, after the answer has
 * gone back, by the organization's default model under the organization's
 * own wording (Settings' `teamContextPrompt`, else the one here); the
 * members' chats and bots carry that until the context next changes.
 */

import { getOrgSettings } from '@renkei/settings';
import { writeCondensedTeamContext, writeTeamContext } from '@renkei/agents/team-context';
import { CONDENSED_MAX_CHARS, condenseContext } from '@/lib/context/condense';
import { logger } from '@/lib/logger';
import { afterResponse } from '@/lib/context/defer';

/** What the model is told when the organization has not written its own. */
export const DEFAULT_TEAM_CONDENSE_PROMPT =
  'You shorten a team’s context document so an assistant can carry it in every conversation with a member of the ' +
  'team. Keep what changes how the assistant should help them: what the team is for and working toward, how it ' +
  'works, the systems and words it uses, how it wants work written and handed over, and its standing do’s and ' +
  'don’ts. Drop history, pleasantries and anything said twice. Keep the team’s own terms. Write plain short lines ' +
  `or bullets, in the language of the document, under ${CONDENSED_MAX_CHARS} characters. Reply with the shortened ` +
  'document only.';

/** The organization's wording for the shortening, or the built-in one. */
export async function teamCondensePrompt(): Promise<string> {
  const settings = await getOrgSettings();
  return (settings.ok && settings.val.teamContextPrompt) || DEFAULT_TEAM_CONDENSE_PROMPT;
}

/** The shorter version of this version of a team's context, written and kept. Never throws. */
export async function condenseTeamContext(
  team: { id: string; name: string },
  saved: { markdown: string; version: number }
): Promise<void> {
  try {
    const condensed = await condenseContext({
      markdown: saved.markdown,
      ledger: { purpose: 'team_context' },
      prompt: await teamCondensePrompt(),
    });
    if (condensed) await writeCondensedTeamContext(team.id, saved.version, condensed);
  } catch (error) {
    logger.warn(
      'the context of team "{team}" was saved, but a shorter version of it could not be written; its members’ chats read its opening instead: {error}',
      {
        component: 'teams/context',
        team: team.name,
        teamId: team.id,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}

/**
 * Replace a team's context ('' clears it). Null when there is no such team
 * or it could not be sealed; nothing is kept then. Who may is the
 * caller's. `defer` runs the shortening after the response; a test hands
 * in its own.
 */
export async function saveTeamContext(
  team: { id: string; name: string },
  markdown: string,
  by: string,
  defer: (task: () => Promise<void>) => void = afterResponse
): Promise<{ markdown: string; version: number } | null> {
  const saved = await writeTeamContext(team.id, markdown, by);
  if (saved?.markdown) defer(() => condenseTeamContext(team, saved));
  return saved;
}
