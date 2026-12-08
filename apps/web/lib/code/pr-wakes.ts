/**
 * Waking a chat for what arrived on a pull request it subscribed to
 * (code_pr_subscribe, pr-tools.ts). The worker that matches a webhook
 * delivery records the event with wake_state 'pending'
 * (apps/worker/src/handlers/pr-pipeline-events.ts) — it cannot open a
 * turn, which runs here — and this pass, on the turn-recovery sweep of
 * every web process (turn-recovery.ts), opens it: one note turn per chat
 * however many of its events are waiting, the way a task wait fires
 * (lib/chat/tasks/wake.ts), as the chat's owner with their latest
 * session's roles.
 *
 * Each event is claimed (pending → woken) before the turn is opened, so
 * two processes sweeping at once wake a chat once. A chat whose turn is
 * still running gets its events back as pending, for the next pass after
 * that turn ends. A chat that is gone, or a subscription with no chat,
 * marks its events skipped.
 */

import { PR_MAX_FAILURE_WAKES, getDataStore, type PendingPrWakeRecord } from '@renkei/db';
import { getCodeWatchPrefs } from '@renkei/user-prefs';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { chatCipherById } from '@/lib/chat/chat-keys';
import { openNoteTurn, type OpenWakeTurn } from '@/lib/chat/tasks/wake';
import { stoppedNoteText, wakeNoteText } from './pr-wake-note';

const COMPONENT = 'code/pr-wakes';
/** The most events read in one pass; the rest wait for the next. */
const PASS_LIMIT = 100;

function groupByChat(pending: PendingPrWakeRecord[]): {
  chats: Map<string, PendingPrWakeRecord[]>;
  orphans: PendingPrWakeRecord[];
} {
  const chats = new Map<string, PendingPrWakeRecord[]>();
  const orphans: PendingPrWakeRecord[] = [];
  for (const wake of pending) {
    if (!wake.chatId) {
      orphans.push(wake);
      continue;
    }
    chats.set(wake.chatId, [...(chats.get(wake.chatId) ?? []), wake]);
  }
  return { chats, orphans };
}

async function skipAll(wakes: PendingPrWakeRecord[]): Promise<void> {
  for (const wake of wakes)
    await getDataStore().codeProjects.movePrWake(wake.id, 'pending', 'skipped');
}

/** Claim what no other process has; the claimed ones, oldest first. */
async function claim(wakes: PendingPrWakeRecord[]): Promise<PendingPrWakeRecord[]> {
  const claimed: PendingPrWakeRecord[] = [];
  for (const wake of wakes) {
    if (await getDataStore().codeProjects.movePrWake(wake.id, 'pending', 'woken')) {
      claimed.push(wake);
    }
  }
  return claimed;
}

/** The note for one chat's claimed events, one pull request after another. */
async function noteFor(chatId: string, wakes: PendingPrWakeRecord[]): Promise<string> {
  const cipher = await chatCipherById(chatId);
  const bySubscription = new Map<string, PendingPrWakeRecord[]>();
  for (const wake of wakes) {
    bySubscription.set(wake.subscriptionId, [
      ...(bySubscription.get(wake.subscriptionId) ?? []),
      wake,
    ]);
  }
  const notes: string[] = [];
  for (const [subscriptionId, events] of bySubscription) {
    const first = events[0]!;
    const arrived = events.filter((event) => event.kind !== 'stopped');
    const instruction = first.instructionSealed ? cipher.open(first.instructionSealed) : null;
    if (arrived.length > 0) {
      notes.push(
        wakeNoteText({
          repoFullName: first.repoFullName,
          prNumber: first.prNumber,
          events: arrived,
          instruction: instruction && !cipher.unavailable ? instruction : null,
          failureWakes: await getDataStore().codeProjects.countPrWakes(
            subscriptionId,
            'pipeline',
            'failure'
          ),
          maxFailureWakes: PR_MAX_FAILURE_WAKES,
          // Read now, not when the chat subscribed: the setting applies to
          // the watches already running.
          mayFix: (await getCodeWatchPrefs(first.subscriberSubject, { fresh: true })).fixFailures,
        })
      );
    }
    // The person stopped the watch themselves: said last, after whatever
    // had arrived and was still waiting.
    if (arrived.length < events.length) notes.push(stoppedNoteText(first));
  }
  return notes.join('\n\n---\n\n');
}

async function wakeChat(
  chatId: string,
  wakes: PendingPrWakeRecord[],
  open: OpenWakeTurn
): Promise<boolean> {
  const chat = await getDataStore().chats.get(chatId);
  if (!chat) {
    await skipAll(wakes);
    return false;
  }
  const claimed = await claim(wakes);
  if (claimed.length === 0) return false;
  const about = {
    component: COMPONENT,
    ...(await whoIs(chat.ownerSubject)),
    chatId,
    pr: claimed[0]!.prNumber,
    repo: claimed[0]!.repoFullName,
  };
  try {
    const roles = (await getDataStore().sessions.latestRolesOf(chat.ownerSubject)) ?? [];
    const opened = await open({
      session: { subject: chat.ownerSubject, roles },
      chatId,
      text: await noteFor(chatId, claimed),
    });
    if (opened.ok) {
      logger.info(
        "pull request #{pr} on {repo} woke {actor}'s chat with what arrived on it",
        about
      );
      return true;
    }
    // Still answering something else, or refused: back to pending, for a
    // later pass (a running turn ends; a refusal is retried and logged).
    for (const wake of claimed) {
      await getDataStore().codeProjects.movePrWake(wake.id, 'woken', 'pending');
    }
    if (!opened.running) {
      logger.warn(
        "pull request #{pr} on {repo} could not wake {actor}'s chat; the update waits for the next pass",
        about
      );
    }
    return false;
  } catch (error) {
    for (const wake of claimed) {
      await getDataStore().codeProjects.movePrWake(wake.id, 'woken', 'pending');
    }
    logger.warn(
      "pull request #{pr} on {repo} could not wake {actor}'s chat; the update waits for the next pass: {error}",
      { ...about, error: error instanceof Error ? error.message : String(error) }
    );
    return false;
  }
}

/** One pass over the waiting events; how many chats were woken. */
export async function firePendingPrWakes(open: OpenWakeTurn = openNoteTurn): Promise<number> {
  const pending = await getDataStore().codeProjects.listPendingPrWakes(PASS_LIMIT);
  if (pending.length === 0) return 0;
  const { chats, orphans } = groupByChat(pending);
  await skipAll(orphans);
  let woken = 0;
  for (const [chatId, wakes] of chats) {
    if (await wakeChat(chatId, wakes, open)) woken += 1;
  }
  return woken;
}
