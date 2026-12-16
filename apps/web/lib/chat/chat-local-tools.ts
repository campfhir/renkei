/**
 * invariant: a tool that depends on something is registered only when it
 * can do something, so the model is never offered a verb that can only
 * fail. No space, no space memory tools; a chat in a space, no personal
 * memory tools either, since a space is self-contained and does not reach
 * outside itself; no attachments, no attachment tools; no file store, no
 * writing; no chart renderer, no charts; no sandbox in the toolset, no
 * doors to it (sandbox-file-tools.ts).
 */

import { getDataStore } from '@renkei/db';
import type { LocalTool, LocalToolContext } from './local-tools';
import type { ChatToolConfig } from './tool-config';
import { sandboxChartsEnabled, sandboxConfig, sandboxScriptsServed } from '@renkei/sandbox-client';
import { attachmentTools } from './attachment-tools';
import { compactionTools } from './compaction-tools';
import { chartTools } from './chart-tools';
import { chatRenameTool } from './chat-title-tools';
import { fileTools } from './file-tools';
import { memoryTools } from './memory-tools';
import { askFormTools } from './ask-form-tool';
import { mockupTools } from './mockup-tools';
import { userMemoryTools } from './user-memory-tools';
import { recallTools } from './recall-tools';
import { artifactDescribeTool, artifactTools } from './artifact-tools';
import { sandboxFileTools } from './sandbox-file-tools';
import { getImagePrefs } from '@renkei/user-prefs';
import { imageGenerationTool } from './image-tools';
import { listImageModels } from './models';
import { widgetStateTools } from './widget-state-tools';
import { platformTools } from './platform-tools';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export async function chatLocalTools(
  context: LocalToolContext,
  toolConfig: ChatToolConfig,
  /** why: the org has somewhere to keep files; without one nothing written could be kept. */
  filesAllowed: boolean
): Promise<LocalTool[]> {
  // why: chat_compact acts on the chat's own stored messages, never an
  // organization system, so every chat gets it — no space or
  // read-only gate, unlike the tools below.
  const tools: LocalTool[] = [...compactionTools(), chatRenameTool()];
  // why: a mockup is drawn from the call's own input and needs no store, no
  // worker and no space — every chat, a code space's included, can
  // show one (mockup-tools.ts).
  tools.push(...mockupTools());
  // why: a form of questions is drawn in the thread, answered as the person's next
  // message (ask-form-tool.ts): asking changes nothing, so every chat has it.
  tools.push(...askFormTools());

  const hasFiles =
    (await getDataStore().artifacts.listByChat(context.chatId)).length > 0 ||
    (context.spaceId !== null &&
      (await getDataStore().artifacts.listForSpace(context.spaceId)).length > 0);
  if (hasFiles) {
    tools.push(...attachmentTools());
    // why: searching across them, keeping one for the space, sharing one
    // (artifact-tools.ts) are the same acts the Artifacts pages offer.
    tools.push(...artifactTools({ inSpace: context.spaceId !== null }));
  }
  // why: a summary and keywords for a file of this chat that got none as it
  // was written: offered wherever a file can be here, now or by the end
  // of the turn.
  if (hasFiles || filesAllowed) tools.push(artifactDescribeTool());
  if (filesAllowed) {
    // why: the two doors between the chat's files and the sandbox
    // (sandbox-file-tools.ts): offered whenever the chat has the sandbox
    // and the deployment runs one, whether or not the chat has files yet —
    // a picture drawn or a document written THIS turn is a file to stage.
    const sandbox = toolConfig.connectors.includes('sandbox') && sandboxConfig() !== null;
    // why: where scripts run, chat_write_file says where a richer document comes from.
    const python = sandbox && (await sandboxScriptsServed().catch(() => false));
    tools.push(...fileTools({ python }));
    if (sandbox) tools.push(...sandboxFileTools());
    // vendor: a picture comes from an image generation model, never a chat one;
    // without one in the org the tool is simply not offered. A failed
    // lookup costs the turn this one tool, not the turn.
    const [imageModels, imagePrefs] = await Promise.all([
      listImageModels().catch(async (error: unknown) => {
        logger.warn(
          "{actor}'s chat could not list the image models; the image tool is not offered this turn: {error}",
          {
            component: 'chat/tools',
            ...(await whoIs(context.subject)),
            chatId: context.chatId,
            error: error instanceof Error ? error.message : String(error),
          }
        );
        return [];
      }),
      getImagePrefs(context.subject),
    ]);
    const imageTool = imageGenerationTool({
      models: imageModels,
      preferredModelId: imagePrefs.modelId,
    });
    if (imageTool) tools.push(imageTool);
    // why: a chart needs the worker's Chromium as well as somewhere to keep the file.
    if (await sandboxChartsEnabled()) tools.push(...chartTools());
  }
  // invariant: a temporary chat neither reads nor keeps memories, and does not
  // recall the person's other chats either (temporary.ts).
  if (context.temporary) {
    // why: a temporary chat gets nothing of memory.
  } else if (context.spaceId) {
    if (!context.readOnly) tools.push(...memoryTools());
  } else if (!context.readOnly) {
    tools.push(...userMemoryTools());
  }
  // invariant: recall sees the space's own chats in a space, the person's own
  // outside one — the tool decides from the context (recall-tools.ts).
  if (!context.temporary) tools.push(...recallTools());
  // why: the preview cards' state (widget-state-tools.ts): listing is always
  // answerable ("no cards"), and marking one decided writes only the
  // chat's own decision row — the tool refuses under read-only itself.
  tools.push(...widgetStateTools());
  // invariant: Renkei itself (platform-tools/): links into the app, the person's usage
  // and preferences up front; spaces, prompt libraries and the
  // organization's usage behind find_tools. Every chat has them.
  tools.push(...(await platformTools(context)));
  return tools;
}
