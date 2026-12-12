/**
 * The chat's three tools for the person's bots (agent-asks.ts):
 *
 * - `chat_list_bots` reads: every bot the person could bring into the
 *   chat, what each does, and which are in the chat already. The system
 *   prompt names the first few; this is the whole list, narrowed by a
 *   word or two when the chat is looking for someone who could help.
 * - `chat_ask_agent` hands a bot that is IN the chat a task. It starts a
 *   run that spends the bot owner's allowance and may act on their
 *   accounts within the bot's own approvals — but the person put the bot
 *   in the chat (they addressed it, added it, or said yes when the chat
 *   offered it), and that is their say-so: start-turn.ts lets the call
 *   run without asking again. A bot that is not in the chat is refused
 *   here with where to go instead.
 * - `chat_add_bot` brings a bot into the chat and hands it its first
 *   task. It acts, and nothing allows it ahead of time: the person is
 *   asked ("Add Scheduler to this chat?"), and their yes is what adds it.
 *
 * A turn the person addressed to one bot (@-mention in the composer) may
 * hand work to that bot only: reaching for another would not be what
 * they just said.
 */

import {
  CHAT_ADD_BOT_TOOL,
  CHAT_ASK_AGENT_TOOL,
  CHAT_LIST_BOTS_TOOL,
  orderAskable,
} from './agent-ask-view';
import {
  addChatMember,
  askAgent,
  ASK_TASK_MAX_CHARS,
  isChatMember,
  listAskableAgents,
} from './agent-asks';
import { errorResult, textResult, type LocalTool } from './local-tools';

/** How many bots one listing names; a query narrows a longer team. */
export const LIST_BOTS_LIMIT = 40;

interface BotToolOptions {
  chat: { id: string; title: string | null; projectId: string | null };
  /** The agent the person addressed this turn's message to, if they did. */
  addressedAgentId: string | null;
}

const TASK_PROPERTY = {
  type: 'string',
  description: `What the bot should do, complete on its own (at most ${ASK_TASK_MAX_CHARS.toLocaleString()} characters).`,
};

/** What the chat's model is told once a bot has a task. */
function handedOver(agentName: string, joined: boolean): string {
  return `${joined ? `${agentName} joined this chat and has the task` : `${agentName} has the task`}; it is working in the background. Its reply will appear in this chat under its own name when it finishes — tell the person that in one short sentence, and do not do the task yourself, repeat its reply or guess its answer.`;
}

function otherBotAddressed(): ReturnType<typeof errorResult> {
  return errorResult(
    'The person addressed this message to a different bot. Ask the bot they named, or ask them before handing the work to another one.'
  );
}

export function chatListBotsTool(options: BotToolOptions): LocalTool {
  return {
    readOnly: true,
    def: {
      name: CHAT_LIST_BOTS_TOOL,
      description:
        'List the person’s bots — their own and those shared with them — with what each one does and whether it is already in this chat. ' +
        'Use it to find a bot that could take on a task before suggesting one, or when the person asks who could help. ' +
        `A bot in the chat is asked with ${CHAT_ASK_AGENT_TOOL}; one that is not is brought in with ${CHAT_ADD_BOT_TOOL}.`,
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'A word or two to narrow by, matched against each bot’s name and what it does. Leave out to list them all.',
          },
        },
      },
    },
    async execute(input, context) {
      const query = typeof input.query === 'string' ? input.query : '';
      const all = await listAskableAgents(context.subject, options.chat.projectId, options.chat.id);
      if (all.length === 0) {
        return textResult(
          'The person has no bots they could ask: none of their own is switched on and none is shared with them. They can make one under Bots.'
        );
      }
      const found = orderAskable(all, query);
      if (found.length === 0) {
        return textResult(
          `No bot matches “${query.trim()}”. The person has ${all.length} ${all.length === 1 ? 'bot' : 'bots'}; call this again without a query to see them all.`
        );
      }
      const lines = found.slice(0, LIST_BOTS_LIMIT).map((agent) => {
        const tags = [
          agent.inChat ? 'in this chat' : 'not in this chat',
          agent.onTeam ? 'on this project’s team' : null,
          agent.ownerName ? `shared by ${agent.ownerName}` : 'the person’s own',
        ].filter(Boolean);
        return `- ${agent.name} (id ${agent.id}; ${tags.join(', ')}): ${agent.description ?? 'no description yet'}`;
      });
      const more = found.length - lines.length;
      return textResult(
        `${lines.join('\n')}${more > 0 ? `\n…and ${more} more; narrow with a query.` : ''}`
      );
    },
  };
}

