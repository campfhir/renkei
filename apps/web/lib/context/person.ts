/**
 * A person's own context document as the web app changes it: the
 * Preferences page's Save (app/api/preferences/context) and the chat's
 * `renkei_set_my_context` both come through `saveMyContext`, so a change
 * the model proposes and the person allows is kept the same way as one
 * they typed. A document long enough to need it then has its shorter
 * version written, after the answer has gone back.
 */

import { getDataStore } from '@renkei/db';
import {
  SURVEY_AT_PROMPTS,
  needsCondensing,
  writeCondensedPersonContext,
  writePersonContext,
} from '@renkei/agents/person-context';
import { logger } from '@/lib/logger';
import { afterResponse } from './defer';
import { whoIs } from '@/lib/log-actor';
import { condenseContext } from './condense';

/** The shorter version of this version of the person's document, written and kept. Never throws. */
export async function condenseMyContext(
  subject: string,
  saved: { markdown: string; version: number }
): Promise<void> {
  try {
    const condensed = await condenseContext({
      markdown: saved.markdown,
      ledger: { purpose: 'user_context', subject },
    });
    if (condensed) await writeCondensedPersonContext(subject, saved.version, condensed);
  } catch (error) {
    logger.warn(
      'what {actor} told Renkei about themselves was saved, but a shorter version of it could not be written; their chats read its opening instead: {error}',
      {
        component: 'context/person',
        ...(await whoIs(subject)),
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}

/**
 * Replace the person's document ('' clears it). Null when it could not be
 * sealed and nothing was kept. `defer` runs the condensing after the
 * response; a test hands in its own.
 */
export async function saveMyContext(
  subject: string,
  markdown: string,
  defer: (task: () => Promise<void>) => void = afterResponse
): Promise<{ markdown: string; version: number } | null> {
  const saved = await writePersonContext(subject, markdown);
  if (saved && needsCondensing(saved.markdown)) defer(() => condenseMyContext(subject, saved));
  return saved;
}

/**
 * Count one prompt of the person's; true while they stand asked to say
 * something about themselves (SURVEY_AT_PROMPTS). Never throws: a count
 * that could not be written asks nobody.
 */
export async function claimAboutSurvey(subject: string): Promise<boolean> {
  try {
    return await getDataStore().personContext.claimSurvey(subject, SURVEY_AT_PROMPTS);
  } catch {
    return false;
  }
}

/** Whether the person has been offered the questions about themselves and has neither answered nor turned them down. */
export async function aboutSurveyOffered(subject: string): Promise<boolean> {
  return (await getDataStore().personContext.get(subject))?.surveyState === 'offered';
}

/** The person said not now: the questions are offered again at the next count in SURVEY_AT_PROMPTS, if one is left. */
export async function dismissAboutSurvey(subject: string): Promise<void> {
  await getDataStore().personContext.dismissSurvey(subject);
}
