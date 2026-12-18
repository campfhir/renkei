/**
 * Agents in chat, as the thread and the composer see them: what a task
 * handed to an agent looks like while it runs and once it has answered,
 * and the agents a person can ask. Pure and shared with the browser —
 * the server side (reading runs, starting them) is agent-asks.ts.
 *
 * The idea, in the person's words: an agent is a colleague who knows an
 * area. In a chat you message it with a task (@-mention it, or let the
 * chat suggest it), it works in the background with its own tools and
 * guardrails — on its owner's accounts, approvals and all — and its
 * answer comes back into the chat, under the request.
 *
 * A chat has members: the bots that were added to it — by addressing one
 * (`@`), from "Add to this chat", or by the chat itself once the person
 * said yes to its suggestion. A member is who the chat may hand work to
 * without asking again; a bot that is not in the chat is first added,
 * and adding is what the person is asked about.
 */

import { isRecord, isString, recordOrNull } from '@renkei/guards';
import type { PendingAsk } from '@/lib/bots/pending-ask';
import type { ChatBlock } from './views';

export const CHAT_ASK_AGENT_TOOL = 'chat_ask_agent';
/** Lists the bots the person could bring into the chat, and what each does. */
export const CHAT_LIST_BOTS_TOOL = 'chat_list_bots';
/** Adds a bot to the chat and hands it its first task; the person is asked. */
export const CHAT_ADD_BOT_TOOL = 'chat_add_bot';

/** Whether a call's card in the thread is a bot speaking: either tool hands a bot a task. */
export function isBotTaskTool(name: string): boolean {
  return name === CHAT_ASK_AGENT_TOOL || name === CHAT_ADD_BOT_TOOL;
}

/**
 * What the chat page read about its bots as it loaded, so a bot that has
 * answered is drawn with its answer at once: each bot-task call that went
 * through, by its id, with its ask (null when there is none to read), and
 * the names of the bots named by calls still waiting for the person's OK.
 * A call missing from `asks` is one the page did not read; its card asks
 * the server itself.
 */
export interface ChatAsksFromPage {
  asks: Record<string, AgentAskView | null>;
  names: Record<string, string>;
}

export const NO_ASKS_FROM_PAGE: ChatAsksFromPage = { asks: {}, names: {} };

/**
 * The thread's bot-task calls, as the page needs them to read ahead: the
 * ids of those that went through (an answer that is not an error), and
 * the bots named by those with no answer yet, each once.
 */
export function botCallsOf(messages: readonly { blocks: readonly ChatBlock[] }[]): {
  answered: string[];
  unansweredAgentIds: string[];
} {
  const calls = new Map<string, string | null>();
  const results = new Map<string, boolean>();
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool_use' && isBotTaskTool(block.name)) {
        const input = recordOrNull(block.input);
        calls.set(block.id, isString(input?.agent_id) ? input.agent_id.trim() || null : null);
      } else if (block.type === 'tool_result') {
        results.set(block.toolUseId, block.isError === true);
      }
    }
  }
  const answered: string[] = [];
  const unanswered = new Set<string>();
  for (const [id, agentId] of calls) {
    const failed = results.get(id);
    if (failed === false) answered.push(id);
    else if (failed === undefined && agentId) unanswered.add(agentId);
  }
  return { answered, unansweredAgentIds: [...unanswered] };
}

/** An agent the person may ask from a chat. */
export interface AskableAgent {
  id: string;
  name: string;
  description: string | null;
  /** Someone else's agent shared with the person: whose it is, in words. Null for their own. */
  ownerName: string | null;
  /** On the chat's space team (space_agents). */
  onTeam: boolean;
  /** Already in the chat the list was asked for (chat_members). */
  inChat: boolean;
}

/** A bot in a chat, as the chat's header and its "In this chat" list show it. */
export interface ChatMember {
  agentId: string;
  name: string;
  description: string | null;
  /** Whose bot it is, in words: "You", or the owner's name. */
  ownerName: string;
  /** Whether this viewer may ask it (their own, or shared with them, and switched on). */
  canAsk: boolean;
  addedAt: string;
}

/** One agent on a space's team, as its page lists it. */
export interface SpaceTeamMember {
  agentId: string;
  name: string;
  description: string | null;
  /** Whose agent it is, in words. */
  ownerName: string;
  /** Whether this viewer may ask it (their own, or shared with them). */
  canAsk: boolean;
  /** In a code space: it may change files and run commands. It always reads. */
  mayWrite: boolean;
  /** In a code space: it may use git and the repository host's tools. */
  mayUseGit: boolean;
}

