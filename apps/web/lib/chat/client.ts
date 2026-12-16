/**
 * invariant: every function returns the fetch helpers' `{ data, error }`
 * values. A form shows a message, it never throws.
 */

import type { McpToolResult } from '@renkei/mcp-client';
import { getJson, reportFetchFailure, sendJsonFull } from '@/lib/fetch-json';
import { uploadInParts } from '@/lib/uploads/send-upload';
import type { ChatSidebarData } from './sidebar';
import type {
  AttachmentView,
  ChatMessageView,
  ChatView,
  ModelOption,
  ToolPermissionDecision,
  WidgetDecisionState,
} from './views';
import type { ChatBackgroundView } from './background-view';
import type { SubagentRunView } from './subagent-runs';
import type { ConnectorOption } from './tool-surface';
import type { GrantView, GrantRole, ResourceKind } from './access';
import type { ArtifactImpact, LibraryItem } from './artifact-library';
import type { SpaceArtifactListItem, QueuedSend } from './views';
import type { StartedTurn } from './start-turn';
import type { ChatSearchHit } from './search-text';
import type { VoiceAvailability } from '@/lib/voice/availability';
import type { WidgetModelContextOutcome } from './widget-tools';
import type { ChatTaskView, TaskWaitView } from './tasks/graph';
import type { TurnView } from './views';
import type { AgentAskView, AskableAgent, ChatMember, SpaceTeamMember } from './agent-ask-view';

const base = () => `/api/chat`;

/**
 * why: the browser's IANA zone is sent with every prompt so the model knows the
 * person's local day and time instead of guessing it (from an office address,
 * say).
 */
function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

