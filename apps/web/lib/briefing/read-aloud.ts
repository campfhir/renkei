/**
 * The person's briefing, to be heard: a greeting for the moment they press
 * play, then the script written with the briefing.
 *
 * The greeting is one short call to the organization's briefing model with
 * the briefing to go by. Somebody is waiting to hear it, so it gets a few
 * seconds and then a plain one is said instead: a slow model never keeps
 * the briefing from being read. Its spend is the briefing's: on the
 * ledger, and not against the person's limits.
 */

import { resolveAgentLlm } from '@renkei/agent-llm';
import { recordLlmCall } from '@renkei/agents/runs';
import {
  briefingAsText,
  greetingSystemPrompt,
  parseGreeting,
  plainGreeting,
  type BriefingDocument,
} from '@renkei/briefing';
import { getOrgSettings } from '@renkei/settings';
import { getIdentityDisplay } from '@/lib/identity';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { readBriefing } from './read';

const GREETING_TIMEOUT_MS = 5_000;
/** Room for a model that thinks before two sentences. */
const GREETING_MAX_TOKENS = 1_000;

export interface SpokenBriefing {
  greeting: string;
  script: string;
}

/** Their first name, or null when all that is known is an address or an id. */
function firstNameOf(name: string | null): string | null {
  const first = name?.trim().split(/\s+/)[0] ?? '';
  return first && !/[@|:]/.test(first) ? first : null;
}

async function writeGreeting(
  subject: string,
  document: BriefingDocument,
  frame: Parameters<typeof greetingSystemPrompt>[0]
): Promise<string | null> {
  const settings = await getOrgSettings();
  const llm = await resolveAgentLlm((settings.ok && settings.val.briefingModelId) || null);
  if (!llm.ok) return null;
  const startedAt = Date.now();
  const completion = await llm.val.provider.complete({
    system: greetingSystemPrompt(frame),
    messages: [{ role: 'user', content: [{ type: 'text', text: briefingAsText(document) }] }],
    tools: [],
    maxTokens: Math.min(GREETING_MAX_TOKENS, llm.val.maxOutputTokens),
    timeoutMs: GREETING_TIMEOUT_MS,
    ...(llm.val.temperature !== undefined ? { temperature: llm.val.temperature } : {}),
  });
  if (!completion.ok) {
    logger.info(
      '{actor} had their briefing read aloud; the model wrote no greeting ({kind}), so a plain one was said',
      { component: 'briefing/read-aloud', ...(await whoIs(subject)), kind: completion.err.type }
    );
    return null;
  }
  const { usage, content } = completion.val;
  await recordLlmCall({
    subject,
    agentId: null,
    purpose: 'briefing',
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    durationMs: Date.now() - startedAt,
    ...(usage.cacheReadInputTokens !== undefined
      ? { cacheReadInputTokens: usage.cacheReadInputTokens }
      : {}),
    ...(usage.cacheWriteInputTokens !== undefined
      ? { cacheWriteInputTokens: usage.cacheWriteInputTokens }
      : {}),
    model: {
      provider: llm.val.providerName,
      model: llm.val.model,
      llmModelId: llm.val.modelConfigId,
    },
  });
  return parseGreeting(
    content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(' ')
  );
}

/** What to read to the person now; null when their briefing has no script that is up to date. */
export async function spokenBriefing(
  subject: string,
  now: Date = new Date()
): Promise<SpokenBriefing | null> {
  const view = await readBriefing(subject, now);
  const script = view.document?.spoken;
  if (view.readAloud !== 'ready' || !view.document || !script) return null;
  const firstName = firstNameOf((await getIdentityDisplay(subject))?.displayName ?? null);
  // Good morning where they are, whatever zone their briefing is kept in.
  const timeZone = view.seenTimeZone ?? view.timeZone ?? 'UTC';
  const greeting = await writeGreeting(subject, view.document, {
    firstName,
    now: now.toISOString(),
    timeZone,
    writtenAt: view.generatedAt ?? now.toISOString(),
  });
  return { greeting: greeting ?? plainGreeting(firstName, now, timeZone), script };
}
