/**
 * Bots in a code space: `code_ask_bot` hands one of the person's bots a
 * task on the space's files, and answers with the bot's report.
 *
 * Anywhere else a bot asked from a chat is a task of its own, run in the
 * background on its owner's accounts (lib/chat/agent-asks.ts). A code
 * space's files are not its owner's to reach: they are the checkout the
 * asking person's grant cloned, or the folder on that person's own
 * machine. So here the bot works inside the asking person's turn, the way
 * a helper bot does (delegate.ts): its own instructions, guardrails and
 * model, over this chat's code tools, with the asking person's access
 * and nobody else's. It brings none of its own connectors, memory or
 * notes, which are its owner's.
 *
 * What it may do is the space's say, per bot (space_agents, set under
 * the space's Team):
 *
 * - it always reads: list, find, search and read files, git's status
 *   and log;
 * - `mayWrite` adds changing files and running commands;
 * - `mayUseGit` adds git (commits, branches, pushes, never a forced one)
 *   and the repository host's tools.
 *
 * A bot that is not on the space's team reads only. Who may be asked
 * is who the person could ask anywhere (their own bots and those shared
 * with them), and the person's say-so is the same as in any chat: a bot
 * on the team, one already in the chat, or the one they addressed with
 * `@` is asked freely; any other is refused with what to do instead.
 */

import { getDataStore } from '@renkei/db';
import type { LlmToolDef } from '@renkei/agent-llm';
import type { McpToolResult } from '@renkei/mcp-client';
import { checkTokenLimit } from '@renkei/settings';
import { resolveAgentUse } from '@/lib/agents/access-grants';
import { addChatMember, isChatMember, listAskableAgents } from '@/lib/chat/agent-asks';
import type { AskableAgent } from '@/lib/chat/agent-ask-view';
import {
  createLocalToolSet,
  errorResult,
  type LocalTool,
  type LocalToolContext,
} from '@/lib/chat/local-tools';
import {
  SUBAGENT_TASK_MAX_CHARS,
  resolveSubagentLlm,
  runSubagent,
  str,
  type ResolveSubagentLlm,
} from '@/lib/chat/subagent';
import { CODE_ASK_BOT_TOOL } from '@/lib/chat/subagent-tools';
import { isUuid } from '@/lib/uuid';
import {
  DELEGATE_AUTO_DEFAULT_STEPS,
  DELEGATE_AUTO_TOOL_TIMEOUT_MS,
  DELEGATE_AUTO_WALL_CLOCK_MS,
  DELEGATE_DEFAULT_STEPS,
  DELEGATE_TOOL_TIMEOUT_MS,
  DELEGATE_WALL_CLOCK_MS,
  WITHHELD_FROM_SUBAGENTS,
  subagentPushTool,
} from './delegate';

export { CODE_ASK_BOT_TOOL } from '@/lib/chat/subagent-tools';

/** What a code space lets one bot do beyond reading. */
export interface BotGrants {
  mayWrite: boolean;
  mayUseGit: boolean;
}

/** A bot nobody put on the space's team: it reads. */
export const READS_ONLY: BotGrants = { mayWrite: false, mayUseGit: false };

const GIT_PREFIX = 'code_git_';
const PUSH_TOOL = 'code_git_push';
const HOST_CALL_TIMEOUT_MS = 120_000;

/** The repository host's connector tools, by name: GitHub's and Bitbucket's. */
export function isHostTool(name: string): boolean {
  return (
    (name.startsWith('github_') || name.startsWith('bitbucket_')) && !name.endsWith('_preview')
  );
}

/**
 * The code tools a bot gets in this space: every tool that only reads,
 * then what its grants add. Never what a helper bot is not given either
 * (delegate.ts), nor a way to hand work on.
 */
export function botCodeTools(tools: readonly LocalTool[], grants: BotGrants): LocalTool[] {
  return tools
    .filter((tool) => !WITHHELD_FROM_SUBAGENTS.has(tool.def.name))
    .filter((tool) => tool.def.name !== CODE_ASK_BOT_TOOL)
    .filter((tool) => {
      if (tool.readOnly === true) return true;
      return tool.def.name.startsWith(GIT_PREFIX) ? grants.mayUseGit : grants.mayWrite;
    })
    .map((tool) => (tool.def.name === PUSH_TOOL ? subagentPushTool(tool) : tool));
}

/** What a bot is told it may do here, in a sentence. */
export function grantsSentence(grants: BotGrants): string {
  if (grants.mayWrite && grants.mayUseGit) {
    return 'You may read and change the files, run commands, and use git and the repository host’s tools: commit and push what you change, never with a forced push.';
  }
  if (grants.mayWrite) {
    return 'You may read and change the files and run commands. You may not commit, push or use the repository host: leave your changes in place and say in your report which files you changed.';
  }
  if (grants.mayUseGit) {
    return 'You may read the files and use git and the repository host’s tools. You may not change files or run commands: when the task needs that, say what should change in your report.';
  }
  return 'You may only read here: list, search and read the files. You cannot change anything or run commands; when the task needs that, say exactly what should change in your report.';
}

