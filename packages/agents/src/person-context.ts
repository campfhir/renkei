/**
 * What a person has told Renkei about themselves: one markdown document
 * each (`person_contexts`), read into every chat and bot run of theirs and
 * into nothing else of anyone's. It is not memory: memory is notes the
 * model keeps as it goes; this is the person's own account of who they are
 * and how they work, which they read and edit as written.
 *
 * Sealed under the person's automation key, so their bots read it while
 * they are away, as they read the bot's own memory. A longer document has
 * a shorter version written from it (apps/web/lib/context/condense.ts) and
 * the prompt carries that one; until it is written, or when it could not
 * be, the prompt carries the document's opening.
 */

import { getDataStore, type PersonContextRecord } from '@renkei/db';
import { delegateClient } from '@renkei/delegate-client';

/** The longest document a person can keep. */
export const PERSON_CONTEXT_MAX_CHARS = 20_000;
/** A document up to this long goes into the prompt as written; a longer one is condensed. */
export const CONTEXT_CONDENSE_OVER_CHARS = 1_500;
/** The most of a document the prompt carries when no shorter version stands for it. */
export const CONTEXT_INJECT_MAX_CHARS = 4_000;
/**
 * The counts of prompts at which a person is asked to say something about
 * themselves: first on their third, then again, if they said not now, on
 * each later one. After the last they are not asked again.
 */
export const SURVEY_AT_PROMPTS = [3, 30, 90, 240] as const;

export interface PersonContext {
  /** The document as the person wrote it; '' when there is none. */
  markdown: string;
  version: number;
  /** The shorter version, when one stands for this version of the document. */
  condensed: string | null;
  /** The document is there but did not open under the person's key. */
  unavailable: boolean;
}

const NONE: PersonContext = { markdown: '', version: 0, condensed: null, unavailable: false };

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A document as it is kept: trimmed, its line ends plain, no longer than the cap. */
export function cleanContextMarkdown(raw: string, max: number = PERSON_CONTEXT_MAX_CHARS): string {
  return raw.replace(/\r\n?/g, '\n').trim().slice(0, max);
}

/** Whether a document is long enough to have a shorter version written from it. */
export function needsCondensing(markdown: string): boolean {
  return markdown.length > CONTEXT_CONDENSE_OVER_CHARS;
}

/** What the prompt carries of a document: its shorter version, else as written, else its opening. */
export function contextForPrompt(context: Pick<PersonContext, 'markdown' | 'condensed'>): string {
  if (context.condensed) return context.condensed;
  return clip(context.markdown, CONTEXT_INJECT_MAX_CHARS);
}

async function opened(subject: string, row: PersonContextRecord | null): Promise<PersonContext> {
  if (!row?.content) return NONE;
  const current = row.condensed !== null && row.condensedVersion === row.version;
  const result = await delegateClient().openForSubject(
    subject,
    current && row.condensed !== null ? [row.content, row.condensed] : [row.content]
  );
  if (!result.ok || typeof result.val[0] !== 'string') {
    return { ...NONE, version: row.version, unavailable: true };
  }
  return {
    markdown: result.val[0],
    version: row.version,
    condensed: result.val[1] ?? null,
    unavailable: false,
  };
}

/** The person's document, opened. */
export async function readPersonContext(subject: string): Promise<PersonContext> {
  return opened(subject, await getDataStore().personContext.get(subject));
}

/**
 * Replace the person's document; '' clears it. The version it now has, or
 * null when it could not be sealed and nothing was kept.
 */
export async function writePersonContext(
  subject: string,
  markdown: string
): Promise<{ markdown: string; version: number } | null> {
  const clean = cleanContextMarkdown(markdown);
  if (!clean) {
    return { markdown: '', version: await getDataStore().personContext.saveContent(subject, null) };
  }
  const sealed = await delegateClient().sealForSubject(subject, [clean], 'automation');
  if (!sealed.ok) return null;
  const version = await getDataStore().personContext.saveContent(subject, sealed.val[0]);
  return { markdown: clean, version };
}

/** Keep the shorter version written from `version`; false when the document has moved on or it could not be sealed. */
export async function writeCondensedPersonContext(
  subject: string,
  version: number,
  condensed: string
): Promise<boolean> {
  const sealed = await delegateClient().sealForSubject(subject, [condensed], 'automation');
  if (!sealed.ok) return false;
  return getDataStore().personContext.saveCondensed(subject, version, sealed.val[0]);
}

/**
 * What a chat or a bot run is told about the person it works for, or null
 * when they have said nothing. Never throws: a document that will not open
 * is left out, and the turn goes on without it.
 */
export async function aboutPersonForPrompt(subject: string): Promise<string | null> {
  try {
    const context = await readPersonContext(subject);
    const text = contextForPrompt(context).trim();
    return text || null;
  } catch {
    return null;
  }
}
