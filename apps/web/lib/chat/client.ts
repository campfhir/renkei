/**
 * The chat's client-side calls, typed once. Every function returns the
 * fetch helpers' `{ data, error }` values — a form shows a message, it
 * never throws.
 */

import type { ArtifactSourceView, OriginalVersionView } from './artifact-source';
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
import type { ArtifactCommentView } from './artifact-comments';
import type { ArtifactVersionView } from './artifact-versions';
import type { DocumentOutline, EditOp } from '@renkei/document-edit/pure';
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
 * The browser's IANA zone, sent with every prompt so the model knows the
 * person's local day and time instead of guessing it (from an office
 * address, say). Undefined where Intl cannot say.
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

  /** The composer's inputs — models, uploads, voice — for a box that opens on any page. */
  composerSetup: () =>
    getJson<{
      models: ModelOption[];
      uploadsEnabled: boolean;
      massUploadThreshold: number;
      voice: VoiceAvailability | null;
    }>(`${base()}/composer-setup`),

  /** The next page of the viewer's own chats older than `before` — the sidebar's "Load more". */
  moreChats: (before: string) =>
    getJson<{ chats: ChatSidebarData['chats']; nextBefore: string | null }>(
      `${base()}/chats/more?${new URLSearchParams({ before }).toString()}`
    ),

  /** The listed chats whose messages contain `query`, with a snippet each. */
  searchChats: (query: string) =>
    getJson<{ query: string; hits: ChatSearchHit[] }>(
      `${base()}/chats/search?${new URLSearchParams({ q: query }).toString()}`
    ),

  /**
   * The chat's task list, what it is suspended on, the turn running now
   * (tasks dialog) and when the chat was last touched.
   */
  getTasks: (chatId: string) =>
    getJson<{
      tasks: ChatTaskView[];
      wait: TaskWaitView | null;
      activeTurn: TurnView | null;
      updatedAt: string;
    }>(`${base()}/chats/${chatId}/tasks`),

  /** The task list as a Markdown file, for a download link. */
  tasksMarkdownUrl: (chatId: string) => `${base()}/chats/${chatId}/tasks?format=markdown`,

  /** The person completes or cancels one task; the list as it now stands. */
  actOnTask: (chatId: string, taskId: string, action: 'complete' | 'cancel') =>
    sendJsonFull<{ tasks: ChatTaskView[] }>(
      `${base()}/chats/${chatId}/tasks/${encodeURIComponent(taskId)}`,
      'PATCH',
      { action }
    ),

  /** The person deletes one task with its subtasks. */
  deleteTask: (chatId: string, taskId: string) =>
    sendJsonFull<{ tasks: ChatTaskView[] }>(
      `${base()}/chats/${chatId}/tasks/${encodeURIComponent(taskId)}`,
      'DELETE'
    ),

  /** A sub-agent's run — its task, progress, report and full transcript — by the delegating call. */
  getSubagentRun: (chatId: string, toolUseId: string) =>
    getJson<{ run: SubagentRunView }>(
      `${base()}/chats/${chatId}/subagents/${encodeURIComponent(toolUseId)}`
    ),

  /** What the chat has going on in the background: its sub-agents, its sleep and the pull requests it watches. */
  getBackground: (chatId: string) =>
    getJson<ChatBackgroundView>(`${base()}/chats/${chatId}/background`),

  /** End the chat's sleep now; `woken` false when it was not asleep. */
  wakeSleep: (chatId: string) =>
    sendJsonFull<{ woken: boolean }>(`${base()}/chats/${chatId}/background/wake`, 'POST'),

  /** Stop watching a pull request: nothing more arriving on it wakes the chat. Owner only. */
  stopWatch: (chatId: string, watchId: string) =>
    sendJsonFull(
      `${base()}/chats/${chatId}/background/watches/${encodeURIComponent(watchId)}/stop`,
      'POST'
    ),

  /** Stop one sub-agent that is still working; the rest of the turn carries on. Owner only. */
  stopSubagentRun: (chatId: string, toolUseId: string) =>
    sendJsonFull(
      `${base()}/chats/${chatId}/subagents/${encodeURIComponent(toolUseId)}/stop`,
      'POST'
    ),

  /**
   * A new chat, in a space or not. In a code space each chat works
   * in a worktree of its own, so any number may be open at once.
   */
  createChat: (input: {
    spaceId?: string | null;
    /** The project the chat is about (lib/projects/ask.ts). */
    projectId?: string;
    toolConfig?: { connectors: string[] };
    llmModelId?: string;
    thinkingEnabled?: boolean;
  }) =>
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
      /** Only while the chat is empty (lib/chat/temporary.ts). */
      temporary?: boolean;
      archived?: boolean;
    }
  ) => sendJsonFull(`${base()}/chats/${chatId}`, 'PATCH', patch),

  deleteChat: (chatId: string) => sendJsonFull(`${base()}/chats/${chatId}`, 'DELETE'),

  /** The chat spaces a chat can be moved into. */
  /** The agents this person may ask from a chat; `spaceId` puts its team first. */
  askableAgents: (spaceId: string | null, chatId: string | null = null) => {
    const query = new URLSearchParams();
    if (spaceId) query.set('spaceId', spaceId);
    if (chatId) query.set('chatId', chatId);
    const search = query.toString();
    return getJson<{ agents: AskableAgent[] }>(`${base()}/agents${search ? `?${search}` : ''}`);
  },

  /** The bots in a chat. */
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

  /** What the agent a chat_ask_agent call asked is doing, and its reply once it has one. */
  agentAsk: (chatId: string, toolUseId: string) =>
    getJson<{ ask: AgentAskView }>(
      `${base()}/chats/${chatId}/agent-asks/${encodeURIComponent(toolUseId)}`
    ),

  /** A chat space's team. */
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
      /** The agent the message is addressed to (the composer's @-mention). */
      agentId?: string | null;
      /** Send the person's briefing with it, for the model to read. */
      briefing?: boolean;
      /** Send the list of the person's projects with it. */
      projects?: boolean;
      /** The send's id, the same on every try of it (chat_turns.send_id). */
      sendId?: string;
    }
  ) =>
    sendJsonFull<StartedTurn & { code?: string }>(`${base()}/chats/${chatId}/turns`, 'POST', {
      ...input,
      timeZone: browserTimeZone(),
    }),

  /** The prompts the chat suggests after its last reply (suggested-prompts.ts); written on the first ask. */
  getSuggestions: (chatId: string) =>
    getJson<{ prompts: string[] }>(`${base()}/chats/${chatId}/suggestions`),

  /** Save the composer's unsent text; empty clears it. `keepalive` lets a save finish while the page unloads. */
  saveDraft: (chatId: string, text: string, keepalive = false) =>
    sendJsonFull(`${base()}/chats/${chatId}/draft`, 'PUT', { text }, keepalive),

  /** Replace the chat's held sends with `queue` — the whole list, so a stale write cannot resurrect a sent one. */
  saveQueue: (chatId: string, queue: QueuedSend[]) =>
    sendJsonFull(`${base()}/chats/${chatId}/queue`, 'PUT', { queue }),

  /** Resend a prompt (text null = as it was), removing the replies after it. */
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

  /** The person's connected network shares, for copying a file out. */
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

  /** Answer the tool call a turn is waiting on: allow once, always, or deny. */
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

  /** Every decision that applies to tools in this chat: its own, the person's always-lists, and the locks. */
  toolAnswers: (chatId: string) => getJson<unknown>(`${base()}/chats/${chatId}/tool-answers`),

  /** Block a tool, a reading one included: on this chat's lists, or on the person's own (every chat). */
  setTool: (
    chatId: string,
    tool: string,
    rule: 'allow' | 'ask' | 'deny',
    scope: 'chat' | 'always'
  ) =>
    sendJsonFull<unknown>(`${base()}/chats/${chatId}/tool-answers`, 'PUT', { tool, rule, scope }),

  /** Take one decision back: off this chat's lists, or off the person's own for this kind of chat. */
  resetToolAnswer: (chatId: string, tool: string, scope: 'chat' | 'always') =>
    sendJsonFull<unknown>(`${base()}/chats/${chatId}/tool-answers`, 'PUT', {
      tool,
      rule: 'clear',
      scope,
    }),

  /** What this person decided ahead of time about the chat's act tools (permission-prefs.ts). */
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

  /** Force a compaction pass now — /compact, or "compact this chat" picked from the prompt picker. */
  /** Start a compaction pass; `sendId` is the same on every try of it. */
  compact: (chatId: string, sendId?: string) =>
    sendJsonFull<{ turnId: string; code?: string }>(
      `${base()}/chats/${chatId}/compact`,
      'POST',
      sendId ? { sendId } : undefined
    ),

  streamUrl: (chatId: string, turnId: string) => `${base()}/chats/${chatId}/turns/${turnId}/stream`,
  /** The chat's watch (`…/watch`, lib/chat/watch.ts): a local chat hears of its machine there. */
  watchUrl: (chatId: string) => `${base()}/chats/${chatId}/watch`,

  /** The models to pick from, each marked when this person is at a token limit for it. */
  models: () => getJson<{ models: ModelOption[] }>(`${base()}/models`),

  connectors: () =>
    getJson<{
      connectors: ConnectorOption[];
      core: string[];
      /** Where a code space starts when the person has no code default of their own. */
      codeDefault?: string[];
      /** The person's saved default for new code spaces, if any. */
      userCodeDefault?: { connectors: string[] } | null;
      userDefault: { connectors: string[] } | null;
    }>(`${base()}/tools`),

  /** Save (or, with null, clear) this person's default chat toolset. */
  /** Save or clear one of the person's defaults: for new chats, or for new code spaces. */
  setDefaultTools: (connectors: string[] | null, kind: 'chat' | 'code' = 'chat') =>
    sendJsonFull<{ userDefault: { connectors: string[] } | null }>(`${base()}/tools`, 'PUT', {
      userDefault: connectors ? { connectors } : null,
      kind,
    }),

  /** A chat's own file, or a space's: sent in parts (lib/uploads/send-upload.ts). */
  uploadAttachment: async (
    home: { chatId: string } | { spaceId: string },
    file: File
  ): Promise<{ data: AttachmentView | null; error: string | null }> => {
    const sent = await uploadInParts(home, file);
    return { data: sent.data?.attachment ?? null, error: sent.error };
  },

  /** OCRs unsent files that came up needs_ocr; returns each one's new status. */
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

  /** A space editor lets go of a file someone else owns: detached, not deleted. */
  detachAttachment: (attachmentId: string, spaceId: string) =>
    sendJsonFull(
      `${base()}/attachments/${attachmentId}?${new URLSearchParams({ spaceId }).toString()}`,
      'DELETE'
    ),

  // ---- Artifacts (lib/chat/artifact-routes.ts) ----

  /** The viewer's library: what they own and what was shared with them. */
  /** The whole library at once — the attach picker's; the Artifacts page reads pages through its own URL. */
  artifacts: () =>
    getJson<{ artifacts: LibraryItem[]; uploads: boolean }>(`${base()}/artifacts?all=1`),

  /** The artifacts whose name or contents say `query`: the library's own search, for the top bar. */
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

  /** Upload into the library (no home), a space, or a chat; `keep` makes a chat upload an artifact too. */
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

  /** Starts OCR on a file the owner holds; the read goes on in the background. */
  startArtifactOcr: (artifactId: string) =>
    sendJsonFull(`${base()}/artifacts/${artifactId}/ocr`, 'POST', {}),

  renameArtifact: (artifactId: string, filename: string) =>
    sendJsonFull(`${base()}/artifacts/${artifactId}`, 'PATCH', { filename }),

  /** The owner replaces the bytes; attachments and shares stay. */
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

  /** Owner: deletes for everyone. Shared with: takes it off their list. */
  deleteArtifact: (artifactId: string) =>
    sendJsonFull<{ outcome: 'deleted' | 'left' }>(`${base()}/artifacts/${artifactId}`, 'DELETE'),

  /** Many files at once: taken as a job the server works through after answering. */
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

  /** Closes a finished bulk job's line on the library page. */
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
    // A file over the direct limit answers with the transfer making the copy.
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
  /** The file as parts and fields (lib/chat/artifact-edit.ts), as it is or as it was at `version`. */
  artifactOutline: (artifactId: string, version: number | null = null) =>
    getJson<{
      version: number;
      outline: DocumentOutline;
      filename: string;
      canEdit: boolean;
      source?: ArtifactSourceView | null;
    }>(`${base()}/artifacts/${artifactId}/outline${version === null ? '' : `?version=${version}`}`),
  /** Writes the file as it is now over the original it was copied from (artifact-save-back.ts). */
  saveArtifactBack: (artifactId: string, overwrite: boolean) =>
    sendJsonFull<{ savedVersion?: number; code?: string }>(
      `${base()}/artifacts/${artifactId}/save-back`,
      'POST',
      { overwrite }
    ),
  /** The versions of the original a file was brought in from, newest first. */
  artifactOriginalVersions: (artifactId: string) =>
    getJson<{ versions: OriginalVersionView[] }>(
      `${base()}/artifacts/${artifactId}/original-versions`
    ),
  /** Brings an earlier version of the original back, there and here. */
  restoreArtifactOriginal: (artifactId: string, id: string) =>
    sendJsonFull<{ version?: number }>(
      `${base()}/artifacts/${artifactId}/original-versions`,
      'POST',
      { id }
    ),
  /** Takes the original as it is now as the file's next version here. */
  takeArtifactOriginal: (artifactId: string) =>
    sendJsonFull<{ version?: number }>(
      `${base()}/artifacts/${artifactId}/take-original`,
      'POST',
      {}
    ),
  /** A link a desktop app opens the file from (lib/chat/open-link.ts); a path on this origin. */
  artifactOpenLink: (artifactId: string) =>
    sendJsonFull<{ path?: string }>(`${base()}/artifacts/${artifactId}/open-link`, 'POST', {}),
  editArtifact: (artifactId: string, baseVersion: number, ops: EditOp[]) =>
    sendJsonFull<{
      version: number;
      outline: DocumentOutline;
      moved?: Record<string, string | null>;
      code?: string;
    }>(`${base()}/artifacts/${artifactId}/edits`, 'POST', { baseVersion, ops }),
  /** Steps the file back to an earlier version, adding none. */
  undoArtifact: (artifactId: string, version: number) =>
    sendJsonFull<{ version: number; outline: DocumentOutline }>(
      `${base()}/artifacts/${artifactId}/undo`,
      'POST',
      { version }
    ),
  artifactVersions: (artifactId: string) =>
    getJson<{ versions: ArtifactVersionView[]; canRestore: boolean }>(
      `${base()}/artifacts/${artifactId}/versions`
    ),
  artifactComments: (artifactId: string) =>
    getJson<{ comments: ArtifactCommentView[] }>(`${base()}/artifacts/${artifactId}/comments`),
  addArtifactComment: (
    artifactId: string,
    comment: { partId: string | null; anchor: string; body: string }
  ) =>
    sendJsonFull<{ comments: ArtifactCommentView[] }>(
      `${base()}/artifacts/${artifactId}/comments`,
      'POST',
      comment
    ),
  resolveArtifactComment: (artifactId: string, commentId: string, resolved: boolean) =>
    sendJsonFull<{ comments: ArtifactCommentView[] }>(
      `${base()}/artifacts/${artifactId}/comments/${commentId}`,
      'PATCH',
      { resolved }
    ),
  deleteArtifactComment: (artifactId: string, commentId: string) =>
    sendJsonFull<{ comments: ArtifactCommentView[] }>(
      `${base()}/artifacts/${artifactId}/comments/${commentId}`,
      'DELETE'
    ),
  restoreArtifactVersion: (artifactId: string, version: number) =>
    sendJsonFull(`${base()}/artifacts/${artifactId}/versions/${version}/restore`, 'POST'),
  /** The text the file holds (its OCR read, or the text it had), as a download. */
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
   * The HTML document of one chat_show_mockup call (mockup-card.tsx's iframe
   * src), drawn for `theme` when the mockup follows one.
   */
  mockupUrl: (chatId: string, toolUseId: string, theme: 'light' | 'dark' = 'light') =>
    `${base()}/chats/${chatId}/mockups/${encodeURIComponent(toolUseId)}` +
    (theme === 'dark' ? '?theme=dark' : ''),

  /** Where a widget card's `ui://` resource HTML is served (widget-card.tsx's iframe src). */
  widgetResourceUrl: (resourceUri: string) =>
    `${base()}/widgets?${new URLSearchParams({ uri: resourceUri }).toString()}`,

  /**
   * A card's confirm button, run for real (widget-card.tsx's `tools/call`
   * proxy). `stateKey` — the card's own persistence key — lets the server
   * refuse the call when another device already decided this exact card,
   * rather than running a non-idempotent confirm tool a second time.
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
   * A card's decision, once it finishes (bridge.ts's `reportDecision`) —
   * recorded so the same card, opened on another device or after a reload,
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
   * A card's `ui/update-model-context` — recorded as a note and, when the
   * chat can take one, the user row of a new turn the model answers at
   * once (`turn` carries the ids to stream from; null when only the note
   * was written, including when `stateKey` names a card whose reply still
   * has an undecided sibling — the model answers once every card in that
   * reply has one, not once per card).
   */
  appendWidgetModelContext: (chatId: string, text: string, stateKey?: string) =>
    sendJsonFull<WidgetModelContextOutcome>(
      `${base()}/chats/${chatId}/widget/model-context`,
      'POST',
      { text, ...(stateKey ? { stateKey } : {}) }
    ),

  /**
   * A card that failed (lib/chat/card-errors.ts): its call, the error and,
   * for a preview card, the confirm tool that failed. Answered as
   * `appendWidgetModelContext` is, with `message: null` when the same
   * error was already noted.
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
