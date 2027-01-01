/**
 * A chat page's initial data: the chat as the viewer may see it, its
 * messages, and the turn in flight if any — the same shape the SSE
 * snapshot path sends, so the page and a reconnect agree.
 */

import { connectedMachine, machineView } from '@/lib/code/local/machine';
import { getDataStore } from '@renkei/db';
import { getSuggestionPrefs } from '@renkei/user-prefs';
import type { ChatAccess } from './access';
import { listMessages, toMessageView, type StoredMessage } from './messages';
import type { ContextBreakdown } from '@/lib/usage/token-breakdown.model';
import { workspaceBranches } from '@/lib/code/branches';
import { getSpaceRow } from './spaces';
import { getActiveTurn, toTurnView } from './turns';
import { listWidgetDecisions } from './widget-tools';
import { loadQueuedSends } from './queued-sends';
import { chatBackground } from './background';
import { loadDraft } from './drafts';
import { keptSuggestions } from './suggested-prompts';
import { estimateRequestTokens, getRequestOverhead, latestChatSummary } from './compaction';
import { widgetStateKeyOf } from './views';
import type {
  AttachmentView,
  ChatBlock,
  ChatMessageView,
  ChatView,
  WidgetDecisionState,
} from './views';

/**
 * A message's blocks, with every widget card's already-made decision
 * (`chat_widget_decisions`, widget-tools.ts) stamped onto its `tool_result`
 * block as `resolved` — the reader's counterpart to widget-tools.ts's
 * `recordWidgetDecision`. Without this, a card's receipt lives only in the
 * browser that clicked its button (mcp-widgets/src/ui.ts's localStorage
 * rememberDone/recallDone), and opening the same chat elsewhere replays the
 * unchanged tool_result as live Confirm/Cancel buttons for something
 * already decided.
 */
export function withResolvedWidgets(
  blocks: ChatBlock[],
  decisions: Map<string, WidgetDecisionState>
): ChatBlock[] {
  if (decisions.size === 0) return blocks;
  return blocks.map((block) => {
    const stateKey = widgetStateKeyOf(block);
    const resolved = stateKey ? decisions.get(stateKey) : undefined;
    return resolved && block.type === 'tool_result' ? { ...block, resolved } : block;
  });
}

export async function loadChatView(
  access: ChatAccess,
  viewerSubject: string
): Promise<{ chat: ChatView; messages: ChatMessageView[] }> {
  const { chat } = access;
  const [
    rows,
    active,
    space,
    owner,
    attachments,
    widgetDecisions,
    queue,
    summary,
    overhead,
    draft,
    taskWait,
    background,
    suggestionPrefs,
  ] = await Promise.all([
    listMessages(chat.id, access.cipher),
    getActiveTurn(chat.id),
    chat.spaceId ? getSpaceRow(chat.spaceId) : Promise.resolve(null),
    chat.ownerSubject === viewerSubject
      ? Promise.resolve(null)
      : getDataStore().identities.get(chat.ownerSubject),
    getDataStore().artifacts.listByChat(chat.id),
    listWidgetDecisions(chat.id),
    // Only the owner sends, so only the owner has a queue to show.
    chat.ownerSubject === viewerSubject ? loadQueuedSends(chat.id) : Promise.resolve([]),
    latestChatSummary(chat.id, access.cipher),
    getRequestOverhead(chat.id),
    // Like the queue, only the owner has a box to put it back in.
    chat.ownerSubject === viewerSubject ? loadDraft(chat.id, access.cipher) : Promise.resolve(''),
    getDataStore().chatTasks.getWait(chat.id),
    // What is going on behind the chat, so the page shows it without asking again.
    chatBackground(chat.id, access.cipher),
    chat.ownerSubject === viewerSubject ? getSuggestionPrefs(viewerSubject) : Promise.resolve(null),
  ]);
  const suggestions = suggestionPrefs?.enabled
    ? await keptSuggestions({ chatId: chat.id, messages: rows, cipher: access.cipher })
    : null;
  const branches =
    space?.kind === 'code' && chat.workspaceId
      ? await workspaceBranches([chat.workspaceId])
      : new Map<string, string>();
  const byMessage = new Map<string, AttachmentView[]>();
  const artifacts: AttachmentView[] = [];
  for (const row of attachments) {
    const view: AttachmentView = {
      id: row.id,
      filename: row.filename,
      contentType: row.contentType,
      sizeBytes: row.sizeBytes,
      extractStatus: row.extractStatus,
      messageId: row.messageId,
    };
    if (row.origin === 'model') {
      artifacts.push(view);
      continue;
    }
    if (!row.messageId) continue;
    byMessage.set(row.messageId, [...(byMessage.get(row.messageId) ?? []), view]);
  }
  return {
    chat: {
      id: chat.id,
      title: chat.title,
      spaceId: chat.spaceId,
      spaceName: space?.name ?? null,
      spaceKind: space?.kind ?? null,
      ...(space?.local
        ? {
            local: true,
            machine: machineView(await connectedMachine(space.id, viewerSubject)),
          }
        : {}),
      spaceHost: space?.repo ? (space.repo.provider === 'github' ? 'github' : 'bitbucket') : null,
      spaceBranch: chat.workspaceId ? (branches.get(chat.workspaceId) ?? null) : null,
      llmModelId: chat.llmModelId,
      toolConfig: chat.toolConfig,
      spaceToolConfig: space?.toolConfig ?? null,
      thinkingEnabled: chat.thinkingEnabled,
      autoMode: chat.autoMode,
      ownerSubject: chat.ownerSubject,
      ownerName: owner ? (owner.displayName ?? owner.email ?? null) : null,
      role: access.role,
      archived: chat.archivedAt !== null,
      temporary: chat.temporary,
      keyUnavailable: access.cipher.unavailable,
      createdAt: chat.createdAt.toISOString(),
      updatedAt: chat.updatedAt.toISOString(),
      activeTurn: active ? toTurnView(active) : null,
      taskWait: taskWait !== null,
      background,
      artifacts,
      contextTokens: rows.some((row) => row.usage)
        ? Math.round(
            estimateRequestTokens(
              rows,
              summary ? { createdAt: summary.createdAt, chars: summary.content.length } : null,
              overhead
            )
          )
        : null,
      contextBreakdown: lastContextBreakdown(rows, summary?.createdAt ?? null),
      queue,
      draft,
      suggestions,
    },
    messages: rows.map((row) => {
      const view = toMessageView(row);
      return {
        ...view,
        blocks: withResolvedWidgets(view.blocks, widgetDecisions),
        attachments: byMessage.get(row.id) ?? [],
      };
    }),
  };
}

/**
 * What the chat's last measured request carried, by what it was: the
 * newest finished reply's breakdown. Null before one, for replies from
 * before breakdowns were kept, and once a compaction is newer than the
 * reply (the ring is then an estimate, and nothing measured describes it).
 */
export function lastContextBreakdown(
  rows: Pick<StoredMessage, 'role' | 'status' | 'usage' | 'updatedAt'>[],
  summaryAt: Date | null = null
): ContextBreakdown | null {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row.role !== 'assistant' || row.status !== 'complete' || !row.usage) continue;
    if (!row.usage.breakdown || (summaryAt !== null && row.updatedAt <= summaryAt)) return null;
    return {
      input: row.usage.breakdown.input,
      outputTokens: row.usage.outputTokens,
      cacheReadInputTokens: row.usage.cacheReadInputTokens ?? null,
      cacheWriteInputTokens: row.usage.cacheWriteInputTokens ?? null,
    };
  }
  return null;
}
