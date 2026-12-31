/**
 * What each person's chats carry of their teams, rewritten on the hour
 * (@renkei/agents/team-context). A change to a team only marks its
 * members' summaries as due; this takes the people marked before the
 * current hour began and writes each one summary from all their teams'
 * contexts, by the organization's default model under the organization's
 * own wording (Settings' `teamContextPrompt`). So ten teams edited in an
 * hour cost a person on all of them one rewrite, and a person on one
 * short team none: contexts that fit are carried as they are.
 *
 * The tokens are the organization's, under `team_context`, and count
 * against nobody's limit. One replica at a time (an advisory lock); a
 * person whose rewrite fails stays due and is tried next hour.
 */

import { resolveAgentLlm, type ResolvedLlm } from '@renkei/agent-llm';
import { recordBackgroundCall } from '@renkei/agents/runs';
import { buildTeamSummary, DEFAULT_TEAM_SUMMARY_PROMPT } from '@renkei/agents/team-context';
import { actorAttrs, getDataStore } from '@renkei/db';
import { getOrgSettings } from '@renkei/settings';
import { logger } from './logger';

/** How often it looks; what it takes is only what was due before the hour. */
export const TEAM_SUMMARY_SWEEP_MS = 5 * 60_000;
const HOUR_MS = 60 * 60_000;
/** The most people rewritten in one pass; the rest wait for the next. */
const BATCH = 200;
const COMPONENT = 'worker-agents/team-summary-sweep';

/** One summary from a person's team contexts; null when no model is set up. Throws when the model fails. */
export async function summarizeTeams(
  contexts: string,
  given?: { llm: ResolvedLlm; prompt: string }
): Promise<string | null> {
  let llm = given?.llm;
  if (!llm) {
    const resolved = await resolveAgentLlm(null);
    if (!resolved.ok) return null;
    llm = resolved.val;
  }
  const settings = given ? null : await getOrgSettings();
  const prompt =
    given?.prompt ??
    ((settings?.ok && settings.val.teamContextPrompt) || DEFAULT_TEAM_SUMMARY_PROMPT);
  const startedAt = Date.now();
  const completion = await llm.provider.complete({
    system: prompt,
    messages: [{ role: 'user', content: [{ type: 'text', text: contexts }] }],
    tools: [],
    maxTokens: llm.maxOutputTokens,
    ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
  });
  if (!completion.ok) throw new Error(completion.err.message ?? 'the model failed');
  const usage = completion.val.usage;
  await recordBackgroundCall({
    purpose: 'team_context',
    usage: {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      ...(usage.cacheReadInputTokens !== undefined
        ? { cacheReadInputTokens: usage.cacheReadInputTokens }
        : {}),
      ...(usage.cacheWriteInputTokens !== undefined
        ? { cacheWriteInputTokens: usage.cacheWriteInputTokens }
        : {}),
    },
    model: { provider: llm.providerName, model: llm.model, llmModelId: llm.modelConfigId },
    durationMs: Date.now() - startedAt,
  });
  const text = completion.val.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim();
  if (!text) throw new Error('the model returned nothing');
  return text;
}

export function createTeamSummarySweep(
  clock: () => number = Date.now,
  summarize: (contexts: string) => Promise<string | null> = summarizeTeams
) {
  return async function sweepTeamSummaries(): Promise<void> {
    const store = getDataStore();
    await store.advisoryLocks.withTryLock('sweep', 'team-summaries', async () => {
      const now = clock();
      const hour = new Date(now - (now % HOUR_MS));
      const due = await store.teams.staleSummaries(hour, BATCH);
      let written = 0;
      for (const person of due) {
        try {
          const outcome = await buildTeamSummary(
            person.subject,
            person.staleSince,
            new Date(clock()),
            summarize
          );
          // No model to ask: nobody's can be written this hour.
          if (outcome === 'deferred') break;
          if (outcome === 'written') written += 1;
        } catch (error) {
          logger.warn(
            'the summary of the teams of {actor} could not be rewritten; their chats carry the one they had, and it is tried again next hour: {error}',
            {
              component: COMPONENT,
              ...(await actorAttrs(person.subject)),
              error: error instanceof Error ? error.message : String(error),
            }
          );
        }
      }
      if (due.length > 0) {
        logger.info(
          'the hourly team summaries looked at {people} people whose teams changed and had the model rewrite {written}',
          { component: COMPONENT, people: due.length, written }
        );
      }
    });
  };
}