export function chatAskAgentTool(options: BotToolOptions): LocalTool {
  return {
    def: {
      name: CHAT_ASK_AGENT_TOOL,
      description:
        'Hand a bot that is in this chat a task, as the person would message a colleague who knows the area. ' +
        'The bot works in the background with its own tools and approvals and replies into this chat when done — do not wait for it. ' +
        'It sees nothing of this chat but `task`, so write the whole request: the goal, the specifics, and what a good answer contains. ' +
        `A bot that is not in this chat is brought in with ${CHAT_ADD_BOT_TOOL} instead.`,
      inputSchema: {
        type: 'object',
        properties: {
          agent_id: {
            type: 'string',
            description: 'The id of a bot in this chat, as your instructions list it.',
          },
          task: TASK_PROPERTY,
        },
        required: ['agent_id', 'task'],
      },
    },
    async execute(input, context) {
      const agentId = typeof input.agent_id === 'string' ? input.agent_id.trim() : '';
      const task = typeof input.task === 'string' ? input.task : '';
      if (!context.toolUseId) return errorResult('This call cannot be tied to the chat.');
      if (options.addressedAgentId && agentId !== options.addressedAgentId) {
        return otherBotAddressed();
      }
      const member = await isChatMember(options.chat.id, agentId);
      if (!member && agentId !== options.addressedAgentId) {
        return errorResult(
          `That bot is not in this chat, so the person has not agreed to hand it work here. Tell them which bot you would bring in and why, then call ${CHAT_ADD_BOT_TOOL} with it and the task: they are asked, and on their yes it joins and gets the task.`
        );
      }
      const outcome = await askAgent({
        subject: context.subject,
        chat: options.chat,
        toolUseId: context.toolUseId,
        agentId,
        message: task,
      });
      if (!outcome.ok) return errorResult(outcome.message);
      // Addressing a bot is how the person brings it in: it is in the chat from here on.
      if (!member) await addChatMember(context.subject, options.chat, agentId);
      return textResult(handedOver(outcome.agentName, !member));
    },
  };
}

export function chatAddBotTool(options: BotToolOptions): LocalTool {
  return {
    def: {
      name: CHAT_ADD_BOT_TOOL,
      description:
        'Bring one of the person’s bots into this chat and hand it a task. The person is asked first and decides; say which bot and why before calling. ' +
        'Once in the chat the bot can be handed further work without asking again. ' +
        'It sees nothing of this chat but `task`, so write the whole request: the goal, the specifics, and what a good answer contains.',
      inputSchema: {
        type: 'object',
        properties: {
          agent_id: {
            type: 'string',
            description: `The id of a bot that is not in this chat yet, from your instructions or ${CHAT_LIST_BOTS_TOOL}.`,
          },
          task: TASK_PROPERTY,
        },
        required: ['agent_id', 'task'],
      },
    },
    async execute(input, context) {
      const agentId = typeof input.agent_id === 'string' ? input.agent_id.trim() : '';
      const task = typeof input.task === 'string' ? input.task : '';
      if (!context.toolUseId) return errorResult('This call cannot be tied to the chat.');
      if (options.addressedAgentId && agentId !== options.addressedAgentId) {
        return otherBotAddressed();
      }
      // Asked first, so a task that cannot be handed over (too long, the
      // bot switched off) leaves nobody added for nothing.
      const outcome = await askAgent({
        subject: context.subject,
        chat: options.chat,
        toolUseId: context.toolUseId,
        agentId,
        message: task,
      });
      if (!outcome.ok) return errorResult(outcome.message);
      // A bot that was in the chat already simply gets the task.
      await addChatMember(context.subject, options.chat, agentId);
      return textResult(handedOver(outcome.agentName, true));
    },
  };
}

/** The three, as a chat that offers bots gets them. */
export function chatBotTools(options: BotToolOptions): LocalTool[] {
  return [chatListBotsTool(options), chatAskAgentTool(options), chatAddBotTool(options)];
}
