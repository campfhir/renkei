/**
 * why: the quick-chat box opens on any page and so has no thread page to hand
 * it what a composer needs.
 *
 * invariant: the voice set-up is null when the org has no voice service.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { tenantBlobStoreConfigured } from '@renkei/blob-store';
import { getOrgSettings } from '@renkei/settings';
import { chatRequestContext } from '@/lib/chat/route-support';
import { listChatModelsFor } from '@/lib/chat/models';
import { loadVoiceAvailability } from '@/lib/voice/availability';

export async function GET(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const [models, uploadsEnabled, voice, orgSettings] = await Promise.all([
    listChatModelsFor(session.subject),
    tenantBlobStoreConfigured(),
    loadVoiceAvailability(session.subject),
    getOrgSettings(),
  ]);
  return NextResponse.json({
    models,
    uploadsEnabled,
    massUploadThreshold: orgSettings.ok ? orgSettings.val.massUploadThreshold : 10,
    voice,
  });
}
