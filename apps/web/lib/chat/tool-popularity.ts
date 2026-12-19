/**
 * The tools the organization's people call, read for tool-offer.ts and
 * written for the chat's own tools.
 *
 * A connector's tool is counted where it runs (lib/mcp-tools/
 * usage-tracking.ts). The chat's own tools run in the turn itself and
 * were counted nowhere, so the ledger could not say which of them anyone
 * uses: `recordBuiltInCall`, which the turn hands to its tool set
 * (start-turn.ts), writes each as a tool call under the connector
 * `renkei`, the person's own, never a bot's. A helper bot's own calls
 * inside a turn are not counted: what it is given is the turn's choice.
 *
 * `currentToolOffer` reads thirty days of people's calls, up to
 * yesterday so the answer changes once a day at most, and keeps it for ten minutes (RENKEI_CONFIG_CACHE_TTL_MS overrides
 * it, as for the other organization-wide reads). RENKEI_TOOL_DEFERRAL=off
 * turns the whole policy off: every built-in tool declared, no connector
 * tool promoted. A read that fails does the same for that turn.
 */

import { randomUUID } from 'node:crypto';
import { configCacheTtlMs, getDataStore } from '@renkei/db';
import type { LocalToolCall } from './local-tools';
import { BUILT_IN_CONNECTOR, NO_OFFER, toolOfferFrom, type ToolOffer } from './tool-offer';

const WINDOW_DAYS = 30;
/** More tools than any organization's people call in a month. */
const ROWS = 500;
const TTL_MS = 10 * 60_000;

let cached: { offer: ToolOffer; at: number } | null = null;

/** For tests: the next read asks the store again. */
export function forgetToolOffer(): void {
  cached = null;
}

export async function currentToolOffer(now: Date = new Date()): Promise<ToolOffer> {
  if (process.env.RENKEI_TOOL_DEFERRAL?.trim().toLowerCase() === 'off') return NO_OFFER;
  if (cached && now.getTime() - cached.at < configCacheTtlMs(TTL_MS)) return cached.offer;
  try {
    const rows = await getDataStore().usage.toolsByCaller(
      // Through yesterday: the answer then holds all day, and a tool list
      // that holds is a prefix the provider keeps cached.
      { span: { days: WINDOW_DAYS, endOffsetDays: 1 }, timeZone: 'UTC', now },
      null,
      ROWS,
      'people'
    );
    cached = { offer: toolOfferFrom(rows), at: now.getTime() };
    return cached.offer;
  } catch {
    // Declaring every tool is what a chat did before there were counts.
    return NO_OFFER;
  }
}

/** One call of a chat's own tool, onto the ledger; never in the turn's way. */
export function recordBuiltInCall(call: LocalToolCall): void {
  try {
    void getDataStore()
      .toolUsage.recordCall({
        id: randomUUID(),
        subject: call.subject,
        agentId: null,
        tool: call.tool,
        connector: BUILT_IN_CONNECTOR,
        status: call.failed ? 'error' : 'ok',
        startedAt: call.startedAt,
        endedAt: call.endedAt,
        durationMs: Math.max(0, call.endedAt.getTime() - call.startedAt.getTime()),
        // What a built-in tool said when it failed can quote the chat; the ledger keeps counts.
        errorSummary: null,
      })
      .catch(() => undefined);
  } catch {
    // A store that cannot take the row costs the count, not the call.
  }
}
