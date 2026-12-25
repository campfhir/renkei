/**
 * What the chat box on a Projects page needs from the server, the same
 * as Home's: whether files can be attached, the models a chat may run
 * on and the person's own, and how they have voice set up. Each is read
 * on its own: one that cannot be read leaves the box without that part.
 */

import { wrapAsync } from '@campfhir/safe-functions/helpers';
import { tenantBlobStoreConfigured } from '@renkei/blob-store';
import { getOrgSettings } from '@renkei/settings';
import { listChatModelsFor } from '@/lib/chat/models';
import { preferredChatModelId } from '@/lib/chat/preferred-model';
import type { ModelOption } from '@/lib/chat/views';
import { loadVoiceAvailability, type VoiceAvailability } from '@/lib/voice/availability';

export interface ComposerSetup {
  /** Whether the organization keeps files, so the box takes them. */
  uploads: boolean;
  massUploadThreshold: number;
  models: ModelOption[];
  /** The model the person's new chats start on, where they chose one. */
  preferredModelId: string | null;
  voice: VoiceAvailability | null;
}

export async function loadComposerSetup(subject: string): Promise<ComposerSetup> {
  const [voice, models, preferred, uploads, settings] = await Promise.all([
    loadVoiceAvailability(subject),
    wrapAsync(() => listChatModelsFor(subject), 'DB_ERROR' as const),
    wrapAsync(() => preferredChatModelId(subject, null), 'DB_ERROR' as const),
    wrapAsync(() => tenantBlobStoreConfigured(), 'DB_ERROR' as const),
    getOrgSettings(),
  ]);
  return {
    uploads: uploads.ok && uploads.val,
    massUploadThreshold: settings.ok ? settings.val.massUploadThreshold : 10,
    models: models.ok ? models.val : [],
    preferredModelId: preferred.ok ? preferred.val : null,
    voice,
  };
}