/** The bot's system prompt: who it is, where it works, what it may do. */
export function botSystemPrompt(
  bot: { name: string; instructions: string; guardrails: string | null },
  grants: BotGrants,
  askedBy: string
): string {
  return [
    `You are ${bot.name}, a bot. ${askedBy} asked you for something from a chat in a code space, and you work on that space’s code with the code_* tools, on their access. ${grantsSentence(grants)} Other people and bots may be working in the same files: touch only what the task covers. Do not ask questions: decide, act, and report. Your final message is your reply to ${askedBy}, shown in the chat under your name: what you found or did, which files, what you ran and what it said, and anything you could not do.`,
    `Your instructions:\n${bot.instructions.trim() || '(none written yet)'}`,
    ...(bot.guardrails?.trim() ? [`Rules you keep:\n${bot.guardrails.trim()}`] : []),
  ].join('\n\n');
}

/** How a bot reads in the brief: its name, id, and what it may do here. */
function briefLine(bot: AskableAgent, grants: BotGrants | null): string {
  const may = !grants
    ? 'not on this space’s team: reads only'
    : grants.mayWrite && grants.mayUseGit
      ? 'may change files and use git'
      : grants.mayWrite
        ? 'may change files, no git'
        : grants.mayUseGit
          ? 'reads, and may use git'
          : 'reads only';
  const whose = bot.ownerName ? `, shared by ${bot.ownerName}` : '';
  return `- ${bot.name} (id ${bot.id}; ${may}${whose})${bot.description ? `: ${bot.description}` : ''}`;
}

/** How many bots the brief names. */
const BRIEF_BOTS = 12;

/**
 * What a code space's chat is told about the person's bots, or null when
 * they have none to ask. `addressedAgentId` comes back only when the
 * person may ask that bot.
 */
export async function codeBotsBrief(input: {
  subject: string;
  chatId: string;
  spaceId: string;
  addressedAgentId: string | null;
}): Promise<{ brief: string; addressedAgentId: string | null } | null> {
  const [bots, team] = await Promise.all([
    listAskableAgents(input.subject, input.spaceId, input.chatId),
    getDataStore().chatAgents.listSpaceAgents(input.spaceId),
  ]);
  if (bots.length === 0) return null;
  const grants = new Map(team.map((member) => [member.agentId, member]));
  const addressed = bots.find((bot) => bot.id === input.addressedAgentId) ?? null;
  const near = bots.filter((bot) => bot.onTeam || bot.inChat || bot.id === addressed?.id);
  const sections = [
    `Bots: the person has bots, teammates with their own instructions. In this code space a bot works on the files itself when you hand it a task with ${CODE_ASK_BOT_TOOL}, and its report comes back as the call’s result and is shown in the chat under its name. ` +
      'A bot always reads; whether it may change files or use git is set per bot in this space’s settings, and is said beside each below. ' +
      'Hand a bot a task when the person asks for it by name or when the task plainly belongs to it; give it the whole task, since it sees nothing of this chat. ' +
      'A bot that is neither on this space’s team nor in this chat is not yours to ask: tell the person to add it to the space’s team, or to address it with @.',
    near.length > 0
      ? `Bots you may ask:\n${near
          .slice(0, BRIEF_BOTS)
          .map((bot) => briefLine(bot, grants.get(bot.id) ?? null))
          .join('\n')}`
      : 'No bot is on this space’s team or in this chat yet.',
  ];
  if (addressed) {
    sections.push(
      `The person addressed this message to ${addressed.name} (id ${addressed.id}). Hand it the message as its task with ${CODE_ASK_BOT_TOOL}, adding what it needs from this chat to act on it, and then relay its report in a sentence or two. Do not do the task yourself, and do not ask another bot.`
    );
  }
  return { brief: sections.join('\n\n'), addressedAgentId: addressed?.id ?? null };
}

export interface AskBotOptions {
  chat: { id: string; title: string | null; spaceId: string };
  /** The bot the person addressed this turn's message to, if they did. */
  addressedAgentId: string | null;
  /** The repository host's connector tools the turn has, on the asking person's access. */
  host?: {
    defs: LlmToolDef[];
    call(name: string, args: Record<string, unknown>, timeoutMs: number): Promise<McpToolResult>;
  } | null;
  /** The chat is in auto mode: the bot gets a helper bot's long limits. */
  auto?: boolean;
  /** How the bot's own model becomes a provider; a fake in tests. */
  resolve?: ResolveSubagentLlm;
}

function argsOf(input: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    for (const [key, value] of Object.entries(input)) out[key] = value;
  }
  return out;
}

/**
 * The tool, over the chat's code tools (`tools`: the space's whole set,
 * bound to this chat's checkout or the person's machine).
 */
