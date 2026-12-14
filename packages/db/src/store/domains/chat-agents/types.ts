/**
 * Agents in chat (migrations 195 and 226): the tasks a chat handed one of
 * the person's agents (`chat_agent_asks` — one agent run each, tied to the
 * call in the thread that started it, or to the run of another agent in
 * the chat that handed it on), the agents that were added to a chat
 * (`chat_members`), and the agents a chat space names as its team
 * (`space_agents`). Who may ask or add which agent is
 * apps/web/lib/chat/agent-asks.ts's decision, not the store's.
 */

export interface ChatAgentAskRecord {
  runId: string;
  chatId: string;
  /**
   * The call in the thread that started the run. An ask another agent
   * handed on has no call: it carries a made-up id, unique in its chat.
   */
  toolUseId: string;
  agentId: string;
  askedBy: string;
  /** The run of the agent that handed this task on, or null when a call in the thread did. */
  askedByRunId: string | null;
  createdAt: Date;
}

export interface NewChatAgentAsk {
  runId: string;
  chatId: string;
  toolUseId: string;
  agentId: string;
  askedBy: string;
  /** See ChatAgentAskRecord.askedByRunId; omitted is null. */
  askedByRunId?: string | null;
}

/** An agent that was added to a chat. */
export interface ChatMemberRecord {
  chatId: string;
  agentId: string;
  addedBy: string;
  createdAt: Date;
}

export interface SpaceAgentRecord {
  spaceId: string;
  agentId: string;
  addedBy: string;
  /** In a code space: may change files and run commands. Reading needs no grant. */
  mayWrite: boolean;
  /** In a code space: may use git and the repository host's tools. */
  mayUseGit: boolean;
  createdAt: Date;
}

/** What a code space lets one bot of its team do beyond reading. */
export interface SpaceAgentGrants {
  mayWrite: boolean;
  mayUseGit: boolean;
}

export interface ChatAgentStore {
  /** Record a task a chat handed an agent (its run already exists). */
  recordAsk(ask: NewChatAgentAsk): Promise<void>;
  /** A chat's asks, oldest first (ties by run id). */
  listAsks(chatId: string): Promise<ChatAgentAskRecord[]>;
  /** The ask that started this run, or null for a run no chat started. */
  findAskByRun(runId: string): Promise<ChatAgentAskRecord | null>;
  /** The ask one call in a chat's thread made, or null. */
  findAskByCall(chatId: string, toolUseId: string): Promise<ChatAgentAskRecord | null>;

  /** The asks an agent's run handed on to others, oldest first (ties by run id). */
  listHandoffs(askedByRunId: string): Promise<ChatAgentAskRecord[]>;
  /** The agents in a chat, in the order they were added (ties by agent id). */
  listMembers(chatId: string): Promise<ChatMemberRecord[]>;
  /** Add an agent to a chat; false when it is already in it. */
  addMember(chatId: string, agentId: string, addedBy: string): Promise<boolean>;
  /** Take an agent out of a chat; false when it was not in it. */
  removeMember(chatId: string, agentId: string): Promise<boolean>;
  /** A space's team, in the order they were added (ties by agent id). */
  listSpaceAgents(spaceId: string): Promise<SpaceAgentRecord[]>;
  /** Put an agent on a space's team; false when it is already there. */
  addSpaceAgent(spaceId: string, agentId: string, addedBy: string): Promise<boolean>;
  /** One bot's place on a space's team, or null when it is not on it. */
  findSpaceAgent(spaceId: string, agentId: string): Promise<SpaceAgentRecord | null>;
  /** Set what a bot on the team may do in the space; false when it is not on the team. */
  setSpaceAgentGrants(
    spaceId: string,
    agentId: string,
    grants: SpaceAgentGrants
  ): Promise<boolean>;
  /** Take an agent off a space's team; false when it was not on it. */
  removeSpaceAgent(spaceId: string, agentId: string): Promise<boolean>;
}