export const chatClient = {
  sidebar: () => getJson<ChatSidebarData>(`${base()}/chats`),

  composerSetup: () =>
    getJson<{
      models: ModelOption[];
      uploadsEnabled: boolean;
      massUploadThreshold: number;
      voice: VoiceAvailability | null;
    }>(`${base()}/composer-setup`),

  moreChats: (before: string) =>
    getJson<{ chats: ChatSidebarData['chats']; nextBefore: string | null }>(
      `${base()}/chats/more?${new URLSearchParams({ before }).toString()}`
    ),

  searchChats: (query: string) =>
    getJson<{ query: string; hits: ChatSearchHit[] }>(
      `${base()}/chats/search?${new URLSearchParams({ q: query }).toString()}`
    ),

  getTasks: (chatId: string) =>
    getJson<{
      tasks: ChatTaskView[];
      wait: TaskWaitView | null;
      activeTurn: TurnView | null;
      updatedAt: string;
    }>(`${base()}/chats/${chatId}/tasks`),

  tasksMarkdownUrl: (chatId: string) => `${base()}/chats/${chatId}/tasks?format=markdown`,

  actOnTask: (chatId: string, taskId: string, action: 'complete' | 'cancel') =>
    sendJsonFull<{ tasks: ChatTaskView[] }>(
      `${base()}/chats/${chatId}/tasks/${encodeURIComponent(taskId)}`,
      'PATCH',
      { action }
    ),

  /** invariant: a task's subtasks are deleted with it. */
  deleteTask: (chatId: string, taskId: string) =>
    sendJsonFull<{ tasks: ChatTaskView[] }>(
      `${base()}/chats/${chatId}/tasks/${encodeURIComponent(taskId)}`,
      'DELETE'
    ),

  getSubagentRun: (chatId: string, toolUseId: string) =>
    getJson<{ run: SubagentRunView }>(
      `${base()}/chats/${chatId}/subagents/${encodeURIComponent(toolUseId)}`
    ),

  getBackground: (chatId: string) =>
    getJson<ChatBackgroundView>(`${base()}/chats/${chatId}/background`),

  /** invariant: `woken` is false when the chat was not asleep. */
  wakeSleep: (chatId: string) =>
    sendJsonFull<{ woken: boolean }>(`${base()}/chats/${chatId}/background/wake`, 'POST'),

  /**
   * invariant: owner only. Once stopped, nothing more arriving on the pull
   * request wakes the chat.
   */
  stopWatch: (chatId: string, watchId: string) =>
    sendJsonFull(
      `${base()}/chats/${chatId}/background/watches/${encodeURIComponent(watchId)}/stop`,
      'POST'
    ),

  /** invariant: owner only. The rest of the turn carries on. */
  stopSubagentRun: (chatId: string, toolUseId: string) =>
    sendJsonFull(
      `${base()}/chats/${chatId}/subagents/${encodeURIComponent(toolUseId)}/stop`,
      'POST'
    ),

  /**
   * invariant: in a code space each chat works in a worktree of its own, so any
   * number may be open at once.
   */
  createChat: (input: { spaceId?: string | null }) =>
    sendJsonFull<{ chatId: string; llmModelId?: string | null; code?: string }>(
      `${base()}/chats`,
      'POST',
      input
    ),

  getChat: (chatId: string) =>
    getJson<{ chat: ChatView; messages: ChatMessageView[] }>(`${base()}/chats/${chatId}`),

  updateChat: (
    chatId: string,
    patch: {
      title?: string | null;
      llmModelId?: string | null;
      toolConfig?: { connectors: string[] } | null;
      thinkingEnabled?: boolean;
      autoMode?: boolean;
      /** invariant: settable only while the chat is empty (lib/chat/temporary.ts). */
      temporary?: boolean;
      archived?: boolean;
    }
  ) => sendJsonFull(`${base()}/chats/${chatId}`, 'PATCH', patch),

  deleteChat: (chatId: string) => sendJsonFull(`${base()}/chats/${chatId}`, 'DELETE'),

  /** invariant: `spaceId` puts that space's team first. */
  askableAgents: (spaceId: string | null, chatId: string | null = null) => {
    const query = new URLSearchParams();
    if (spaceId) query.set('spaceId', spaceId);
    if (chatId) query.set('chatId', chatId);
    const search = query.toString();
    return getJson<{ agents: AskableAgent[] }>(`${base()}/agents${search ? `?${search}` : ''}`);
  },

  chatMembers: (chatId: string) =>
    getJson<{ members: ChatMember[] }>(`${base()}/chats/${chatId}/members`),

  addChatMember: (chatId: string, agentId: string) =>
    sendJsonFull<{ members: ChatMember[] }>(`${base()}/chats/${chatId}/members`, 'POST', {
      agentId,
    }),

  removeChatMember: (chatId: string, agentId: string) =>
    sendJsonFull<{ members: ChatMember[] }>(
      `${base()}/chats/${chatId}/members/${agentId}`,
      'DELETE'
    ),

  agentAsk: (chatId: string, toolUseId: string) =>
    getJson<{ ask: AgentAskView }>(
      `${base()}/chats/${chatId}/agent-asks/${encodeURIComponent(toolUseId)}`
    ),

  spaceTeam: (spaceId: string) =>
    getJson<{ team: SpaceTeamMember[] }>(`/api/spaces/${spaceId}/agents`),

  addToSpaceTeam: (spaceId: string, agentId: string) =>
    sendJsonFull<{ team: SpaceTeamMember[] }>(`/api/spaces/${spaceId}/agents`, 'POST', {
      agentId,
    }),

  setSpaceTeamGrants: (
    spaceId: string,
    agentId: string,
    grants: { mayWrite: boolean; mayUseGit: boolean }
  ) =>
    sendJsonFull<{ team: SpaceTeamMember[] }>(
      `/api/spaces/${spaceId}/agents/${agentId}`,
      'PATCH',
      grants
    ),
  removeFromSpaceTeam: (spaceId: string, agentId: string) =>
    sendJsonFull<{ team: SpaceTeamMember[] }>(`/api/spaces/${spaceId}/agents/${agentId}`, 'DELETE'),

  listSpaces: () => getJson<{ spaces: ChatSidebarData['spaces'] }>(`/api/spaces`),

  moveChat: (chatId: string, spaceId: string | null) =>
    sendJsonFull(`${base()}/chats/${chatId}/move`, 'POST', { spaceId }),

  sendTurn: (
    chatId: string,
    input: {
      text: string;
      attachmentIds: string[];
      llmModelId?: string | null;
      voice?: boolean;
      /** invariant: the agent the message is addressed to (the composer's @-mention). */
      agentId?: string | null;
      /** invariant: the same on every try of one send (chat_turns.send_id). */
      sendId?: string;
    }
  ) =>
    sendJsonFull<StartedTurn & { code?: string }>(`${base()}/chats/${chatId}/turns`, 'POST', {
      ...input,
      timeZone: browserTimeZone(),
    }),

  /**
   * invariant: empty text clears the draft.
   *
   * why: `keepalive` lets a save finish while the page unloads.
   */
  saveDraft: (chatId: string, text: string, keepalive = false) =>
    sendJsonFull(`${base()}/chats/${chatId}/draft`, 'PUT', { text }, keepalive),

  /** why: the whole list replaces the held sends, so a stale write cannot resurrect a sent one. */
  saveQueue: (chatId: string, queue: QueuedSend[]) =>
    sendJsonFull(`${base()}/chats/${chatId}/queue`, 'PUT', { queue }),

  /** invariant: `text` null resends the prompt as it was. The replies after it are removed. */
  resend: (
    chatId: string,
    messageId: string,
    input: {
      text: string | null;
      attachmentIds: string[];
      llmModelId?: string | null;
      voice?: boolean;
      sendId?: string;
    }
  ) =>
    sendJsonFull<StartedTurn & { fromSeq: number; removedArtifactIds: string[]; code?: string }>(
      `${base()}/chats/${chatId}/messages/${messageId}/resend`,
      'POST',
      { ...input, timeZone: browserTimeZone() }
    ),

  shares: () =>
    getJson<{
      shares: {
        id: string;
        name: string;
        protocol: string;
        host: string;
        shareName: string;
        connection: { username: string } | null;
      }[];
    }>(`/api/fileshares`),

  copyAttachment: (
    attachmentId: string,
    destination: { kind: 'fileshare-file'; shareId: string; path: string }
  ) =>
    sendJsonFull<{ ok: boolean; detail: string }>(
      `${base()}/attachments/${attachmentId}/copy`,
      'POST',
      destination
    ),

  cancelTurn: (chatId: string, turnId: string) =>
    sendJsonFull(`${base()}/chats/${chatId}/turns/${turnId}/cancel`, 'POST'),

  decideToolPermission: (
    chatId: string,
    turnId: string,
    toolUseId: string,
    decision: ToolPermissionDecision
  ) =>
    sendJsonFull<{ ok: boolean; decision: ToolPermissionDecision; code?: string }>(
      `${base()}/chats/${chatId}/turns/${turnId}/permission`,
      'POST',
      { toolUseId, decision }
    ),

  toolAnswers: (chatId: string) => getJson<unknown>(`${base()}/chats/${chatId}/tool-answers`),

  /**
   * invariant: scope `chat` writes this chat's lists, `always` the person's
   * own, which hold in every chat. A reading tool can be blocked too.
   */
  setTool: (
    chatId: string,
    tool: string,
    rule: 'allow' | 'ask' | 'deny',
    scope: 'chat' | 'always'
  ) =>
    sendJsonFull<unknown>(`${base()}/chats/${chatId}/tool-answers`, 'PUT', { tool, rule, scope }),

  /**
   * invariant: scope `always` takes the decision off the person's own list for
   * this kind of chat only.
   */
  resetToolAnswer: (chatId: string, tool: string, scope: 'chat' | 'always') =>
    sendJsonFull<unknown>(`${base()}/chats/${chatId}/tool-answers`, 'PUT', {
      tool,
      rule: 'clear',
      scope,
    }),

  toolPermissions: () =>
    getJson<{ alwaysAllow: string[]; alwaysDeny: string[] }>(`${base()}/tool-permissions`),

  setToolPermissions: (
    prefs: { alwaysAllow: string[]; alwaysDeny: string[] },
    kind: 'chat' | 'space' | 'code' = 'chat'
  ) =>
    sendJsonFull<{ alwaysAllow: string[]; alwaysDeny: string[] }>(
      `${base()}/tool-permissions`,
      'PUT',
      { ...prefs, kind }
    ),

  /** invariant: `sendId` is the same on every try of one compaction. */
  compact: (chatId: string, sendId?: string) =>
    sendJsonFull<{ turnId: string; code?: string }>(
      `${base()}/chats/${chatId}/compact`,
      'POST',
      sendId ? { sendId } : undefined
    ),

  streamUrl: (chatId: string, turnId: string) => `${base()}/chats/${chatId}/turns/${turnId}/stream`,

  watchUrl: (chatId: string) => `${base()}/chats/${chatId}/watch`,

  models: () => getJson<{ models: ModelOption[] }>(`${base()}/models`),

  connectors: () =>
    getJson<{
      connectors: ConnectorOption[];
      core: string[];
      /** invariant: where a code space starts when the person has no code default of their own. */
      codeDefault?: string[];

      userCodeDefault?: { connectors: string[] } | null;
      userDefault: { connectors: string[] } | null;
    }>(`${base()}/tools`),

  /**
   * invariant: null clears the default. `kind` says which one: for new chats,
   * or for new code spaces.
   */
  setDefaultTools: (connectors: string[] | null, kind: 'chat' | 'code' = 'chat') =>
    sendJsonFull<{ userDefault: { connectors: string[] } | null }>(`${base()}/tools`, 'PUT', {
      userDefault: connectors ? { connectors } : null,
      kind,
    }),

  uploadAttachment: async (
    home: { chatId: string } | { spaceId: string },
    file: File
  ): Promise<{ data: AttachmentView | null; error: string | null }> => {
    const sent = await uploadInParts(home, file);
    return { data: sent.data?.attachment ?? null, error: sent.error };
  },

  ocrAttachments: async (
    chatId: string,
    attachmentIds: string[]
  ): Promise<Array<{ id: string; extractStatus: string }>> => {
    try {
      const response = await fetch(`${base()}/attachments/ocr`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chatId, attachmentIds }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        reportFetchFailure(
          'POST',
          `${base()}/attachments/ocr`,
          response.status,
          typeof body?.error === 'string' ? body.error : `OCR failed (${response.status})`
        );
      }
      return response.ok && Array.isArray(body?.results) ? body.results : [];
    } catch (error) {
      reportFetchFailure(
        'POST',
        `${base()}/attachments/ocr`,
        0,
        'Could not reach the server',
        error
      );
      return [];
    }
  },

  deleteAttachment: (attachmentId: string) =>
    sendJsonFull(`${base()}/attachments/${attachmentId}`, 'DELETE'),

  /**
   * invariant: a space editor letting go of a file someone else owns detaches
   * it and does not delete it.
   */
  detachAttachment: (attachmentId: string, spaceId: string) =>
    sendJsonFull(
      `${base()}/attachments/${attachmentId}?${new URLSearchParams({ spaceId }).toString()}`,
      'DELETE'
    ),

  /**
   * why: the whole library at once is what the attach picker needs. The
   * Artifacts page reads pages through its own URL.
   */
  artifacts: () =>
    getJson<{ artifacts: LibraryItem[]; uploads: boolean }>(`${base()}/artifacts?all=1`),

  findArtifacts: (query: string) =>
    getJson<{ artifacts: LibraryItem[] }>(
      `${base()}/artifacts?${new URLSearchParams({ q: query }).toString()}`
    ),

  artifact: (artifactId: string) =>
    getJson<{
      artifact: LibraryItem;
      access: { role: 'owner' | 'use' | 'read'; via: string; spaceId: string | null };
      impact: ArtifactImpact | null;
      grants: GrantView[];
    }>(`${base()}/artifacts/${artifactId}`),

  /** invariant: no home uploads into the library. `keep` makes a chat upload an artifact too. */
  uploadArtifact: async (
    home: { spaceId?: string; chatId?: string; keep?: boolean; mode?: 'always' | 'on_demand' },
    file: File,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<{
    data: (AttachmentView & { attached?: { mode: 'always' | 'on_demand' } | null }) | null;
    error: string | null;
  }> => {
    const sent = await uploadInParts(home, file, { onProgress });
    return {
      data: sent.data ? { ...sent.data.attachment, attached: sent.data.attached } : null,
      error: sent.error,
    };
  },

  /** invariant: this only starts the OCR; the read goes on in the background. */
  startArtifactOcr: (artifactId: string) =>
    sendJsonFull(`${base()}/artifacts/${artifactId}/ocr`, 'POST', {}),

  renameArtifact: (artifactId: string, filename: string) =>
    sendJsonFull(`${base()}/artifacts/${artifactId}`, 'PATCH', { filename }),

  /** invariant: owner only. Attachments and shares stay. */
  replaceArtifact: async (artifactId: string, file: File): Promise<{ error: string | null }> => {
    const query = new URLSearchParams({
      filename: file.name,
      contentType: file.type || 'application/octet-stream',
    });
    try {
      const response = await fetch(`${base()}/artifacts/${artifactId}?${query.toString()}`, {
        method: 'PUT',
        body: file,
      });
      const body = await response.json().catch(() => null);
      if (response.ok) return { error: null };
      const error =
        typeof body?.error === 'string' ? body.error : `Upload failed (${response.status})`;
      reportFetchFailure('PUT', `${base()}/artifacts/${artifactId}`, response.status, error);
      return { error };
    } catch (error) {
      reportFetchFailure(
        'PUT',
        `${base()}/artifacts/${artifactId}`,
        0,
        'Could not reach the server',
        error
      );
      return { error: 'Could not reach the server' };
    }
  },

  /**
   * invariant: for the owner this deletes the artifact for everyone. For
   * someone it was shared with, it only takes it off their list.
   */
  deleteArtifact: (artifactId: string) =>
    sendJsonFull<{ outcome: 'deleted' | 'left' }>(`${base()}/artifacts/${artifactId}`, 'DELETE'),

  /** invariant: taken as a job the server works through after answering. */
  startArtifactBulk: (
    request:
      | { action: 'delete' | 'ocr'; artifactIds: string[] }
      | {
          action: 'attach';
          artifactIds: string[];
          spaceId: string;
          mode: 'always' | 'on_demand';
        }
  ) => sendJsonFull<{ jobId: string }>(`${base()}/artifacts/bulk`, 'POST', request),

  dismissArtifactBulk: (jobId: string) =>
    sendJsonFull(`${base()}/artifacts/bulk/${jobId}`, 'DELETE'),

  artifactImpact: (artifactId: string) =>
    getJson<{ impact: ArtifactImpact }>(`${base()}/artifacts/${artifactId}/impact`),

  transferArtifact: (artifactId: string, newOwnerSubject: string) =>
    sendJsonFull(`${base()}/artifacts/${artifactId}/transfer`, 'POST', { newOwnerSubject }),

  copyArtifact: (
    artifactId: string,
    input: { filename?: string; attachSpaceId?: string | null; mode?: 'always' | 'on_demand' }
  ) =>
    // invariant: a file over the direct limit answers with the transfer making
    // the copy, not an artifact id.
    sendJsonFull<{ artifactId?: string; transfer?: { id: string } }>(
      `${base()}/artifacts/${artifactId}/copy`,
      'POST',
      input
    ),

  spaceArtifacts: (spaceId: string) =>
    getJson<{
      artifacts: SpaceArtifactListItem[];
      alwaysTokens: { used: number; budget: number };
      role: 'owner' | 'editor' | 'viewer';
    }>(`/api/spaces/${spaceId}/artifacts`),

  attachArtifact: (spaceId: string, artifactId: string, mode: 'always' | 'on_demand') =>
    sendJsonFull<{ mode: 'always' | 'on_demand' }>(`/api/spaces/${spaceId}/artifacts`, 'POST', {
      artifactId,
      mode,
    }),

  setArtifactMode: (spaceId: string, artifactId: string, mode: 'always' | 'on_demand') =>
    sendJsonFull<{ alwaysTokens: number }>(
      `/api/spaces/${spaceId}/artifacts/${artifactId}`,
      'PATCH',
      { mode }
    ),

  detachArtifact: (spaceId: string, artifactId: string) =>
    sendJsonFull(`/api/spaces/${spaceId}/artifacts/${artifactId}`, 'DELETE'),

  attachmentUrl: (attachmentId: string) => `${base()}/attachments/${attachmentId}`,

  attachmentTextUrl: (attachmentId: string) => `${base()}/attachments/${attachmentId}/text`,

  grants: (kind: ResourceKind, resourceId: string) =>
    getJson<{ grants: GrantView[] }>(`${base()}/${grantPath(kind, resourceId)}`),

  grant: (
    kind: ResourceKind,
    resourceId: string,
    input: { granteeSubject: string; role: GrantRole; expiresAt: string | null }
  ) => sendJsonFull(`${base()}/${grantPath(kind, resourceId)}`, 'POST', input),

  revoke: (kind: ResourceKind, resourceId: string, grantId: string) =>
    sendJsonFull(`${base()}/${grantPath(kind, resourceId)}/${grantId}`, 'DELETE'),

  people: () =>
    getJson<{ people: { subject: string; email: string; displayName: string | null }[] }>(
      `${base()}/people`
    ),

  /**
   * invariant: `theme` matters only when the mockup follows one.
   */
  mockupUrl: (chatId: string, toolUseId: string, theme: 'light' | 'dark' = 'light') =>
    `${base()}/chats/${chatId}/mockups/${encodeURIComponent(toolUseId)}` +
    (theme === 'dark' ? '?theme=dark' : ''),

  widgetResourceUrl: (resourceUri: string) =>
    `${base()}/widgets?${new URLSearchParams({ uri: resourceUri }).toString()}`,

  /**
   * why: `stateKey`, the card's own persistence key, lets the server refuse the
   * call when another device already decided this exact card, rather than
   * running a non-idempotent confirm tool a second time.
   */
  confirmWidgetTool: (
    chatId: string,
    name: string,
    args: Record<string, unknown>,
    stateKey?: string
  ) =>
    sendJsonFull<{ result: McpToolResult }>(`${base()}/chats/${chatId}/widget/tool-call`, 'POST', {
      name,
      arguments: args,
      ...(stateKey ? { stateKey } : {}),
    }),

  /**
   * why: recorded so the same card, opened on another device or after a reload,
   * shows this receipt instead of live Confirm/Cancel buttons.
   */
  reportWidgetDecision: (
    chatId: string,
    stateKey: string,
    decision: 'confirmed' | 'cancelled',
    state: WidgetDecisionState
  ) =>
    sendJsonFull(`${base()}/chats/${chatId}/widget/decision`, 'POST', {
      stateKey,
      decision,
      state,
    }),

  /**
   * invariant: `turn` is null when only the note was written. That includes a
   * `stateKey` naming a card whose reply still has an undecided sibling: the
   * model answers once every card in that reply has a decision, not once per
   * card.
   */
  appendWidgetModelContext: (chatId: string, text: string, stateKey?: string) =>
    sendJsonFull<WidgetModelContextOutcome>(
      `${base()}/chats/${chatId}/widget/model-context`,
      'POST',
      { text, ...(stateKey ? { stateKey } : {}) }
    ),

  /**
   * invariant: `message` is null when the same error was already noted
   * (lib/chat/card-errors.ts).
   */
  reportCardError: (chatId: string, toolUseId: string, error: string, action?: string) =>
    sendJsonFull<{
      message: WidgetModelContextOutcome['message'] | null;
      turn: WidgetModelContextOutcome['turn'];
    }>(`${base()}/chats/${chatId}/card-error`, 'POST', {
      toolUseId,
      error,
      ...(action ? { action } : {}),
    }),
};

function grantPath(kind: ResourceKind, resourceId: string): string {
  switch (kind) {
    case 'chat':
      return `chats/${resourceId}/grants`;
    case 'space':
      return `spaces/${resourceId}/grants`;
    case 'prompt_library':
      return `prompt-libraries/${resourceId}/grants`;
    case 'artifact':
      return `artifacts/${resourceId}/grants`;
  }
}
