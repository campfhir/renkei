/**
 * invariant: pure and shared with the browser. The server side (reading
 * runs, starting them) is agent-asks.ts.
 *
 * invariant: a chat's members are the bots that were added to it: by
 * addressing one (`@`), from "Add to this chat", or by the chat itself once
 * the person said yes to its suggestion. A member is who the chat may hand
 * work to without asking again; a bot that is not in the chat is first
 * added, and adding is what the person is asked about.
 */

import { isRecord } from '@renkei/guards';
import type { PendingAsk } from '@/lib/bots/pending-ask';

export const CHAT_ASK_AGENT_TOOL = 'chat_ask_agent';

export const CHAT_LIST_BOTS_TOOL = 'chat_list_bots';

export const CHAT_ADD_BOT_TOOL = 'chat_add_bot';

/** why: either tool hands a bot a task, so either call's card in the thread is a bot speaking. */
export function isBotTaskTool(name: string): boolean {
  return name === CHAT_ASK_AGENT_TOOL || name === CHAT_ADD_BOT_TOOL;
}

export interface AskableAgent {
  id: string;
  name: string;
  description: string | null;
  /** invariant: null for the person's own; for one shared with them, whose it is, in words. */
  ownerName: string | null;
  /** invariant: on the team of the chat's space (space_agents). */
  onTeam: boolean;
  /** invariant: in the chat the list was asked for (chat_members). */
  inChat: boolean;
}

export interface ChatMember {
  agentId: string;
  name: string;
  description: string | null;
  /** invariant: "You", or the owner's name. */
  ownerName: string;
  /** invariant: the viewer may ask their own, or one shared with them, while it is switched on. */
  canAsk: boolean;
  addedAt: string;
}

export interface SpaceTeamMember {
  agentId: string;
  name: string;
  description: string | null;

  ownerName: string;
  /** invariant: the viewer may ask their own, or one shared with them. */
  canAsk: boolean;
  /** invariant: in a code space, it may change files and run commands. It always reads. */
  mayWrite: boolean;
  /** invariant: in a code space, it may use git and the repository host's tools. */
  mayUseGit: boolean;
}

export type AskPhase =
  | 'queued'
  | 'working'
  /** invariant: parked for a person: an approval, a question, or the owner's sign-in. */
  | 'waiting'
  | 'replied'
  /** invariant: the agent found nothing to do, and said why. */
  | 'nothing'
  | 'failed'
  | 'stopped';

export interface AgentAskView {
  runId: string;
  agentId: string;
  agentName: string;
  phase: AskPhase;

  status: string;
  /** invariant: markdown; null until the agent has answered. */
  reply: string | null;
  /**
   * invariant: null unless it is waiting on a person: the go-ahead or the
   * question, with its card to decide when the decision is the viewer's.
   */
  pending: PendingAsk | null;
  /** security: the task's page, for its owner and whoever manages the bot; null for anyone else. */
  runPath: string | null;
  askedAt: string;
  finishedAt: string | null;
  /** invariant: oldest first. A hand-off's own hand-offs are not followed here. */
  handoffs: AgentAskView[];
}

/** why: the card keeps asking while the run can still move on its own. */
export function askIsLive(phase: AskPhase): boolean {
  return phase === 'queued' || phase === 'working' || phase === 'waiting';
}

/**
 * invariant: `owner` is who a waiting task waits for, as the viewer would
 * say it: "you" for the bot's owner, the owner's name for anyone else.
 * Without it the line says only that a person is needed.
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
      // why: waiting on a teammate it asked is still its own work going on.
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
 * invariant: `attempts` are the run's turns, oldest first. The reply is the
 * finishing turn's `result`, which the run's opening asked it to write, else
 * its finish summary. Null while no turn has finished the run.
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
 * invariant: the order a picker offers them in: the chat's own first, then
 * the space's team in the order they joined it, then the person's own, then
 * those shared with them, each by name.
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
      // invariant: the team keeps the order it was put together in.
      if (a.agent.onTeam && !a.agent.inChat) return a.index - b.index;
      return a.agent.name.localeCompare(b.agent.name) || a.index - b.index;
    })
    .map(({ agent }) => agent);
}
