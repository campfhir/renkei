/**
 * why: a preview reaches no vendor, so the card's tool result is the app's
 * own: a real turn on the stand-in model whose prompt scripts
 * `jira_create_issue_preview`, with Jira connected for the person
 * (connectJira, ./connectors.ts).
 */

import { expect, type Page } from '@playwright/test';
import { createChat, readChat, send } from './chat';
import { scripted, type StubStep } from './stub-model';

export const ISSUE_INPUT = {
  projectKey: 'OPS',
  issueType: 'Task',
  summary: 'Rotate the Zoom webhook secret',
  priority: 'High',
  description: 'The current secret is six months old.',
};

export const preview = (input: Record<string, unknown>) => ({
  name: 'jira_create_issue_preview',
  input,
});

/**
 * invariant: the previews are the calls in `steps[0]`, allowed once as the
 * person would; the previewIds are answered in the cards' order.
 */
export async function previewChat(
  page: Page,
  options: { modelId: string; title: string; prompt: string; steps: StubStep[] }
): Promise<{ chatId: string; previewIds: string[] }> {
  const chatId = await createChat(page.request, {
    llmModelId: options.modelId,
    title: options.title,
    toolConfig: { connectors: ['jira'] },
  });
  const view = await send(
    page.request,
    chatId,
    scripted(options.prompt, options.steps),
    options.modelId,
    { allow: true }
  );
  const previewIds = view.messages.flatMap((message) => {
    return message.blocks.flatMap((block: unknown) => {
      const content: unknown =
        typeof block === 'object' && block !== null
          ? Reflect.get(block, 'structuredContent')
          : null;
      const id: unknown =
        typeof content === 'object' && content !== null ? Reflect.get(content, 'previewId') : null;
      return typeof id === 'string' ? [id] : [];
    });
  });
  expect(previewIds, JSON.stringify(view.messages)).toHaveLength(
    options.steps[0]?.tools?.length ?? 0
  );
  return { chatId, previewIds };
}

export async function turnsOf(
  page: Page,
  chatId: string
): Promise<{ turns: number; running: boolean; decisions: number }> {
  const view = await readChat(page.request, chatId);
  const turns = new Set(view.messages.map((message) => message.turnId).filter(Boolean));
  return {
    turns: turns.size,
    running: view.chat.activeTurn !== null,
    decisions: view.messages.filter((message) => message.kind === 'decision').length,
  };
}