export function codeAskBotTool(tools: readonly LocalTool[], options: AskBotOptions): LocalTool {
  const auto = options.auto === true;
  const def: LlmToolDef = {
    name: CODE_ASK_BOT_TOOL,
    description:
      'Hand one of the person’s bots a task on this space’s code. The bot works on the files itself, with its own instructions, ' +
      'and answers with its report; it always reads, and changes files or uses git only where this space lets it. ' +
      'It sees nothing of this chat but `task`, so write the whole request: the goal, the files or area, and what to report. ' +
      'Only a bot on this space’s team, in this chat, or addressed by the person may be asked.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: {
          type: 'string',
          description: 'The bot’s id, as your instructions list it.',
        },
        name: {
          type: 'string',
          description:
            'The bot’s name, as your instructions list it: the chat shows it on the card.',
        },
        task: {
          type: 'string',
          minLength: 1,
          maxLength: SUBAGENT_TASK_MAX_CHARS,
          description: 'What the bot should do, complete on its own.',
        },
      },
      required: ['agent_id', 'name', 'task'],
    },
  };

  return {
    def,
    timeoutMs: auto ? DELEGATE_AUTO_TOOL_TIMEOUT_MS : DELEGATE_TOOL_TIMEOUT_MS,
    async execute(input, context: LocalToolContext) {
      if (!context.llm) return errorResult('Bots are not available in this chat.');
      const agentId = str(input.agent_id).trim();
      const task = str(input.task).trim();
      if (!task) return errorResult('Say what the bot should do.');
      if (options.addressedAgentId && agentId !== options.addressedAgentId) {
        return errorResult(
          'The person addressed this message to a different bot. Ask the bot they named, or ask them before handing the work to another one.'
        );
      }
      const access = isUuid(agentId) ? await resolveAgentUse(context.subject, agentId) : null;
      if (!access) {
        return errorResult(
          'No bot with that id is available to this person. Use an id from the bots listed in your instructions.'
        );
      }
      const bot = access.agent;
      if (!bot.enabled) {
        return errorResult(
          `${bot.name} is turned off, so it cannot be asked. Its owner can turn it on from its page.`
        );
      }
      const store = getDataStore();
      const [onTeam, member] = await Promise.all([
        store.chatAgents.findSpaceAgent(options.chat.spaceId, agentId),
        isChatMember(options.chat.id, agentId),
      ]);
      if (!onTeam && !member && agentId !== options.addressedAgentId) {
        return errorResult(
          `${bot.name} is not on this space’s team or in this chat, so the person has not agreed to hand it work here. Tell them they can add it under the space’s Team, or address it with @ in their message.`
        );
      }
      const grants: BotGrants = onTeam
        ? {
            mayWrite: onTeam.mayWrite && !context.readOnly,
            mayUseGit: onTeam.mayUseGit && !context.readOnly,
          }
        : READS_ONLY;

      // The bot's own model, held to the asking person's limit for it; the
      // turn's when the bot names none or its own cannot be used just now.
      let llm = context.llm;
      if (bot.llmModelId && bot.llmModelId !== llm.modelConfigId) {
        const blocked = await checkTokenLimit(context.subject, bot.llmModelId);
        const resolved = blocked
          ? null
          : await (options.resolve ?? resolveSubagentLlm)(bot.llmModelId);
        if (resolved?.ok) llm = resolved.val;
      }

      const set = createLocalToolSet(botCodeTools(tools, grants));
      const host = grants.mayUseGit && options.host ? options.host : null;
      const hostNames = new Set((host?.defs ?? []).map((tool) => tool.name));
      // Asking a bot is how it comes into the chat: its face shows in the header from here on.
      if (!member) await addChatMember(context.subject, options.chat, agentId);

      return runSubagent({
        llm,
        system: botSystemPrompt(bot, grants, context.actor?.actor ?? 'A person'),
        task,
        instructions: null,
        readOnly: !grants.mayWrite && !grants.mayUseGit,
        maxSteps: auto ? DELEGATE_AUTO_DEFAULT_STEPS : DELEGATE_DEFAULT_STEPS,
        wallClockMs: auto ? DELEGATE_AUTO_WALL_CLOCK_MS : DELEGATE_WALL_CLOCK_MS,
        tools: {
          defs: () => [...set.defs(), ...(host?.defs ?? [])],
          run: async (name, args, toolUseId) => {
            if (set.has(name)) {
              return set.run(name, args, {
                ...context,
                toolUseId,
                // A bot's own tools record nothing further: one run, one record.
                subagents: undefined,
                taskActor: 'subagent',
              });
            }
            if (host && hostNames.has(name)) {
              try {
                return await host.call(name, argsOf(args), HOST_CALL_TIMEOUT_MS);
              } catch (error) {
                return errorResult(
                  `${name} could not be reached: ${error instanceof Error ? error.message : String(error)}`
                );
              }
            }
            return errorResult(
              `${name} is not yours to call in this space. ${grantsSentence(grants)}`
            );
          },
        },
        context,
      });
    },
  };
}
