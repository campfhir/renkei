/** security: keys never leave the database. */

import { getDataStore } from '@renkei/db';
import { modelLimitNotes } from '@/lib/token-limits/own';
import type { ModelOption } from './views';

function contextWindowOf(settings: unknown): number | null {
  if (typeof settings !== 'object' || settings === null || !('contextWindow' in settings)) {
    return null;
  }
  const value: unknown = settings.contextWindow;
  return typeof value === 'number' && value > 0 ? Math.floor(value) : null;
}

export async function listChatModels(): Promise<ModelOption[]> {
  // invariant: an image generation model cannot answer chat, so it is never in
  // the picker.
  const rows = await getDataStore().chatModels.listChatModels();
  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    provider: row.provider,
    model: row.model,
    isDefault: row.isDefault,
    supportsThinking: row.provider === 'anthropic',
    contextWindow: contextWindowOf(row.settings),
  }));
}

/**
 * why: each model the person is at a token limit for carries why
 * (`limitReached`), so it can be shown as unavailable before they pick it.
 */
export async function listChatModelsFor(subject: string): Promise<ModelOption[]> {
  const models = await listChatModels();
  const notes = await modelLimitNotes(
    subject,
    models.map((model) => model.id)
  );
  if (notes.size === 0) return models;
  return models.map((model) => ({ ...model, limitReached: notes.get(model.id) ?? null }));
}

export interface ImageModelChoice {
  id: string;
  label: string;
  model: string;
}

export async function listImageModels(): Promise<ImageModelChoice[]> {
  const rows = await getDataStore().chatModels.listImageModels();
  return rows.map((row) => ({ id: row.id, label: row.label, model: row.model }));
}
