/**
 * invariant: an ask is one agent run, tied to the call in the thread that
 * started it or to the run of another agent in the chat that handed it on.
 *
 * why: who may ask or add which agent is apps/web/lib/chat/agent-asks.ts's
 * decision, not the store's.
 */

export interface ChatAgentAskRecord {
  runId: string;
  chatId: string;
  /**
   * invariant: an ask another agent handed on has no call; it carries a made-up
   * id, unique in its chat.
   */
  toolUseId: string;
  agentId: string;
  askedBy: string;
  /** invariant: null when a call in the thread started it, not the run of another agent. */
  askedByRunId: string | null;
  createdAt: Date;
}

export interface NewChatAgentAsk {
  runId: string;
  chatId: string;
  toolUseId: string;
  agentId: string;
  askedBy: string;
  /** invariant: omitted is null. */
  askedByRunId?: string | null;
}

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
  /** invariant: in a code space, may change files and run commands. Reading needs no grant. */
  mayWrite: boolean;
  /** invariant: in a code space, may use git and the repository host's tools. */
  mayUseGit: boolean;
  createdAt: Date;
}

export interface SpaceAgentGrants {
  mayWrite: boolean;
  mayUseGit: boolean;
}

export interface ChatAgentStore {
  /** invariant: its run already exists. */
  recordAsk(ask: NewChatAgentAsk): Promise<void>;
  /** invariant: oldest first, ties by run id. */
  listAsks(chatId: string): Promise<ChatAgentAskRecord[]>;
  /** invariant: null for a run no chat started. */
  findAskByRun(runId: string): Promise<ChatAgentAskRecord | null>;
  findAskByCall(chatId: string, toolUseId: string): Promise<ChatAgentAskRecord | null>;

  /** invariant: oldest first, ties by run id. */
  listHandoffs(askedByRunId: string): Promise<ChatAgentAskRecord[]>;
  /** invariant: in the order they were added, ties by agent id. */
  listMembers(chatId: string): Promise<ChatMemberRecord[]>;
  /** invariant: false when it is already in the chat. */
  addMember(chatId: string, agentId: string, addedBy: string): Promise<boolean>;
  /** invariant: false when it was not in the chat. */
  removeMember(chatId: string, agentId: string): Promise<boolean>;
  /** invariant: in the order they were added, ties by agent id. */
  listSpaceAgents(spaceId: string): Promise<SpaceAgentRecord[]>;
  /** invariant: false when it is already on the team. */
  addSpaceAgent(spaceId: string, agentId: string, addedBy: string): Promise<boolean>;
  findSpaceAgent(spaceId: string, agentId: string): Promise<SpaceAgentRecord | null>;
  /** invariant: false when it is not on the team. */
  setSpaceAgentGrants(spaceId: string, agentId: string, grants: SpaceAgentGrants): Promise<boolean>;
  /** invariant: false when it was not on the team. */
  removeSpaceAgent(spaceId: string, agentId: string): Promise<boolean>;
}
