/**
 * why: the picker calls this when it opens; the chat page learns availability
 * server-side instead. The vendor's voice catalog is cached an hour per org
 * (lib/voice/config.ts).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getVoicePrefs } from '@renkei/user-prefs';
import { getSessionFromRequest } from '@/lib/session';
import { listVoicesCached, resolveVoiceProvider } from '@/lib/voice/config';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const resolved = await resolveVoiceProvider();
  if (!resolved) {
    return NextResponse.json({ configured: false, voices: [], prefs: null, defaults: null });
  }
  const [prefs, voices] = await Promise.all([
    getVoicePrefs(session.subject, { fresh: true }),
    listVoicesCached(resolved),
  ]);
  return NextResponse.json({
    configured: true,
    provider: resolved.provider.kind,
    defaults: { voice: resolved.config.defaultVoice, locale: resolved.config.defaultLocale },
    prefs,
    voices: voices.ok ? voices.val : [],
    voicesError: voices.ok ? null : voices.error.message,
  });
}