/** Where a task handed to an agent stands, as the card says it. */
export type AskPhase =
  | 'queued'
  | 'working'
  /** Parked for a person: an approval, a question, or the owner's sign-in. */
  | 'waiting'
  | 'replied'
  /** The agent found nothing to do, and said why. */
  | 'nothing'
  | 'failed'
  | 'stopped';

export interface AgentAskView {
  runId: string;
  agentId: string;
  agentName: string;
  phase: AskPhase;
  /** One line under the agent's name: what it is doing or why it waits. */
  status: string;
  /** What the agent answered, once it has (markdown). */
  reply: string | null;
  /**
   * What it is waiting on a person for, while it is: the go-ahead or the
   * question, with its card to decide when the decision is the viewer's.
   */
  pending: PendingAsk | null;
  /** The task's page, for a viewer who may open it (its owner and whoever manages the bot); null for anyone else. */
  runPath: string | null;
  askedAt: string;
  finishedAt: string | null;
  /**
   * What this bot handed on to other bots in the chat while it worked,
   * oldest first; drawn under it. A hand-off's own are not followed here.
   */
  handoffs: AgentAskView[];
}

/** Whether the card should keep asking: the run can still move on its own. */
export function askIsLive(phase: AskPhase): boolean {
  return phase === 'queued' || phase === 'working' || phase === 'waiting';
}

/**
 * A run's status and error kind, as the card's phase and its line.
 * `owner` is who a waiting task waits for, as the viewer would say it:
 * "you" for the bot's owner, the owner's name for anyone else. Without
 * it the line says only that a person is needed.
 */
export function askPhaseOf(
  status: string,
  errorKind: string | null,
  agentName: string,
  owner: string | null = null
): { phase: AskPhase; status: string } {
  switch (status) {
    case 'queued':
      return { phase: 'queued', status: `Waiting for ${agentName} to pick this up` };
    case 'running':
      return { phase: 'working', status: `${agentName} is working on it` };
    case 'waiting':
      // Waiting on a teammate it asked is still its own work going on.
      if (errorKind === 'awaiting-teammate') {
        return { phase: 'working', status: `${agentName} is waiting for a teammate’s answer` };
      }
      if (errorKind === 'needs-sign-in') {
        return {
          phase: 'waiting',
          status:
            owner === 'you'
              ? `Paused until you sign in again`
              : `Paused until ${owner ?? `${agentName}’s owner`} signs in again`,
        };
      }
      return {
        phase: 'waiting',
        status: `Waiting for ${owner ?? 'a person'} to approve or answer ${agentName}`,
      };
    case 'succeeded':
      return { phase: 'replied', status: `${agentName} replied` };
    case 'stopped':
      return { phase: 'nothing', status: `${agentName} found nothing to do` };
    case 'canceled':
      return { phase: 'stopped', status: 'Stopped before it finished' };
    case 'failed':
      return { phase: 'failed', status: `${agentName} could not finish this` };
    default:
      return { phase: 'working', status: `${agentName} is working on it` };
  }
}

/**
 * What the agent answered, from its run's turns (oldest first): the
 * finishing turn's `result` — the reply the opening asked it to write —
 * else its finish summary. Null while no turn has finished the run.
 */
export function replyOfAttempts(attempts: readonly { detail?: unknown }[]): string | null {
  for (let index = attempts.length - 1; index >= 0; index -= 1) {
    const detail = attempts[index].detail;
    if (!isRecord(detail) || typeof detail.finish !== 'string') continue;
    const result = typeof detail.result === 'string' ? detail.result.trim() : '';
    if (result) return result;
    const summary = typeof detail.llmSummary === 'string' ? detail.llmSummary.trim() : '';
    return summary || null;
  }
  return null;
}

/**
 * The agents in the order a picker offers them: the chat's own first, then
 * the space's team,
 * in the order they joined it, then the person's own, then those shared
 * with them, each by name. `query` narrows by name or description,
 * ignoring case.
 */
export function orderAskable(agents: readonly AskableAgent[], query = ''): AskableAgent[] {
  const needle = query.trim().toLowerCase();
  const matches = needle
    ? agents.filter(
        (agent) =>
          agent.name.toLowerCase().includes(needle) ||
          (agent.description ?? '').toLowerCase().includes(needle)
      )
    : [...agents];
  const rank = (agent: AskableAgent) =>
    agent.inChat ? 0 : agent.onTeam ? 1 : agent.ownerName === null ? 2 : 3;
  return matches
    .map((agent, index) => ({ agent, index }))
    .sort((a, b) => {
      const byRank = rank(a.agent) - rank(b.agent);
      if (byRank !== 0) return byRank;
      // The team keeps the order it was put together in.
      if (a.agent.onTeam && !a.agent.inChat) return a.index - b.index;
      return a.agent.name.localeCompare(b.agent.name) || a.index - b.index;
    })
    .map(({ agent }) => agent);
}
