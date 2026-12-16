/**
 * why: the `code_language_gaps` table (migration 123) counts every file the
 * code pane opens without a language server behind it, one row per (tenant,
 * extension, language, reason), so which language to add a server for next is
 * a query away. Nothing reads it in the app; it is for the operator's SQL.
 *
 * invariant: two reasons. `no_server`: the registry
 * (packages/connector-sandbox/src/lsp.ts) names no server for the file's
 * language, and the pane will never have one until the registry grows.
 * `not_installed`: the registry names one, but this deployment's worker does
 * not have it on its PATH, so the image, or a trimmed one, is what to look
 * at. A file whose server is there and running is not a gap and leaves no
 * row.
 *
 * why: the write is fire-and-forget, after the file has been answered, so a
 * slow or failed insert never costs the person their file. Which servers the
 * worker has is asked of it once a minute per process rather than on every
 * open.
 */

import { getDataStore } from '@renkei/db';
import { languageServerFor } from '@renkei/connector-sandbox';
import {
  sandboxWorkspacesEnabled,
  sbLspLanguages,
  type SandboxTarget,
} from '@renkei/sandbox-client';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export type LanguageGapReason = 'no_server' | 'not_installed';

const AVAILABILITY_TTL_MS = 60_000;

/**
 * invariant: the key an operator groups by. It is the whole name when the
 * file has no extension (`Makefile`, `Dockerfile`) or is all extension
 * (`.bashrc`).
 */
export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot + 1) : name;
  return extension.slice(0, 64);
}

/** invariant: null when the language has a server the worker can start. */
export function gapReason(
  language: string,
  available: readonly string[]
): LanguageGapReason | null {
  const spec = languageServerFor(language);
  if (!spec) return 'no_server';
  return available.includes(spec.id) ? null : 'not_installed';
}

let availability: { at: number; languages: string[] } | null = null;

/** invariant: none when workspaces are off. */
async function availableServers(target: SandboxTarget): Promise<string[]> {
  if (!(await sandboxWorkspacesEnabled())) return [];
  const now = Date.now();
  if (availability && now - availability.at < AVAILABILITY_TTL_MS) return availability.languages;
  const listed = await sbLspLanguages(target);
  const languages = listed.ok ? listed.val : [];
  // why: a worker that could not be asked is not remembered as having
  // nothing.
  if (listed.ok) availability = { at: now, languages };
  return languages;
}

export function resetLanguageAvailabilityForTests(): void {
  availability = null;
}

export function noteLanguageGap(input: {
  target: SandboxTarget;
  path: string;
  language: string;
}): void {
  void (async () => {
    const available = await availableServers(input.target);
    const reason = gapReason(input.language, available);
    if (!reason) return;
    await getDataStore().codeSpaces.noteLanguageGap({
      extension: extensionOf(input.path),
      language: input.language.slice(0, 64),
      reason,
      samplePath: input.path.slice(0, 1_000),
    });
  })().catch(async (error: unknown) => {
    logger.warn(
      "the {language} gap {actor}'s sandbox hit on {path} was not recorded; the gaps report is missing it: {error}",
      {
        component: 'code/language-gaps',
        ...(await whoIs(input.target.subject)),
        language: input.language,
        path: input.path,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  });
}
